import { randomUUID } from 'node:crypto'

import { ClientKafka } from '@nestjs/microservices'
import { ConfigResourceTypes, Consumer, EachMessagePayload, IHeaders, Kafka, logLevel, Partitioners, Producer } from 'kafkajs'
import { firstValueFrom, timeout, toArray } from 'rxjs'
import { EpicTestProcessingState } from 'svt-ts-types'
import { SvtDbAgentKafka, SvtKafkaHeader, SvtTestProcessingAgentKafka } from 'svt-ts-types/kafka'

import { shapeOfStateEvent, svtTestProcessingAgentReplyProblems } from '../../src/modules/contract'
import { fakeTestSetup, SvtTestProcessingAgentFakeDbClient } from '../../src/modules/db/testing'
import { SvtTestProcessingAgentReply } from '../../src/modules/dispatch'
import { SvtTestProcessingAgentRequestConsumer } from '../../src/modules/kafka'
import { SvtTestProcessingAgentTestAgent } from '../utils'


/**
 * The spec of the Kafka layer against a real broker: set `SVT_TEST_PROCESSING_AGENT_E2E_KAFKA=1`, with the broker of
 * `.env.test` (`localhost:9185`: `Dev/docker-compose.e2e.yml`, and the service of CI). It starts real agents in this
 * process (with the fake client of the DB agent, but one) and plays their senders: kafkajs with the headers of the
 * conventions, and a NestJS `ClientKafka`. The setup ids are new for each run, so that runs on one broker do not meet.
 *
 * A consumer that joins its group starts at the end of the topic (no stored offset), so the spec first sends `GetState`
 * every second until the agent answers, and only then runs a case. Every reply of a case is checked against the types
 * of the contract (`svtTestProcessingAgentReplyProblems`), and every state event too (`shapeOfStateEvent`).
 */
const describeWithBroker = process.env.SVT_TEST_PROCESSING_AGENT_E2E_KAFKA === '1' ? describe : describe.skip

/** Ids of test setups that no other run uses: from 1000000000 up, below the largest id, 2147483647. */
const BASE = 1_000_000_000 + Math.floor(Math.random() * 1_000_000_000)
const SETUP_A = BASE
const SETUP_B = BASE + 1
/** The setup of the agent that is restarted. */
const SETUP_C = BASE + 2
/** The setup of the agent with the real client of the DB agent; the spec answers its reads as the DB agent does. */
const SETUP_D = BASE + 3
/** The setup of the agent whose state timer is 10 s: its events after a change stand apart from those of the timer. */
const SETUP_E = BASE + 4
const NO_AGENT = BASE + 5
const RUN = String(BASE)

/** How long a case waits for more replies, or for one that must not come. */
const QUIET_MS = 3000

type ReplyRecord = {
    reply: SvtTestProcessingAgentReply
    headers: IHeaders
    partition: number
}

