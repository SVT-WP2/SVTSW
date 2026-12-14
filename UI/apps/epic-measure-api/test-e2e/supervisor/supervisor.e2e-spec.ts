import { randomUUID } from 'node:crypto'

import { Consumer, Kafka, KafkaMessage, logLevel, Producer } from 'kafkajs'
import {
    EpicSupervisorReplyStatus,
    EpicSupervisorSetupPhase,
    EpicSupervisorState,
    EpicSupervisorStateReceived,
    EpicSupervisorTestOutcome,
    EpicSupervisorTestResult,
    EpicTestProcessingSetupState,
    SvtUserRole,
} from 'svt-ts-types'
import { SvtKafkaHeader, SvtSupervisorKafka, SvtTestProcessingAgentKafka } from 'svt-ts-types/kafka'

import {
    EPIC_SUPERVISOR_SETTINGS,
    EpicSupervisorSettings,
    EpicSupervisorStateService,
    EpicSupervisorSvc,
} from '../../src/modules/supervisor'
import {
    EPIC_SUPERVISOR_TEST_STARTED_AT,
    epicSupervisorTestReply,
    epicSupervisorTestResult,
    epicSupervisorTestSetup,
    epicSupervisorTestState,
} from '../../src/modules/supervisor/testing'
import { EPIC_TEST_PROCESSING_SETTINGS, EpicTestProcessingStateService, EpicTestProcessingSvc } from '../../src/modules/test-processing'
import { epicTestProcessingTestState } from '../../src/modules/test-processing/testing'
import { E2E_ADMIN, expectError, loadEpicApiE2eConfig, TestSetup } from '../utils'


type FakeSupervisorRequest = {
    type: string
    data: Record<string, any>
    /** The text of the header `svt_userId`, or `undefined` without it. */
    userId: string | undefined
}

/** The reply of the fake Supervisor to a request, or `null` for none (a Supervisor that does not answer). */
type FakeSupervisorAnswer = { status: EpicSupervisorReplyStatus; data?: Record<string, unknown>; message?: string } | null

const Topic = SvtSupervisorKafka.TopicName

/**
 * The Supervisor on the e2e broker, as the contract describes it: it reads the request topic from its end, keeps every
 * request that it sees (`seen`), answers it with the reply envelope and the two reply headers (`kafka_correlationId`,
 * `kafka_nest-is-disposed`) as the spec sets it in `answer`, and sends state events (key `supervisor`) of its run on
 * request. It queues nothing. It also sends a state event of an agent of a test setup (`sendSetupState`), so that the
 * stream has a setup.
 */
class E2eFakeSupervisor {

    readonly seen: FakeSupervisorRequest[] = []
    /** What it replies to a request; `null`: nothing. */
    answer: (request: FakeSupervisorRequest) => FakeSupervisorAnswer
    private readonly kafka: Kafka
    private readonly groupId = `epic-measure-api-e2e.supervisor.${randomUUID()}`
    private consumer!: Consumer
    private producer!: Producer
    /** The start of its run (`supervisor.startedAt`); `restart` begins a new one. */
    private startedAt = EPIC_SUPERVISOR_TEST_STARTED_AT
    private seq = 0
    /** The state of its last event; `null` before the first. */
    private last: EpicSupervisorState | null = null

    constructor(broker: string) {
        this.kafka = new Kafka({ clientId: 'epic-measure-api-e2e.supervisor', brokers: [broker], logLevel: logLevel.NOTHING })
        this.answer = () => null
    }

    async start(): Promise<void> {
        const admin = this.kafka.admin()
        await admin.connect()
        const [{ high }] = await admin.fetchTopicOffsets(Topic.Request)
        await admin.disconnect()
        this.producer = this.kafka.producer()
        await this.producer.connect()
        this.consumer = this.kafka.consumer({ groupId: this.groupId })
        const joined = new Promise<void>((resolve) => this.consumer.on(this.consumer.events.GROUP_JOIN, () => resolve()))
        await this.consumer.connect()
        await this.consumer.subscribe({ topics: [Topic.Request], fromBeginning: false })
        await this.consumer.run({ autoCommit: false, eachMessage: ({ message }) => this.handle(message) })
        this.consumer.seek({ topic: Topic.Request, partition: 0, offset: high })
        await joined
    }

