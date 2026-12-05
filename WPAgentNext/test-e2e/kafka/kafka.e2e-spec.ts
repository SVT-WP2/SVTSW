import { randomUUID } from 'node:crypto'

import { ClientKafka } from '@nestjs/microservices'
import { ConfigResourceTypes, Consumer, EachMessagePayload, IHeaders, Kafka, logLevel, Partitioners, Producer } from 'kafkajs'
import { firstValueFrom, timeout, toArray } from 'rxjs'
import { EpicWpAgentState, SvtUserRole } from 'svt-ts-types'
import { SvtDbAgentKafka, SvtKafkaHeader, SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import { svtWpAgentNextReplyProblems } from '../../src/modules/contract'
import { fakeUser, fakeWpMachineOperatingData, SvtWpAgentNextFakeDbClient } from '../../src/modules/db/testing'
import { SvtWpAgentNextReply } from '../../src/modules/dispatch'
import { SvtWpAgentNextTestAgent } from '../utils'


/**
 * The spec of the Kafka layer against a real broker: set `SVT_WP_AGENT_NEXT_E2E_KAFKA=1`, with the broker of
 * `.env.test` (`localhost:9185`: `Dev/docker-compose.e2e.yml`, and the service of CI). It starts real agents in this
 * process (with the fake client of the DB agent) and plays their senders: kafkajs with the headers of the conventions,
 * and a NestJS `ClientKafka`. The machine names are new for each run, so that runs on one broker do not meet.
 *
 * A consumer that joins its group starts at the end of the topic (no stored offset), so the spec first sends `GetState`
 * every second until the agent answers, and only then runs a case.
 */
const describeWithBroker = process.env.SVT_WP_AGENT_NEXT_E2E_KAFKA === '1' ? describe : describe.skip

const RUN = randomUUID().slice(0, 6).toUpperCase()
const MACHINE_A = `WPE2E-A-${RUN}`
const MACHINE_B = `WPE2E-B-${RUN}`
const MACHINE_C = `WPE2E-C-${RUN}`
/** The machine of the agent with the real client of the DB agent; the spec answers its reads as the DB agent does. */
const MACHINE_D = `WPE2E-D-${RUN}`
/** The machine of the agent that runs a command of 40 s (#430). */
const MACHINE_E = `WPE2E-E-${RUN}`
const NO_AGENT = `WPE2E-NONE-${RUN}`

/** How long a case waits for more replies, or for one that must not come. */
const QUIET_MS = 3000

type ReplyRecord = {
    reply: SvtWpAgentNextReply
    headers: IHeaders
    partition: number
}

type StateRecord = {
    key: string | null
    value: { type: string; data: { state: EpicWpAgentState } }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describeWithBroker('the Kafka layer of WPAgentNext (e2e, a real broker)', () => {

    const brokers = [process.env.SVT_WP_AGENT_NEXT_KAFKA_BROKER ?? 'localhost:9185']
    const kafka = new Kafka({ clientId: `svt-wp-agent-next-e2e-${RUN}`, brokers, logLevel: logLevel.NOTHING })
    /** Every reply record of the run, by correlation id: a case counts them. */
    const replies = new Map<string, ReplyRecord[]>()
    const states: StateRecord[] = []
    const agents: SvtWpAgentNextTestAgent[] = []
    let producer: Producer
    let replyConsumer: Consumer
    let stateConsumer: Consumer
    let dbAgentConsumer: Consumer
    /** The reads of the machine's data that the spec answered as the DB agent, by machine name. */
    const dbReads: string[] = []
    let agentA: SvtWpAgentNextTestAgent

    beforeAll(async () => {
        // The first agent creates the topics with their settings.
        agentA = await startAgent(MACHINE_A)
        producer = kafka.producer({ createPartitioner: Partitioners.DefaultPartitioner })
        await producer.connect()
        dbAgentConsumer = await answerAsDbAgent()
        replyConsumer = await consume(SvtWpAgentNextKafka.TopicName.RequestReply, ({ message, partition }) => {
            const correlationId = message.headers?.[SvtWpAgentNextKafka.Header.CorrelationId]?.toString()
            if (correlationId && message.value) {
                const reply = JSON.parse(message.value.toString()) as SvtWpAgentNextReply
                replies.set(correlationId, [...(replies.get(correlationId) ?? []), { reply, headers: message.headers ?? {}, partition }])
            }
        })
        stateConsumer = await consume(SvtWpAgentNextKafka.TopicName.State, ({ message }) => {
            const value = JSON.parse(message.value?.toString() ?? '{}') as StateRecord['value']
            states.push({ key: message.key?.toString() ?? null, value })
        })
        await waitUntilAnswered(MACHINE_A)
    }, 120_000)

    afterAll(async () => {
        await Promise.all(agents.map((agent) => agent.stop().catch(() => undefined)))
        await producer?.disconnect()
        await replyConsumer?.disconnect()
        await stateConsumer?.disconnect()
        await dbAgentConsumer?.disconnect()
    })

    async function startAgent(...args: Parameters<typeof SvtWpAgentNextTestAgent.start>): Promise<SvtWpAgentNextTestAgent> {
        const agent = await SvtWpAgentNextTestAgent.start(...args)
        agents.push(agent)
        return agent
    }

    /**
     * Plays the DB agent for `MACHINE_D` only: answers its `GetWpMachineOperatingData` as `svt-db-agent-next` does
     * (to `kafka_replyTopic` and `kafka_replyPartition`, with the correlation id and `kafka_nest-is-disposed`). Another
     * DB agent on the same broker (a local run of the DB agent's e2e) would answer `NotFound` for it as well.
     */
    async function answerAsDbAgent(): Promise<Consumer> {
        const admin = kafka.admin()
        await admin.connect()
        await admin.createTopics({ topics: [{ topic: SvtDbAgentKafka.TopicName.Request, numPartitions: 1 }] })
        await admin.disconnect()
        return consume(SvtDbAgentKafka.TopicName.Request, ({ message }) => {
            const request = JSON.parse(message.value?.toString() ?? '{}') as { type?: string; data?: { wpMachineName?: string } }
            const headers = message.headers ?? {}
            const replyTopic = headers[SvtWpAgentNextKafka.Header.ReplyTopic]?.toString()
            if (request.type !== 'GetWpMachineOperatingData' || request.data?.wpMachineName !== MACHINE_D || !replyTopic) {
                return
            }
            dbReads.push(request.data.wpMachineName)
            void producer.send({
                topic: replyTopic,
                messages: [{
                    partition: Number(headers[SvtWpAgentNextKafka.Header.ReplyPartition]?.toString() ?? 0),
                    headers: {
                        [SvtWpAgentNextKafka.Header.CorrelationId]: headers[SvtWpAgentNextKafka.Header.CorrelationId]?.toString() ?? '',
                        [SvtWpAgentNextKafka.Header.NestIsDisposed]: Buffer.alloc(1),
                    },
                    value: JSON.stringify({
                        type: 'GetWpMachineOperatingDataReply',
                        status: 'Success',
                        data: { entity: fakeWpMachineOperatingData() },
                        error: { code: 0, message: '' },
                    }),
                }],
            })
        })
    }

    async function stopAgent(agent: SvtWpAgentNextTestAgent): Promise<void> {
        await agent.stop()
        agents.splice(agents.indexOf(agent), 1)
    }

    /** A consumer of a topic in a group of its own; resolves once it holds the partition. */
    async function consume(topic: string, onMessage: (payload: EachMessagePayload) => void): Promise<Consumer> {
        const consumer = kafka.consumer({ groupId: `svt-wp-agent-next-e2e-${RUN}-${randomUUID()}`, sessionTimeout: 6000 })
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
        wpMachineName: string,
        options: { correlationId?: string; copies?: number; data?: Record<string, unknown>; userId?: string } = {},
    ): Promise<string> {
        const correlationId = options.correlationId ?? randomUUID()
        const message = {
            value: JSON.stringify({ type, data: { wpMachineName, ...options.data } }),
            headers: {
                [SvtWpAgentNextKafka.Header.CorrelationId]: correlationId,
                [SvtWpAgentNextKafka.Header.ReplyTopic]: SvtWpAgentNextKafka.TopicName.RequestReply,
                [SvtWpAgentNextKafka.Header.ReplyPartition]: '0',
                ...(options.userId === undefined ? {} : { [SvtKafkaHeader.UserId]: options.userId }),
            },
        }
        await producer.send({
            topic: SvtWpAgentNextKafka.TopicName.Request,
            messages: Array.from({ length: options.copies ?? 1 }, () => message),
        })
        return correlationId
    }

    /** The replies to one request that arrived within `ms`. */
    async function repliesWithin(correlationId: string, ms = QUIET_MS): Promise<ReplyRecord[]> {
        await sleep(ms)
        return replies.get(correlationId) ?? []
    }

    /** Sends `GetState` every second until the agent of the machine answers one (at most 30 s). */
    async function waitUntilAnswered(machineName: string): Promise<void> {
        const sent: string[] = []
        const deadline = Date.now() + 30_000
        while (Date.now() < deadline) {
            sent.push(await send(SvtWpAgentNextKafka.MessageType.GetState, machineName))
            await sleep(1000)
            if (sent.some((id) => replies.has(id))) {
                return
            }
        }
        throw new Error(`The agent of ${machineName} did not answer GetState within 30 s`)
    }

    it('answers a NestJS ClientKafka with exactly one value, and its observable completes', async () => {
        const client = new ClientKafka({
            client: { clientId: `svt-wp-agent-next-e2e-${RUN}`, brokers, logLevel: logLevel.NOTHING },
            consumer: { groupId: `svt-wp-agent-next-e2e-${RUN}-nest` },
            producer: { createPartitioner: Partitioners.DefaultPartitioner },
            run: { autoCommit: false },
        })
        client.subscribeToResponseOf(SvtWpAgentNextKafka.TopicName.Request)
        try {
            await client.connect()
            const deadline = Date.now() + 30_000
            while (client.getConsumerAssignments()[SvtWpAgentNextKafka.TopicName.RequestReply] === undefined && Date.now() < deadline) {
                await sleep(50)
            }

            const values = await firstValueFrom(client
                .send<SvtWpAgentNextReply>(SvtWpAgentNextKafka.TopicName.Request, { type: 'GetState', data: { wpMachineName: MACHINE_A } })
                .pipe(toArray(), timeout(15_000)))

            expect(values).toHaveLength(1)
            expect(Object.keys(values[0])).toEqual(['type', 'status', 'data', 'error'])
            expect(values[0]).toMatchObject({ type: 'GetStateReply', status: 'Success', error: { code: 0, message: '' } })
            expect((values[0].data as { state: EpicWpAgentState }).state.wpMachineName).toBe(MACHINE_A)
        }
        finally {
            await client.close()
        }
    })

    it('answers a request for its machine with the reply headers of the convention, to the partition of the request', async () => {
        const correlationId = await send(SvtWpAgentNextKafka.MessageType.GetState, ` ${MACHINE_A.toLowerCase()} `)

        const [record, ...more] = await repliesWithin(correlationId)

        expect(more).toEqual([])
        expect(record.partition).toBe(0)
        expect(record.headers[SvtWpAgentNextKafka.Header.CorrelationId]?.toString()).toBe(correlationId)
        expect(record.headers[SvtWpAgentNextKafka.Header.NestIsDisposed]).toEqual(Buffer.alloc(1))
        expect(record.reply.data?.['state']).toMatchObject({ wpMachineName: MACHINE_A, agent: { mock: true } })
    })

    it('lets only the agent of the named machine answer when two machines share the broker', async () => {
        const agentB = await startAgent(MACHINE_B)
        await waitUntilAnswered(MACHINE_B)

        const forA = await send(SvtWpAgentNextKafka.MessageType.GetState, MACHINE_A)
        const forB = await send(SvtWpAgentNextKafka.MessageType.GetState, MACHINE_B)
        const [repliesA, repliesB] = [await repliesWithin(forA), await repliesWithin(forB, 0)]

        expect(repliesA).toHaveLength(1)
        expect((repliesA[0].reply.data as { state: EpicWpAgentState }).state.wpMachineName).toBe(MACHINE_A)
        expect(repliesB).toHaveLength(1)
        expect((repliesB[0].reply.data as { state: EpicWpAgentState }).state.wpMachineName).toBe(MACHINE_B)
        await stopAgent(agentB)
    })

    it('sends no reply for a machine that has no agent', async () => {
        const correlationId = await send(SvtWpAgentNextKafka.MessageType.GetState, NO_AGENT)

        expect(await repliesWithin(correlationId)).toEqual([])
    })

    it('answers an unknown type with BadRequest and keeps serving', async () => {
        const unknown = await send('MoveTheMoon', MACHINE_A)
        const [record] = await repliesWithin(unknown)

        expect(record.reply).toEqual({
            type: 'MoveTheMoonReply',
            status: 'BadRequest',
            data: null,
            error: { code: 400, message: 'Unknown request type: MoveTheMoon' },
        })
    })

    it('answers GetCommands with the command list of its tool (the fake tool here), with no user', async () => {
        await vi.waitFor(() => expect(agentA.commands.everWorked).toBe(true), { timeout: 15_000 })
        const correlationId = await send(SvtWpAgentNextKafka.MessageType.GetCommands, MACHINE_A)
        const [record] = await repliesWithin(correlationId)

        expect(record.reply).toMatchObject({ type: 'GetCommandsReply', status: 'Success', error: { code: 0, message: '' } })
        const data = record.reply.data as SvtWpAgentNextKafka.GetCommandsReplyMessageData
        expect(data.toolVersion).toBe('9.9.9')
        const names = data.commands.map(({ name }) => name)
        expect(names).toEqual(expect.arrayContaining(['RestartTool', 'ShowStatus', 'MoveChuckXY']))
        // Initialize and Disconnect are the functions Connect and Disconnect since #464.
        for (const name of ['Shutdown', 'Initialize', 'Disconnect']) {
            expect(names).not.toContain(name)
        }
        expect(data.commands.filter(({ origin, level }) => origin === 'tool' && level === SvtUserRole.User)).toEqual([])
        expect(svtWpAgentNextReplyProblems(SvtWpAgentNextKafka.MessageType.GetCommands, record.reply)).toEqual([])
    })

    it('answers a raw Initialize and Disconnect of ExecuteCommand 404 Unknown command (#464)', async () => {
        for (const name of ['Initialize', 'Disconnect']) {
            const correlationId = await send(SvtWpAgentNextKafka.MessageType.ExecuteCommand, MACHINE_A, {
                data: { command: name, params: { force: true } },
                userId: '12',
            })
            const [record] = await repliesWithin(correlationId)
            expect(record.reply).toEqual({
                type: 'ExecuteCommandReply',
                status: 'NotFound',
                data: null,
                error: { code: 404, message: `Unknown command: ${name}` },
            })
            expect(svtWpAgentNextReplyProblems(SvtWpAgentNextKafka.MessageType.ExecuteCommand, record.reply)).toEqual([])
        }
    })

    it('publishes its state on the state topic with the machine name as the key', async () => {
        const deadline = Date.now() + 10_000
        while (!states.some((record) => record.key === MACHINE_A) && Date.now() < deadline) {
            await sleep(100)
        }
        const events = states.filter((record) => record.key === MACHINE_A)

        expect(events.length).toBeGreaterThan(0)
        const event = events[events.length - 1]
        expect(event.value.type).toBe('WpMachineState')
        expect(event.value.data.state).toMatchObject({ wpMachineName: MACHINE_A, db: { ok: true }, machine: null })
        const seqs = events.map((record) => record.value.data.state.seq)
        expect(seqs).toEqual([...seqs].sort((a, b) => a - b))
    })

    it('has created its topics with one partition, the broker\'s time stamps on requests and the retention of states', async () => {
        const admin = kafka.admin()
        await admin.connect()
        try {
            const topics = Object.values(SvtWpAgentNextKafka.TopicName)
            const metadata = await admin.fetchTopicMetadata({ topics })
            expect(metadata.topics.map(({ name, partitions }) => [name, partitions.length]).sort())
                .toEqual(topics.map((topic) => [topic, 1]).sort())
            const configs = await admin.describeConfigs({
                includeSynonyms: false,
                resources: topics.map((name) => ({ type: ConfigResourceTypes.TOPIC, name })),
            })
            const setting = (topic: string, name: string) => configs.resources.find((resource) => resource.resourceName === topic)
                ?.configEntries.find((entry) => entry.configName === name)?.configValue
            expect(setting(SvtWpAgentNextKafka.TopicName.Request, 'message.timestamp.type')).toBe('LogAppendTime')
            expect(setting(SvtWpAgentNextKafka.TopicName.State, 'retention.ms')).toBe('3600000')
            expect(setting(SvtWpAgentNextKafka.TopicName.State, 'segment.ms')).toBe('600000')
        }
        finally {
            await admin.disconnect()
        }
    })

    it('reads the machine with the real client of the DB agent as soon as that client can send, also right after the start', async () => {
        // A period of 10 s: a first read that found the client not ready would wait that long for the next one.
        const agent = await startAgent(MACHINE_D, null, { SVT_WP_AGENT_NEXT_STATE_INTERVAL_MS: '10000' })
        const deadline = Date.now() + 8000
        while (!agent.state.snapshot().db.ok && Date.now() < deadline) {
            await sleep(100)
        }

        expect(agent.role).toBe('active')
        expect(agent.state.snapshot()).toMatchObject({
            db: { ok: true, lastError: null },
            machine: { id: 1, address: '192.0.2.10', port: 35555 },
        })
        expect(dbReads.length).toBeGreaterThan(0)
        await stopAgent(agent)
    })

    it('answers ExecuteCommand of 40 s (longer than a consumer session) exactly once, and GetState at once meanwhile', async () => {
        const db = new SvtWpAgentNextFakeDbClient()
        db.setUser(fakeUser())
        const agent = await startAgent(MACHINE_E, db, { SVT_WP_AGENT_NEXT_TOOL_TESTING: 'true' })
        await waitUntilAnswered(MACHINE_E)
        await vi.waitFor(() => expect(agent.commands.everWorked).toBe(true), { timeout: 15_000 })
        const requestId = `wait-${RUN}`

        const command = await send(SvtWpAgentNextKafka.MessageType.ExecuteCommand, MACHINE_E, {
            data: { command: '_Wait', params: { ms: 40_000 }, requestId },
            userId: '12',
        })
        await vi.waitFor(() => expect(agent.state.current.operation).toMatchObject({ requestId, command: '_Wait', userId: 12 }), {
            timeout: 10_000,
            interval: 50,
        })

        const asked = Date.now()
        const state = await send(SvtWpAgentNextKafka.MessageType.GetState, MACHINE_E)
        await vi.waitFor(() => expect(replies.has(state)).toBe(true), { timeout: 5000, interval: 20 })
        expect(Date.now() - asked).toBeLessThan(5000)
        expect((replies.get(state)?.[0].reply.data as { state: EpicWpAgentState }).state.operation).toMatchObject({ requestId })

        await vi.waitFor(() => expect(replies.has(command)).toBe(true), { timeout: 50_000, interval: 200 })
        const records = await repliesWithin(command)
        expect(records).toHaveLength(1)
        expect(records[0].reply).toEqual({
            type: 'ExecuteCommandReply',
            status: 'Success',
            data: { requestId, command: '_Wait', result: { message: 'Waited 40000 ms' }, warnings: [] },
            error: { code: 0, message: '' },
        })
        expect(svtWpAgentNextReplyProblems(SvtWpAgentNextKafka.MessageType.ExecuteCommand, records[0].reply)).toEqual([])
        expect(agent.state.current).toMatchObject({
            operation: null,
            lastResult: { requestId, command: '_Wait', userId: 12, status: 'Success', message: 'Waited 40000 ms' },
        })
        expect(agent.role).toBe('active')
        await stopAgent(agent)
    }, 90_000)

    it('runs the same record produced twice once, with one reply', async () => {
        const handle = vi.spyOn(agentA.dispatcher, 'handle')
        const correlationId = randomUUID()

        await send(SvtWpAgentNextKafka.MessageType.GetState, MACHINE_A, { correlationId, copies: 2 })
        const records = await repliesWithin(correlationId)

        expect(records).toHaveLength(1)
        expect(handle.mock.calls.filter(([request]) => request.correlationId === correlationId)).toHaveLength(1)
        handle.mockRestore()
    })

    it('does not run a request that was produced while the agent was down', async () => {
        const first = await startAgent(MACHINE_C)
        await waitUntilAnswered(MACHINE_C)
        await stopAgent(first)

        const whileDown = await send(SvtWpAgentNextKafka.MessageType.GetState, MACHINE_C)
        await startAgent(MACHINE_C)
        await waitUntilAnswered(MACHINE_C)

        expect(await repliesWithin(whileDown)).toEqual([])
    })

    it('lets one of two agents with the same machine name answer, and the other one waits', async () => {
        const second = await startAgent(MACHINE_A)
        const deadline = Date.now() + 30_000
        while (second.role === 'joining' && Date.now() < deadline) {
            await sleep(100)
        }
        // A join of a member makes the group rebalance; the active one starts again at the end of the topic.
        await waitUntilAnswered(MACHINE_A)

        const correlationId = await send(SvtWpAgentNextKafka.MessageType.GetState, MACHINE_A)
        const records = await repliesWithin(correlationId)

        expect(records).toHaveLength(1)
        expect([agentA.role, second.role]).toEqual(['active', 'standby'])
        await stopAgent(second)
    })

    it('hands the partition to the waiting agent when the active one stops', async () => {
        const second = await startAgent(MACHINE_A)
        const deadline = Date.now() + 30_000
        while (second.role !== 'standby' && Date.now() < deadline) {
            await sleep(100)
        }
        expect(second.role).toBe('standby')

        await stopAgent(agentA)
        while (second.role !== 'active' && Date.now() < deadline + 30_000) {
            await sleep(100)
        }
        await waitUntilAnswered(MACHINE_A)

        expect(second.role).toBe('active')
        agentA = second
    })

})