type StateRecord = {
    key: string | null
    value: { type: string; data: { state: EpicTestProcessingState } }
    at: number
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describeWithBroker('the Kafka layer of TestProcessingAgent (e2e, a real broker)', () => {

    const brokers = [process.env.SVT_TEST_PROCESSING_AGENT_KAFKA_BROKER ?? 'localhost:9185']
    const kafka = new Kafka({ clientId: `svt-test-processing-agent-e2e-${RUN}`, brokers, logLevel: logLevel.NOTHING })
    /** Every reply record of the run, by correlation id: a case counts them. */
    const replies = new Map<string, ReplyRecord[]>()
    const states: StateRecord[] = []
    const agents: SvtTestProcessingAgentTestAgent[] = []
    let producer: Producer
    let replyConsumer: Consumer
    let stateConsumer: Consumer
    let dbAgentConsumer: Consumer
    /** The reads of a test setup that the spec answered as the DB agent. */
    const dbReads: unknown[] = []
    let agentA: SvtTestProcessingAgentTestAgent

    beforeAll(async () => {
        // The first agent creates the topics with their settings.
        agentA = await startAgent(SETUP_A)
        producer = kafka.producer({ createPartitioner: Partitioners.DefaultPartitioner })
        await producer.connect()
        dbAgentConsumer = await answerAsDbAgent()
        replyConsumer = await consume(SvtTestProcessingAgentKafka.TopicName.RequestReply, ({ message, partition }) => {
            const correlationId = message.headers?.[SvtTestProcessingAgentKafka.Header.CorrelationId]?.toString()
            if (correlationId && message.value) {
                const reply = JSON.parse(message.value.toString()) as SvtTestProcessingAgentReply
                replies.set(correlationId, [...(replies.get(correlationId) ?? []), { reply, headers: message.headers ?? {}, partition }])
            }
        })
        stateConsumer = await consume(SvtTestProcessingAgentKafka.TopicName.State, ({ message }) => {
            const value = JSON.parse(message.value?.toString() ?? '{}') as StateRecord['value']
            states.push({ key: message.key?.toString() ?? null, value, at: Date.now() })
        })
        await waitUntilAnswered(SETUP_A)
    }, 120_000)

    afterAll(async () => {
        await Promise.all(agents.map((agent) => agent.stop().catch(() => undefined)))
        await producer?.disconnect()
        await replyConsumer?.disconnect()
        await stateConsumer?.disconnect()
        await dbAgentConsumer?.disconnect()
    })

    /** Starts an agent with a fake DB agent that has its setup, unless the caller gives another client. */
    async function startAgent(
        testSetupId: number,
        db: SvtTestProcessingAgentFakeDbClient | null = fakeDbWith(testSetupId),
        env: Record<string, string> = {},
    ): Promise<SvtTestProcessingAgentTestAgent> {
        const agent = await SvtTestProcessingAgentTestAgent.start(testSetupId, db, env)
        agents.push(agent)
        return agent
    }

    function fakeDbWith(testSetupId: number, name = `Bench ${testSetupId}`): SvtTestProcessingAgentFakeDbClient {
        const db = new SvtTestProcessingAgentFakeDbClient()
        db.setSetup(fakeTestSetup({ id: testSetupId, name }))
        return db
    }

    async function stopAgent(agent: SvtTestProcessingAgentTestAgent): Promise<void> {
        await agent.stop()
        agents.splice(agents.indexOf(agent), 1)
    }

    /**
     * Plays the DB agent for `SETUP_D` only: answers its `GetAllSvtTestSetups` as `svt-db-agent-next` does (to
     * `kafka_replyTopic` and `kafka_replyPartition`, with the correlation id and `kafka_nest-is-disposed`). Another DB
     * agent on the same broker (a local run of the DB agent) would answer it as well, without the setup.
     */
    async function answerAsDbAgent(): Promise<Consumer> {
        const admin = kafka.admin()
        await admin.connect()
        await admin.createTopics({ topics: [{ topic: SvtDbAgentKafka.TopicName.Request, numPartitions: 1 }] })
        await admin.disconnect()
        return consume(SvtDbAgentKafka.TopicName.Request, ({ message }) => {
            const request = JSON.parse(message.value?.toString() ?? '{}') as { type?: string; data?: { filter?: { ids?: number[] } } }
            const headers = message.headers ?? {}
            const replyTopic = headers[SvtTestProcessingAgentKafka.Header.ReplyTopic]?.toString()
            const ids = request.data?.filter?.ids
            if (request.type !== 'GetAllSvtTestSetups' || ids?.length !== 1 || ids[0] !== SETUP_D || !replyTopic) {
                return
            }
            dbReads.push(request.data)
            void producer.send({
                topic: replyTopic,
                messages: [{
                    partition: Number(headers[SvtTestProcessingAgentKafka.Header.ReplyPartition]?.toString() ?? 0),
                    headers: {
                        [SvtTestProcessingAgentKafka.Header.CorrelationId]:
                            headers[SvtTestProcessingAgentKafka.Header.CorrelationId]?.toString() ?? '',
                        [SvtTestProcessingAgentKafka.Header.NestIsDisposed]: Buffer.alloc(1),
                    },
                    value: JSON.stringify({
                        type: 'GetAllSvtTestSetupsReply',
                        status: 'Success',
                        data: { items: [fakeTestSetup({ id: SETUP_D, name: 'Bench D', generalLocation: 'Prague' })], totalCount: 1 },
                        error: { code: 0, message: '' },
                    }),
                }],
            })
        })
    }

    /** A consumer of a topic in a group of its own; resolves once it holds the partition. */
    async function consume(topic: string, onMessage: (payload: EachMessagePayload) => void): Promise<Consumer> {
        const consumer = kafka.consumer({ groupId: `svt-test-processing-agent-e2e-${RUN}-${randomUUID()}`, sessionTimeout: 6000 })
        await consumer.connect()
        await consumer.subscribe({ topic, fromBeginning: false })
        const joined = new Promise<void>((resolve) => consumer.on(consumer.events.GROUP_JOIN, () => resolve()))
        await consumer.run({
            autoCommit: false,
            eachMessage: (payload) => {
                onMessage(payload)
                return Promise.resolve()
            },
        })
        await joined
        return consumer
    }

    /** Produces one request as a sender does; returns its correlation id. */
    async function send(
        type: string,
        testSetupId: unknown,
        options: { correlationId?: string; copies?: number; data?: Record<string, unknown>; userId?: string } = {},
    ): Promise<string> {
        const correlationId = options.correlationId ?? randomUUID()
        const message = {
            value: JSON.stringify({ type, data: { testSetupId, ...options.data } }),
            headers: {
                [SvtTestProcessingAgentKafka.Header.CorrelationId]: correlationId,
                [SvtTestProcessingAgentKafka.Header.ReplyTopic]: SvtTestProcessingAgentKafka.TopicName.RequestReply,
                [SvtTestProcessingAgentKafka.Header.ReplyPartition]: '0',
                ...(options.userId === undefined ? {} : { [SvtKafkaHeader.UserId]: options.userId }),
            },
        }
        await producer.send({
            topic: SvtTestProcessingAgentKafka.TopicName.Request,
            messages: Array.from({ length: options.copies ?? 1 }, () => message),
        })
        return correlationId
    }

    /** The replies to one request that arrived within `ms`, each checked against the types of the contract. */
    async function repliesWithin(correlationId: string, type: string, ms = QUIET_MS): Promise<ReplyRecord[]> {
        await sleep(ms)
        const records = replies.get(correlationId) ?? []
        for (const record of records) {
            expect(svtTestProcessingAgentReplyProblems(type, record.reply)).toEqual([])
        }
        return records
    }

    /** Sends `GetState` every second until the agent of the setup answers one (at most 30 s). */
    async function waitUntilAnswered(testSetupId: number): Promise<void> {
        const sent: string[] = []
        const deadline = Date.now() + 30_000
        while (Date.now() < deadline) {
            sent.push(await send(SvtTestProcessingAgentKafka.MessageType.GetState, testSetupId))
            await sleep(1000)
            if (sent.some((id) => replies.has(id))) {
                return
            }
        }
        throw new Error(`The agent of test setup ${testSetupId} did not answer GetState within 30 s`)
    }

    /** The state events of a setup (by the key of the record), each checked against the types of the contract. */
    function eventsOf(testSetupId: number): StateRecord[] {
        const events = states.filter((record) => record.key === String(testSetupId))
        for (const event of events) {
            expect(shapeOfStateEvent.problems(event.value, 'event')).toEqual([])
        }
        return events
    }

    it('answers GetState with the state of its setup: the record from the DB, no tools, no test', async () => {
        const correlationId = await send(SvtTestProcessingAgentKafka.MessageType.GetState, SETUP_A)

        const [record, ...more] = await repliesWithin(correlationId, 'GetState')

        expect(more).toEqual([])
        expect(record.partition).toBe(0)
        expect(record.headers[SvtTestProcessingAgentKafka.Header.CorrelationId]?.toString()).toBe(correlationId)
        expect(record.headers[SvtTestProcessingAgentKafka.Header.NestIsDisposed]).toEqual(Buffer.alloc(1))
        expect(Object.keys(record.reply)).toEqual(['type', 'status', 'data', 'error'])
        const state = (record.reply.data as SvtTestProcessingAgentKafka.GetStateReplyMessageData).state
        expect(state).toEqual({
            testSetupId: SETUP_A,
            seq: expect.any(Number) as number,
            sentAt: expect.any(String) as string,
            agent: { version: expect.any(String) as string, startedAt: expect.any(String) as string },
            db: { reachable: true, checkedAt: expect.any(String) as string, lastError: null },
            setup: { found: true, name: `Bench ${SETUP_A}`, generalLocation: 'CERN', readAt: expect.any(String) as string },
            tools: [],
            current: null,
            last: null,
        })
        expect(state.seq).toBeGreaterThan(0)
    })

    it('answers a NestJS ClientKafka with exactly one value, and its observable completes', async () => {
        const client = new ClientKafka({
            client: { clientId: `svt-test-processing-agent-e2e-${RUN}`, brokers, logLevel: logLevel.NOTHING },
            consumer: { groupId: `svt-test-processing-agent-e2e-${RUN}-nest` },
            producer: { createPartitioner: Partitioners.DefaultPartitioner },
            run: { autoCommit: false },
        })
        client.subscribeToResponseOf(SvtTestProcessingAgentKafka.TopicName.Request)
        try {
            await client.connect()
            const deadline = Date.now() + 30_000
            const replyTopic = SvtTestProcessingAgentKafka.TopicName.RequestReply
            while (client.getConsumerAssignments()[replyTopic] === undefined && Date.now() < deadline) {
                await sleep(50)
            }

            // NestJS sends a class instance as [object Object]: a plain { type, data } object goes as JSON.
            const message = new SvtTestProcessingAgentKafka.GetStateMessage({ testSetupId: SETUP_A })
            const request = { type: message.type, data: message.data }
            const values = await firstValueFrom(client
                .send<SvtTestProcessingAgentReply>(SvtTestProcessingAgentKafka.TopicName.Request, request)
                .pipe(toArray(), timeout(15_000)))

            expect(values).toHaveLength(1)
            expect(svtTestProcessingAgentReplyProblems('GetState', values[0])).toEqual([])
            expect((values[0].data as SvtTestProcessingAgentKafka.GetStateReplyMessageData).state.testSetupId).toBe(SETUP_A)
        }
        finally {
            await client.close()
        }
    })

    it('lets only the agent of the named setup answer when two setups share the broker', async () => {
        const agentB = await startAgent(SETUP_B)
        await waitUntilAnswered(SETUP_B)

        const forA = await send(SvtTestProcessingAgentKafka.MessageType.GetState, SETUP_A)
        const forB = await send(SvtTestProcessingAgentKafka.MessageType.GetState, SETUP_B)
        const [repliesA, repliesB] = [await repliesWithin(forA, 'GetState'), await repliesWithin(forB, 'GetState', 0)]

        expect(repliesA).toHaveLength(1)
        expect((repliesA[0].reply.data as SvtTestProcessingAgentKafka.GetStateReplyMessageData).state.testSetupId).toBe(SETUP_A)
        expect(repliesB).toHaveLength(1)
        expect((repliesB[0].reply.data as SvtTestProcessingAgentKafka.GetStateReplyMessageData).state.testSetupId).toBe(SETUP_B)
        await stopAgent(agentB)
    })

    it('sends no reply for a setup that has no agent, nor for a request without a setup id that it can read', async () => {
        const handle = vi.spyOn(agentA.dispatcher, 'handle')
        const sent = [
            await send(SvtTestProcessingAgentKafka.MessageType.GetState, NO_AGENT),
            await send(SvtTestProcessingAgentKafka.MessageType.GetState, String(SETUP_A)),
            await send(SvtTestProcessingAgentKafka.MessageType.GetState, 0),
            await send(SvtTestProcessingAgentKafka.MessageType.GetState, -SETUP_A),
            await send(SvtTestProcessingAgentKafka.MessageType.GetState, undefined),
        ]

        await sleep(QUIET_MS)
        expect(sent.map((id) => replies.get(id) ?? [])).toEqual(sent.map(() => []))
        expect(handle).not.toHaveBeenCalled()
        handle.mockRestore()
    })

    it('serves StartTest and AbortTest: each needs a user (the run of a test is in test-e2e/run/)', async () => {
        for (const type of [SvtTestProcessingAgentKafka.MessageType.StartTest, SvtTestProcessingAgentKafka.MessageType.AbortTest]) {
            const correlationId = await send(type, SETUP_A, { data: { testId: 123 } })
            const [record, ...more] = await repliesWithin(correlationId, type)

            expect(more).toEqual([])
            expect(record.reply).toEqual({
                type: `${type}Reply`,
                status: 'Unauthorized',
                data: null,
                error: { code: 401, message: `${type} needs a user: send the header svt_userId` },
            })
        }
    })

    it('runs the same record produced twice once, with one reply', async () => {
        const handle = vi.spyOn(agentA.dispatcher, 'handle')
        const correlationId = randomUUID()

        await send(SvtTestProcessingAgentKafka.MessageType.GetState, SETUP_A, { correlationId, copies: 2 })
        const records = await repliesWithin(correlationId, 'GetState')

        expect(records).toHaveLength(1)
        expect(handle.mock.calls.filter(([request]) => request.correlationId === correlationId)).toHaveLength(1)
        handle.mockRestore()
    })

    it('answers a request that waited more than 30 s by the broker\'s clock Unavailable, and does not run it', async () => {
        // The request topic keeps the broker's time stamps (LogAppendTime): a record is old only when it waited in the
        // topic. The agent's consumer is paused while the record waits, as a consumer that is behind would be.
        const consumer = agentA.app.get(SvtTestProcessingAgentRequestConsumer)
        const handle = vi.spyOn(agentA.dispatcher, 'handle')
        consumer.pauseFetchingForSpecs()
        let correlationId = ''
        try {
            correlationId = await send(SvtTestProcessingAgentKafka.MessageType.GetState, SETUP_A)
            await sleep(32_000)
        }
        finally {
            consumer.resumeFetchingForSpecs()
        }

        await vi.waitFor(() => expect(replies.has(correlationId)).toBe(true), { timeout: 15_000, interval: 100 })
        const [record, ...more] = await repliesWithin(correlationId, 'GetState', 1000)

        expect(more).toEqual([])
        expect(record.reply).toEqual({
            type: 'GetStateReply',
            status: 'Unavailable',
            data: null,
            error: { code: 503, message: expect.stringMatching(/^The request is too old \(3\d s\): send it again$/) as string },
        })
        expect(handle.mock.calls.filter(([request]) => request.correlationId === correlationId)).toEqual([])
        expect(agentA.role).toBe('active')
        handle.mockRestore()
    }, 90_000)

    it('publishes its state on the state topic every interval, with the setup id as a text as the key', async () => {
        const from = Date.now()
        await sleep(3500)
        const events = eventsOf(SETUP_A).filter(({ at }) => at >= from)

        expect(events.length).toBeGreaterThanOrEqual(3)
        for (const event of events) {
            expect(event.value.type).toBe('TestSetupState')
            expect(event.value.data.state).toMatchObject({ testSetupId: SETUP_A, setup: { found: true } })
        }
        const seqs = events.map((event) => event.value.data.state.seq)
        expect(seqs).toEqual(seqs.map((_, index) => seqs[0] + index))
    })

    it('publishes an event after a change at once, and none for a read that found nothing new', async () => {
        // A timer of 10 s and a read every second: an event between two ticks of the timer comes from a change.
        const db = fakeDbWith(SETUP_E, 'Bench E')
        const agent = await startAgent(SETUP_E, db, {
            SVT_TEST_PROCESSING_AGENT_STATE_INTERVAL_MS: '10000',
            SVT_TEST_PROCESSING_AGENT_SETUP_READ_MS: '1000',
        })
        await waitUntilAnswered(SETUP_E)
        await vi.waitFor(() => expect(eventsOf(SETUP_E).at(-1)?.value.data.state.setup.found).toBe(true), {
            timeout: 15_000,
            interval: 100,
        })
        // Right after an event of the timer: the next one is 10 s away.
        const count = eventsOf(SETUP_E).length
        await vi.waitFor(() => expect(eventsOf(SETUP_E).length).toBeGreaterThan(count), { timeout: 15_000, interval: 50 })

        const quiet = eventsOf(SETUP_E).length
        const reads = db.requests.length
        await sleep(3000)
        expect(db.requests.length).toBeGreaterThanOrEqual(reads + 2)
        expect(eventsOf(SETUP_E)).toHaveLength(quiet)

        const changedAt = Date.now()
        db.setSetup(fakeTestSetup({ id: SETUP_E, name: 'Bench E2' }))
        await vi.waitFor(() => expect(eventsOf(SETUP_E).at(-1)?.value.data.state.setup.name).toBe('Bench E2'), {
            timeout: 4000,
            interval: 50,
        })

        const [changed] = eventsOf(SETUP_E).slice(quiet)
        expect(changed.at - changedAt).toBeLessThan(4000)
        expect(changed.value.data.state.seq).toBe(eventsOf(SETUP_E)[quiet - 1].value.data.state.seq + 1)
        await stopAgent(agent)
    }, 60_000)

    it('has created its topics with one partition, the broker\'s time stamps on requests and the retention of states', async () => {
        const admin = kafka.admin()
        await admin.connect()
        try {
            const topics = Object.values(SvtTestProcessingAgentKafka.TopicName)
            const metadata = await admin.fetchTopicMetadata({ topics })
            expect(metadata.topics.map(({ name, partitions }) => [name, partitions.length]).sort())
                .toEqual(topics.map((topic) => [topic, 1]).sort())
            const configs = await admin.describeConfigs({
                includeSynonyms: false,
                resources: topics.map((name) => ({ type: ConfigResourceTypes.TOPIC, name })),
            })
            const setting = (topic: string, name: string) => configs.resources.find((resource) => resource.resourceName === topic)
                ?.configEntries.find((entry) => entry.configName === name)?.configValue
            expect(setting(SvtTestProcessingAgentKafka.TopicName.Request, 'message.timestamp.type')).toBe('LogAppendTime')
            expect(setting(SvtTestProcessingAgentKafka.TopicName.State, 'retention.ms')).toBe('3600000')
            expect(setting(SvtTestProcessingAgentKafka.TopicName.State, 'segment.ms')).toBe('600000')
        }
        finally {
            await admin.disconnect()
        }
    })

    it('reads its setup with the real client of the DB agent as soon as that client can send, also right after the start', async () => {
        // A read period of 60 s: a first read that found the client not ready would wait that long for the next one.
        const agent = await startAgent(SETUP_D, null, { SVT_TEST_PROCESSING_AGENT_SETUP_READ_MS: '60000' })

        await vi.waitFor(() => expect(agent.state.current.setup.found).toBe(true), { timeout: 15_000, interval: 100 })

        expect(agent.role).toBe('active')
        expect(agent.state.snapshot()).toMatchObject({
            db: { reachable: true, lastError: null },
            setup: { found: true, name: 'Bench D', generalLocation: 'Prague' },
        })
        expect(dbReads[0]).toEqual({ filter: { ids: [SETUP_D] } })
        await stopAgent(agent)
    })

    it('does not run a request that was produced while the agent was down', async () => {
        const first = await startAgent(SETUP_C)
        await waitUntilAnswered(SETUP_C)
        await stopAgent(first)

        const whileDown = await send(SvtTestProcessingAgentKafka.MessageType.GetState, SETUP_C)
        await startAgent(SETUP_C)
        await waitUntilAnswered(SETUP_C)

        expect(await repliesWithin(whileDown, 'GetState')).toEqual([])
    })

    it('lets one of two instances of the same setup answer; the other one waits and publishes nothing', async () => {
        const version = `standby-${RUN}`
        const second = await startAgent(SETUP_A, fakeDbWith(SETUP_A), { APP_VERSION: version })
        const deadline = Date.now() + 30_000
        while (second.role === 'joining' && Date.now() < deadline) {
            await sleep(100)
        }
        // A join of a member makes the group rebalance; the active one starts again at the end of the topic.
        await waitUntilAnswered(SETUP_A)
        const from = Date.now()

        const correlationId = await send(SvtTestProcessingAgentKafka.MessageType.GetState, SETUP_A)
        const records = await repliesWithin(correlationId, 'GetState')

        expect(records).toHaveLength(1)
        expect((records[0].reply.data as SvtTestProcessingAgentKafka.GetStateReplyMessageData).state.agent.version).not.toBe(version)
        expect([agentA.role, second.role]).toEqual(['active', 'standby'])
        const recent = eventsOf(SETUP_A).filter(({ at }) => at >= from)
        expect(recent.length).toBeGreaterThan(0)
        expect(recent.filter((event) => event.value.data.state.agent.version === version)).toEqual([])
        expect(second.db?.requests).toEqual([])
        await stopAgent(second)
    })

    it('hands the partition to the waiting instance when the active one stops, and that one publishes then', async () => {
        const version = `second-${RUN}`
        const second = await startAgent(SETUP_A, fakeDbWith(SETUP_A, 'Bench A of the second'), { APP_VERSION: version })
        const deadline = Date.now() + 30_000
        while (second.role !== 'standby' && Date.now() < deadline) {
            await sleep(100)
        }
        expect(second.role).toBe('standby')

        await stopAgent(agentA)
        while (second.role !== 'active' && Date.now() < deadline + 30_000) {
            await sleep(100)
        }
        await waitUntilAnswered(SETUP_A)

        expect(second.role).toBe('active')
        await vi.waitFor(() => expect(eventsOf(SETUP_A).at(-1)?.value.data.state).toMatchObject({
            agent: { version },
            setup: { found: true, name: 'Bench A of the second' },
        }), { timeout: 10_000, interval: 100 })
        agentA = second
    })

})