    async stop(): Promise<void> {
        await this.consumer?.disconnect()
        await this.producer?.disconnect()
        const admin = this.kafka.admin()
        await admin.connect()
        await admin.deleteGroups([this.groupId]).catch(() => undefined)
        await admin.disconnect()
    }

    /** A new run of the Supervisor (a restart, or another instance that took over): its `seq` counts from 1 again. */
    restart(startedAt: string): void {
        this.startedAt = startedAt
        this.seq = 0
        this.last = null
    }

    /**
     * The state document as the reply of `GetState` gives it (the contract): the state of the last event with its `seq`
     * (0 before the first event), and `sentAt` now. It makes no event and does not advance `seq`.
     */
    currentState(): EpicSupervisorState {
        const state = this.last ?? epicSupervisorTestState(0, {}, this.startedAt)
        return { ...state, sentAt: new Date().toISOString() }
    }

    /** One state event, with the next `seq` of its run. */
    async sendState(change: Partial<EpicSupervisorState> = {}): Promise<EpicSupervisorState> {
        const state = epicSupervisorTestState(++this.seq, change, this.startedAt)
        this.last = state
        await this.sendRecord(state)
        return state
    }

    /** One state event of another run, as it is (the last event of a stopping instance): its own run stays as it was. */
    sendRecord(state: EpicSupervisorState): Promise<unknown> {
        const value = JSON.stringify(new SvtSupervisorKafka.SupervisorStateEvent({ state }))
        return this.producer.send({ topic: Topic.State, messages: [{ key: SvtSupervisorKafka.STATE_KEY, value }] })
    }

    /** One state event of the agent of a test setup (`svt.test-processing-agent.state`). */
    sendSetupState(testSetupId: number, seq: number): Promise<unknown> {
        const state = epicTestProcessingTestState(testSetupId, seq)
        const value = JSON.stringify(new SvtTestProcessingAgentKafka.TestSetupStateEvent({ state }))
        return this.producer.send({ topic: SvtTestProcessingAgentKafka.TopicName.State, messages: [{ key: String(testSetupId), value }] })
    }

    private async handle(message: KafkaMessage): Promise<void> {
        const header = (name: string) => message.headers?.[name]?.toString()
        const { type, data } = JSON.parse(String(message.value)) as { type: string; data: Record<string, any> }
        const request = { type, data, userId: header(SvtKafkaHeader.UserId) }
        this.seen.push(request)
        const answer = this.answer(request)
        const replyTopic = header(SvtSupervisorKafka.Header.ReplyTopic)
        if (!answer || !replyTopic) {
            return
        }
        await this.producer.send({
            topic: replyTopic,
            messages: [{
                partition: Number(header(SvtSupervisorKafka.Header.ReplyPartition)),
                value: JSON.stringify(epicSupervisorTestReply(type, answer.status, answer.data ?? null, answer.message)),
                headers: {
                    [SvtSupervisorKafka.Header.CorrelationId]: header(SvtSupervisorKafka.Header.CorrelationId),
                    [SvtSupervisorKafka.Header.NestIsDisposed]: Buffer.from([0]),
                },
            }],
        })
    }

}

/** One event of a stream: its type (none for a state of a setup), and its data. */
type E2eStreamEvent = { event?: string; data?: string }

/** The stream of `GET /api/test-processing/events`, read event by event. */
type E2eStream = {
    response: Response
    next(timeoutMs?: number): Promise<E2eStreamEvent>
    close(): void
}

async function waitFor(condition: () => boolean, timeoutMs: number, what: string): Promise<void> {
    const deadline = Date.now() + timeoutMs
    while (!condition()) {
        if (Date.now() > deadline) {
            throw new Error(`Not within ${timeoutMs} ms: ${what}`)
        }
        await new Promise((resolve) => setTimeout(resolve, 50))
    }
}

