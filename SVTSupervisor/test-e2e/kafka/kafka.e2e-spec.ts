import { randomUUID } from 'node:crypto'

import { ClientKafka } from '@nestjs/microservices'
import { ConfigResourceTypes, logLevel, Partitioners } from 'kafkajs'
import { firstValueFrom, timeout, toArray } from 'rxjs'
import { SvtUserRole } from 'svt-ts-types'
import { SvtSupervisorKafka, SvtTestProcessingAgentKafka } from 'svt-ts-types/kafka'

import { svtSupervisorReplyProblems } from '../../src/modules/contract'
import { fakeUser } from '../../src/modules/db/testing'
import { SvtSupervisorReply } from '../../src/modules/dispatch'
import { SvtSupervisorE2eKafka, SvtSupervisorTestSupervisor } from '../utils'


/**
 * The spec of the Kafka layer of the Supervisor against a real broker: set `SVT_SUPERVISOR_E2E_KAFKA=1`, with the broker
 * of `.env.test` (`localhost:9185`: `Dev/docker-compose.e2e.yml`, and the service of CI). It starts a real Supervisor in
 * this process (with the fake client of the DB agent) and plays its senders: kafkajs with the headers of the
 * conventions, and a NestJS `ClientKafka`.
 *
 * A consumer that joins its group starts at the end of the topic (no stored offset), so the spec first sends `GetState`
 * every second until the Supervisor answers, and only then runs a case. Every reply of a case is checked against the
 * types of the contract (`svtSupervisorReplyProblems`).
 */
const describeWithBroker = process.env.SVT_SUPERVISOR_E2E_KAFKA === '1' ? describe : describe.skip

const RUN = randomUUID().slice(0, 8)