describe('Supervisor (e2e)', () => {

    const setup = new TestSetup()
    const config = loadEpicApiE2eConfig()
    /** Short waits, so that the suite does not wait 30 s for a 503. */
    const SETTINGS: EpicSupervisorSettings = {
        ...EPIC_SUPERVISOR_SETTINGS,
        readWaitMs: 1_000,
        runWaitMs: 1_500,
        cancelWaitMs: 2_500,
        onlineMs: 3_000,
    }
    const fake = new E2eFakeSupervisor(config.kafkaBroker)
    const ADMIN_ID = String(E2E_ADMIN.id)
    const RUNS: [string, string][] = [['run', 'RunTests'], ['cancel', 'CancelTests']]

    /** The answer of a fake Supervisor that does what it is asked, one item per id. */
    function success(request: FakeSupervisorRequest): FakeSupervisorAnswer {
        const ids = (request.data['testIds'] ?? []) as number[]
        const items = (outcome: EpicSupervisorTestOutcome) => ids.map((id) => epicSupervisorTestResult(id, outcome))
        switch (request.type) {
            case 'GetState':
                return { status: EpicSupervisorReplyStatus.Success, data: { state: fake.currentState() } }
            case 'RunTests':
                return { status: EpicSupervisorReplyStatus.Success, data: { items: items(EpicSupervisorTestOutcome.Queued) } }
            case 'CancelTests':
                return { status: EpicSupervisorReplyStatus.Success, data: { items: items(EpicSupervisorTestOutcome.Cancelled) } }
            default:
                return { status: EpicSupervisorReplyStatus.BadRequest, message: `Unknown request type: ${request.type}` }
        }
    }

    /** Sends state events until the BFF keeps one of them: its consumer of the state events starts in the background. */
    async function makeOnline(change: Partial<EpicSupervisorState> = {}): Promise<EpicSupervisorState> {
        const states = setup.provider(EpicSupervisorStateService)
        const deadline = Date.now() + 20_000
        for (;;) {
            const sent = await fake.sendState(change)
            for (let tick = 0; tick < 10; tick++) {
                const kept = states.stateReceived()
                if (kept.online && kept.state?.seq === sent.seq && kept.state.supervisor.startedAt === sent.supervisor.startedAt) {
                    return sent
                }
                await new Promise((resolve) => setTimeout(resolve, 50))
            }
            if (Date.now() > deadline) {
                throw new Error('The BFF got no state event of the Supervisor within 20 s')
            }
        }
    }

    /**
     * Sends one state event and waits until the BFF keeps it, without sending another: for a test that needs to know
     * which events the BFF got. Its consumer runs already (`makeOnline` of `beforeEach` came first).
     */
    async function sendKept(change: Partial<EpicSupervisorState> = {}): Promise<EpicSupervisorState> {
        const states = setup.provider(EpicSupervisorStateService)
        const sent = await fake.sendState(change)
        await waitFor(() => {
            const kept = states.stateReceived().state
            return kept?.seq === sent.seq && kept.supervisor.startedAt === sent.supervisor.startedAt
        }, 10_000, `the BFF keeps the state event ${sent.seq} of the run ${sent.supervisor.startedAt}`)
        return sent
    }

    function openStream(cookie: string = setup.admin.cookie): Promise<E2eStream> {
        const controller = new AbortController()
        return fetch(`${setup.url}/api/test-processing/events`, { headers: { cookie }, signal: controller.signal }).then((response) => {
            const reader = response.body.getReader()
            const decoder = new TextDecoder()
            let buffer = ''
            const next = async (timeoutMs = 10_000): Promise<E2eStreamEvent> => {
                const deadline = Date.now() + timeoutMs
                for (;;) {
                    const end = buffer.indexOf('\n\n')
                    if (end >= 0) {
                        const block = buffer.slice(0, end)
                        buffer = buffer.slice(end + 2)
                        const lines = block.split('\n').filter((line) => line.length)
                        if (lines.length) {
                            const field = (name: string) => lines.find((line) => line.startsWith(`${name}: `))?.slice(name.length + 2)
                            return { event: field('event'), data: field('data') }
                        }
                        continue
                    }
                    const timer = new Promise<never>((resolve, reject) => {
                        setTimeout(() => reject(new Error('No event in time')), deadline - Date.now())
                    })
                    const { value, done } = await Promise.race([reader.read(), timer])
                    if (done) {
                        throw new Error('The stream ended')
                    }
                    buffer += decoder.decode(value, { stream: true })
                }
            }
            return { response, next, close: () => controller.abort() }
        })
    }

    /** The next event `supervisor` of a stream, skipping pings; fails on a state of a setup. */
    async function nextSupervisor(stream: E2eStream, timeoutMs = 10_000): Promise<EpicSupervisorStateReceived> {
        for (;;) {
            const event = await stream.next(timeoutMs)
            if (event.event === 'supervisor') {
                return JSON.parse(event.data) as EpicSupervisorStateReceived
            }
            expect(event.event).toBe('ping')
        }
    }

    beforeAll(async () => {
        // The stream of the setups pings every second, and keeps a setup online for the whole spec.
        const streamSettings = { ...EPIC_TEST_PROCESSING_SETTINGS, pingMs: 1_000, onlineMs: 60_000 }
        await setup.init((builder) => builder
            .overrideProvider(EpicSupervisorSvc.SETTINGS).useValue(SETTINGS)
            .overrideProvider(EpicTestProcessingSvc.SETTINGS).useValue(streamSettings))
        await fake.start()
    })

    afterAll(async () => {
        await fake.stop()
        await setup.close()
    })

    beforeEach(() => {
        fake.seen.length = 0
        fake.answer = () => null
    })

    describe('without a Supervisor', () => {

        it('answers 401 without a session on every route', async () => {
            const routes = [['GET', 'state'], ['POST', 'tests/run'], ['POST', 'tests/cancel']]
            for (const [method, route] of routes) {
                const path = `/api/supervisor/${route}`
                const response = await setup.as(null).request(method, path, method === 'POST' ? { testIds: [1] } : undefined)

                expect(response, `${method} ${path}`).toEqual({ status: 401, body: { statusCode: 401, message: 'Unauthorized' } })
            }
            expect(fake.seen).toEqual([])
        })

        it('answers run and cancel 503 at once while no state of the Supervisor came, and sends nothing', async () => {
            fake.answer = success
            for (const [route] of RUNS) {
                const started = Date.now()

                const response = await setup.post(`/api/supervisor/tests/${route}`, { testIds: [4] })

                expect(response).toEqual({
                    status: 503,
                    body: {
                        statusCode: 503,
                        error: 'Service Unavailable',
                        message: 'The Supervisor does not run: tests cannot be queued or cancelled now',
                    },
                })
                expect(Date.now() - started).toBeLessThan(SETTINGS.runWaitMs)
            }
            await new Promise((resolve) => setTimeout(resolve, 300))
            expect(fake.seen).toEqual([])
        })

        it('says online: false with no state when GetState gets no reply within the wait', async () => {
            const started = Date.now()

            const response = await setup.get('/api/supervisor/state')

            expect(response).toEqual({ status: 200, body: { online: false, receivedAt: null, state: null } })
            expect(Date.now() - started).toBeLessThan(SETTINGS.readWaitMs + 1_000)
            await waitFor(() => fake.seen.length > 0, 5_000, 'the GetState on the topic')
            expect(fake.seen).toEqual([{ type: 'GetState', data: {}, userId: ADMIN_ID }])
        })

    })

    describe('with a Supervisor', () => {

        let last: EpicSupervisorState

        beforeEach(async () => {
            fake.answer = success
            last = await makeOnline()
            fake.seen.length = 0
        })

        // The Supervisor is online and answers: a body that passed the pipe would be sent (and answered 200), so the
        // 400 and an empty `fake.seen` show that the BFF refused it before it sent anything.
        it.each([
            ['no ids', { testIds: [] }],
            ['101 ids', { testIds: Array.from({ length: 101 }, (_, index) => index + 1) }],
            ['an id as a text', { testIds: ['4'] }],
            ['a text', { testIds: '4' }],
            ['the same id twice', { testIds: [4, 5, 4] }],
            ['the id 0', { testIds: [0] }],
            ['an id above 2147483647', { testIds: [2147483648] }],
            ['a fraction', { testIds: [1.5] }],
            ['no body', undefined],
        ])('answers run and cancel 400 for %s, before anything is sent to the running Supervisor', async (_name, body) => {
            for (const [route] of RUNS) {
                const response = await setup.post(`/api/supervisor/tests/${route}`, body)

                expect(response).toEqual({
                    status: 400,
                    body: {
                        statusCode: 400,
                        error: 'Bad Request',
                        message: ['testIds must be a list of 1 to 100 different test ids, each an integer from 1 to 2147483647'],
                    },
                })
            }
            expect(fake.seen).toEqual([])
        })

        it('answers run and cancel 400 for another key, before anything is sent to the running Supervisor', async () => {
            for (const [route] of RUNS) {
                const response = await setup.post(`/api/supervisor/tests/${route}`, { testIds: [4], force: true })

                expect(response).toEqual({
                    status: 400,
                    body: { statusCode: 400, error: 'Bad Request', message: ['property force should not exist'] },
                })
            }
            expect(fake.seen).toEqual([])
        })


        it('answers GET state with the last state event, without a request to the Supervisor', async () => {
            const response = await setup.get<EpicSupervisorStateReceived>('/api/supervisor/state')

            expect(response).toEqual({ status: 200, body: { online: true, receivedAt: expect.any(String), state: last } })
            expect(Object.keys(response.body)).toEqual(['online', 'receivedAt', 'state'])
            expect(fake.seen).toEqual([])
        })

        it('asks the Supervisor with GetState when the last state is older than the online time, and keeps its reply', async () => {
            await new Promise((resolve) => setTimeout(resolve, SETTINGS.onlineMs + 100))

            const response = await setup.get<EpicSupervisorStateReceived>('/api/supervisor/state')

            // The reply of the Supervisor: the seq of its last event, and a later sentAt (the contract). The BFF keeps it.
            expect(response.body).toEqual({ online: true, receivedAt: expect.any(String), state: { ...last, sentAt: expect.any(String) } })
            expect(Date.parse(response.body.state.sentAt)).toBeGreaterThan(Date.parse(last.sentAt))
            expect(fake.seen).toEqual([{ type: 'GetState', data: {}, userId: ADMIN_ID }])
            expect(setup.provider(EpicSupervisorStateService).isOnline()).toBe(true)
        })

        it('runs tests: sends RunTests with the ids and the user, and passes the items of the Supervisor on as they are', async () => {
            const items: EpicSupervisorTestResult[] = [
                epicSupervisorTestResult(4, EpicSupervisorTestOutcome.Queued, 1),
                epicSupervisorTestResult(5, EpicSupervisorTestOutcome.Refused, 2, 'Test 5 has ended (SUCCESS): a test runs once'),
                epicSupervisorTestResult(999, EpicSupervisorTestOutcome.Refused, null, 'Test 999 is not in the database'),
            ]
            fake.answer = () => ({ status: EpicSupervisorReplyStatus.Success, data: { items } })

            const response = await setup.post('/api/supervisor/tests/run', { testIds: [4, 5, 999] })

            expect(response).toEqual({ status: 200, body: { items } })
            expect(response.body.items.map((item: object) => Object.keys(item)))
                .toEqual(items.map(() => ['testId', 'outcome', 'testSetupId', 'message']))
            expect(fake.seen).toEqual([{ type: 'RunTests', data: { testIds: [4, 5, 999] }, userId: ADMIN_ID }])
        })

        it('cancels tests: sends CancelTests with the ids and the user, and passes the items on as they are', async () => {
            const items: EpicSupervisorTestResult[] = [
                epicSupervisorTestResult(6, EpicSupervisorTestOutcome.Cancelled, 1),
                epicSupervisorTestResult(7, EpicSupervisorTestOutcome.Aborting, 2),
                epicSupervisorTestResult(8, EpicSupervisorTestOutcome.Refused, 1, 'Test 8 is not in the queue: nothing to cancel'),
            ]
            fake.answer = () => ({ status: EpicSupervisorReplyStatus.Success, data: { items } })

            const response = await setup.post('/api/supervisor/tests/cancel', { testIds: [6, 7, 8] })

            expect(response).toEqual({ status: 200, body: { items } })
            expect(fake.seen).toEqual([{ type: 'CancelTests', data: { testIds: [6, 7, 8] }, userId: ADMIN_ID }])
        })

        it('sends the logged-in user in svt_userId: a user with the role User', async () => {
            await setup.clearDatabase()
            const user = await setup.loginAs(SvtUserRole.User)

            for (const [route] of RUNS) {
                const response = await setup.as(user).post(`/api/supervisor/tests/${route}`, { testIds: [4] })

                expect(response.status).toBe(200)
            }
            expect(fake.seen.map((request) => [request.type, request.userId])).toEqual([
                ['RunTests', String(user.user.id)],
                ['CancelTests', String(user.user.id)],
            ])
        })

        it.each([
            [EpicSupervisorReplyStatus.BadRequest, 400, 'Bad Request'],
            [EpicSupervisorReplyStatus.Unauthorized, 403, 'Forbidden'],
            [EpicSupervisorReplyStatus.Forbidden, 403, 'Forbidden'],
            [EpicSupervisorReplyStatus.NotFound, 404, 'Not Found'],
            [EpicSupervisorReplyStatus.Conflict, 409, 'Conflict'],
            [EpicSupervisorReplyStatus.Locked, 423, 'Locked'],
            [EpicSupervisorReplyStatus.UnexpectedError, 500, 'Internal Server Error'],
            [EpicSupervisorReplyStatus.Unavailable, 503, 'Service Unavailable'],
        ])('passes the refusal %s of the whole request on as %i with its text', async (status, code, error) => {
            for (const [route, type] of RUNS) {
                const message = `The fake Supervisor answers ${status} to ${type}: do something else`
                fake.answer = () => ({ status, message })

                const response = await setup.post(`/api/supervisor/tests/${route}`, { testIds: [4] })

                expect(response).toEqual({ status: code, body: { statusCode: code, error, message } })
            }
        })

        it('answers run and cancel 503 when the Supervisor does not reply within the wait', async () => {
            fake.answer = () => null
            for (const [route, type] of RUNS) {
                const started = Date.now()

                const response = await setup.post(`/api/supervisor/tests/${route}`, { testIds: [4] })

                expectError(response, 503, 'The Supervisor does not answer')
                expect(Date.now() - started).toBeGreaterThanOrEqual(type === 'RunTests' ? SETTINGS.runWaitMs : SETTINGS.cancelWaitMs)
                await makeOnline()
            }
            expect(fake.seen.map((request) => request.type)).toEqual(['RunTests', 'CancelTests'])
        })

        it('makes a Success whose items the BFF cannot read a 500', async () => {
            fake.answer = () => ({ status: EpicSupervisorReplyStatus.Success, data: { items: 'queued' } })

            const response = await setup.post('/api/supervisor/tests/run', { testIds: [4] })

            expectError(response, 500, 'The Supervisor sent a reply that the BFF cannot read')
        })

        it('streams the Supervisor as the event supervisor: after the setups, then each state, then offline', async () => {
            const setups = setup.provider(EpicTestProcessingStateService)
            await fake.sendSetupState(1, 1)
            await waitFor(() => setups.setupState(1).state !== null, 10_000, 'the state of setup 1 in the BFF')
            // A kept state of the Supervisor that is fresh when the stream opens, however long the wait above took.
            const kept = await sendKept()
            const stream = await openStream()

            // The first events: the setup (an event without a type, as before), then the kept state of the Supervisor.
            const first = await stream.next()
            expect(first.event).toBeUndefined()
            expect((JSON.parse(first.data) as EpicTestProcessingSetupState).testSetupId).toBe(1)
            expect(await nextSupervisor(stream)).toEqual({ online: true, receivedAt: expect.any(String), state: kept })

            const running = await fake.sendState({
                queue: { readAt: EPIC_SUPERVISOR_TEST_STARTED_AT, waiting: 2 },
                setups: [epicSupervisorTestSetup(1, { phase: EpicSupervisorSetupPhase.Running, testId: 4, waiting: 2, next: [5, 6] })],
            })
            expect(await nextSupervisor(stream)).toEqual({ online: true, receivedAt: expect.any(String), state: running })

            // No state for the online time: one event with online: false and the last state.
            const offline = await nextSupervisor(stream, SETTINGS.onlineMs + 2_000)
            expect(offline).toEqual({ online: false, receivedAt: expect.any(String), state: running })
            stream.close()
        })

        it('keeps the newest state by the contract: a later run wins, the last event of the earlier run is dropped', async () => {
            const states = setup.provider(EpicSupervisorStateService)
            const received: EpicSupervisorStateReceived[] = []
            const subscription = states.received$.subscribe((item) => received.push(item))
            const earlier = last

            fake.restart('2026-12-13T09:00:00.000Z')
            const taken = await sendKept()
            // The last event of the stopping instance: its run started earlier, its seq is higher.
            await fake.sendRecord(epicSupervisorTestState(earlier.seq + 50, {}, earlier.supervisor.startedAt))
            // One partition: once the BFF keeps the next event, it has read the one before it.
            const next = await sendKept()
            subscription.unsubscribe()

            expect([taken.seq, next.seq]).toEqual([1, 2])
            expect(received.map((item) => [item.state.supervisor.startedAt, item.state.seq])).toEqual([
                ['2026-12-13T09:00:00.000Z', 1],
                ['2026-12-13T09:00:00.000Z', 2],
            ])
            expect((await setup.get<EpicSupervisorStateReceived>('/api/supervisor/state')).body.state).toEqual(next)
        })

    })

})