/** How long a case waits for more replies, or for one that must not come. */
const QUIET_MS = 3000

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describeWithBroker('the Kafka layer of the Supervisor (e2e, a real broker)', () => {

    let kafka: SvtSupervisorE2eKafka
    let supervisor: SvtSupervisorTestSupervisor

    beforeAll(async () => {
        // The Supervisor creates the topics with their settings.
        supervisor = await SvtSupervisorTestSupervisor.start({ APP_VERSION: `kafka-${RUN}` })
        kafka = await SvtSupervisorE2eKafka.connect(RUN)
        await kafka.waitUntilAnswered()
    }, 120_000)

    afterAll(async () => {
        await supervisor?.stop()
        await kafka?.close()
    })

    it('answers GetState with the state: the Supervisor, db and queue of its reads of the queue, no setup', async () => {
        const correlationId = await kafka.send(SvtSupervisorKafka.MessageType.GetState)

        const [record, ...more] = await kafka.repliesWithin(correlationId, 'GetState', QUIET_MS)

        expect(more).toEqual([])
        expect(record.partition).toBe(0)
        expect(record.headers[SvtSupervisorKafka.Header.CorrelationId]?.toString()).toBe(correlationId)
        expect(record.headers[SvtSupervisorKafka.Header.NestIsDisposed]).toEqual(Buffer.alloc(1))
        expect(Object.keys(record.reply)).toEqual(['type', 'status', 'data', 'error'])
        const state = (record.reply.data as SvtSupervisorKafka.GetStateReplyMessageData).state
        expect(state).toEqual({
            seq: expect.any(Number) as number,
            sentAt: expect.any(String) as string,
            supervisor: { version: `kafka-${RUN}`, startedAt: expect.any(String) as string },
            db: { reachable: true, checkedAt: expect.any(String) as string, lastError: null },
            queue: { readAt: expect.any(String) as string, waiting: 0 },
            setups: [],
        })
        expect(state.seq).toBeGreaterThan(0)
        // The active instance reads the queue by itself (#486), every second with .env.test.
        expect(new Set(supervisor.db.requests.map(({ type }) => type))).toEqual(new Set(['GetSvtTestQueue']))
    })

    it('answers a NestJS ClientKafka with exactly one value, and its observable completes', async () => {
        const brokers = [process.env.SVT_SUPERVISOR_KAFKA_BROKER ?? 'localhost:9185']
        const client = new ClientKafka({
            client: { clientId: `svt-supervisor-e2e-${RUN}`, brokers, logLevel: logLevel.NOTHING },
            consumer: { groupId: `svt-supervisor-e2e-${RUN}-nest` },
            producer: { createPartitioner: Partitioners.DefaultPartitioner },
            run: { autoCommit: false },
        })
        client.subscribeToResponseOf(SvtSupervisorKafka.TopicName.Request)
        try {
            await client.connect()
            const deadline = Date.now() + 30_000
            const replyTopic = SvtSupervisorKafka.TopicName.RequestReply
            while (client.getConsumerAssignments()[replyTopic] === undefined && Date.now() < deadline) {
                await sleep(50)
            }

            // NestJS sends a class instance as [object Object]: a plain { type, data } object goes as JSON.
            const message = new SvtSupervisorKafka.GetStateMessage()
            const request = { type: message.type, data: message.data }
            const values = await firstValueFrom(client
                .send<SvtSupervisorReply>(SvtSupervisorKafka.TopicName.Request, request)
                .pipe(toArray(), timeout(15_000)))

            expect(values).toHaveLength(1)
            expect(svtSupervisorReplyProblems('GetState', values[0])).toEqual([])
            expect((values[0].data as SvtSupervisorKafka.GetStateReplyMessageData).state.supervisor.version).toBe(`kafka-${RUN}`)
        }
        finally {
            await client.close()
        }
    })

    it('answers RunTests and CancelTests per test, with a user (#486); without one 401', async () => {
        supervisor.db.setUser(fakeUser({ id: 2, role: SvtUserRole.User }))
        for (const type of [SvtSupervisorKafka.MessageType.RunTests, SvtSupervisorKafka.MessageType.CancelTests]) {
            const correlationId = await kafka.send(type, { testIds: [1, 2] }, { userId: '2' })
            const [record, ...more] = await kafka.repliesWithin(correlationId, type, QUIET_MS)

            expect(more).toEqual([])
            expect(record.reply).toEqual({
                type: `${type}Reply`,
                status: 'Success',
                data: { items: [1, 2].map((testId) => ({
                    testId,
                    outcome: 'refused',
                    testSetupId: null,
                    message: `Test ${testId} is not in the database: check the id of the test`,
                })) },
                error: { code: 0, message: '' },
            })
            expect((await kafka.request(type, { testIds: [1] })).error).toEqual({
                code: 401,
                message: `${type} needs a user: send the header svt_userId`,
            })
        }
    })

    it('answers data that is not an object BadRequest, and sends no reply for a record without a text type', async () => {
        const noObject = await kafka.send(SvtSupervisorKafka.MessageType.GetState, 'all')
        const noType = await kafka.send('', {})

        const [record] = await kafka.repliesWithin(noObject, 'GetState', QUIET_MS)
        expect(record.reply).toEqual({
            type: 'GetStateReply',
            status: 'BadRequest',
            data: null,
            error: { code: 400, message: 'data must be an object' },
        })
        expect(kafka.replies.get(noType)).toBeUndefined()
    })

    it('runs the same record produced twice once, with one reply', async () => {
        const handle = vi.spyOn(supervisor.dispatcher, 'handle')
        const correlationId = randomUUID()

        await kafka.send(SvtSupervisorKafka.MessageType.GetState, {}, { correlationId, copies: 2 })
        const records = await kafka.repliesWithin(correlationId, 'GetState', QUIET_MS)

        expect(records).toHaveLength(1)
        expect(handle.mock.calls.filter(([request]) => request.correlationId === correlationId)).toHaveLength(1)
        handle.mockRestore()
    })

    it('answers a request that waited more than 30 s by the broker\'s clock Unavailable, and does not run it', async () => {
        // The request topic keeps the broker's time stamps (LogAppendTime): a record is old only when it waited in the
        // topic. The Supervisor's consumer is paused while the record waits, as a consumer that is behind would be.
        const consumer = supervisor.requestConsumer
        const handle = vi.spyOn(supervisor.dispatcher, 'handle')
        consumer.pauseFetchingForSpecs()
        let correlationId = ''
        try {
            correlationId = await kafka.send(SvtSupervisorKafka.MessageType.GetState)
            await sleep(32_000)
        }
        finally {
            consumer.resumeFetchingForSpecs()
        }

        await vi.waitFor(() => expect(kafka.replies.has(correlationId)).toBe(true), { timeout: 15_000, interval: 100 })
        const [record, ...more] = await kafka.repliesWithin(correlationId, 'GetState', 1000)

        expect(more).toEqual([])
        expect(record.reply).toEqual({
            type: 'GetStateReply',
            status: 'Unavailable',
            data: null,
            error: { code: 503, message: expect.stringMatching(/^The request is too old \(3\d s\): send it again$/) as string },
        })
        expect(handle.mock.calls.filter(([request]) => request.correlationId === correlationId)).toEqual([])
        expect(supervisor.role).toBe('active')
        handle.mockRestore()
    }, 90_000)

    it('has created its topics and those of the agents with one partition, the broker\'s time stamps on requests and the '
        + 'retention of states', async () => {
        const admin = kafka.kafka.admin()
        await admin.connect()
        try {
            const topics = [
                ...Object.values(SvtSupervisorKafka.TopicName),
                ...Object.values(SvtTestProcessingAgentKafka.TopicName),
                'svt.db-agent.request.reply',
            ]
            const metadata = await admin.fetchTopicMetadata({ topics })
            expect(metadata.topics.map(({ name, partitions }) => [name, partitions.length]).sort())
                .toEqual(topics.map((topic) => [topic, 1]).sort())
            const configs = await admin.describeConfigs({
                includeSynonyms: false,
                resources: topics.map((name) => ({ type: ConfigResourceTypes.TOPIC, name })),
            })
            const setting = (topic: string, name: string) => configs.resources.find((resource) => resource.resourceName === topic)
                ?.configEntries.find((entry) => entry.configName === name)?.configValue
            for (const request of [SvtSupervisorKafka.TopicName.Request, SvtTestProcessingAgentKafka.TopicName.Request]) {
                expect(setting(request, 'message.timestamp.type'), request).toBe('LogAppendTime')
            }
            for (const state of [SvtSupervisorKafka.TopicName.State, SvtTestProcessingAgentKafka.TopicName.State]) {
                expect(setting(state, 'retention.ms'), state).toBe('3600000')
                expect(setting(state, 'segment.ms'), state).toBe('600000')
            }
        }
        finally {
            await admin.disconnect()
        }
    })

    it('does not run a request that was produced while no Supervisor ran', async () => {
        await supervisor.stop()
        const whileDown = await kafka.send(SvtSupervisorKafka.MessageType.GetState)

        supervisor = await SvtSupervisorTestSupervisor.start({ APP_VERSION: `kafka-again-${RUN}` })
        const handle = vi.spyOn(supervisor.dispatcher, 'handle')
        await kafka.waitUntilAnswered()

        expect(await kafka.repliesWithin(whileDown, 'GetState', QUIET_MS)).toEqual([])
        expect(handle.mock.calls.filter(([request]) => request.correlationId === whileDown)).toEqual([])
        expect((await kafka.getState()).supervisor.version).toBe(`kafka-again-${RUN}`)
        handle.mockRestore()
    }, 90_000)

})
