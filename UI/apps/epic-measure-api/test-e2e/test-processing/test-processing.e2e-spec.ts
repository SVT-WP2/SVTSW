import { randomUUID } from 'node:crypto'

import { Consumer, Kafka, KafkaMessage, logLevel, Producer } from 'kafkajs'
import {
    EpicSvtDutEntityName,
    EpicTestProcessingPhase,
    EpicTestProcessingReplyStatus,
    EpicTestProcessingSetupState,
    EpicTestProcessingState,
    SvtUserRole,
} from 'svt-ts-types'
import { SvtKafkaHeader, SvtTestProcessingAgentKafka } from 'svt-ts-types/kafka'

import {
    EPIC_TEST_PROCESSING_SETTINGS,
    EpicTestProcessingSettings,
    EpicTestProcessingStateService,
    EpicTestProcessingSvc,
} from '../../src/modules/test-processing'
import {
    epicTestProcessingTestCurrent,
    epicTestProcessingTestReply,
    epicTestProcessingTestState,
} from '../../src/modules/test-processing/testing'
import {
    createWafer,
    createWaferType,
    E2E_ADMIN,
    expectError,
    expectStatus,
    loadEpicApiE2eConfig,
    SVT_TEST_SETUP_CREATE,
    SVT_TEST_TYPE_CREATE,
    TestSetup,
} from '../utils'


type FakeAgentRequest = {
    type: string
    data: Record<string, any>
    /** The text of the header `svt_userId`, or `undefined` without it. */
    userId: string | undefined
}

/** The reply of the fake agent to a request, or `null` for none (an agent that does not answer). */
type FakeAgentAnswer = { status: EpicTestProcessingReplyStatus; data?: Record<string, unknown>; message?: string } | null

const Topic = SvtTestProcessingAgentKafka.TopicName

/**
 * The agent of one test setup on the e2e broker, as the contract describes it: it reads the request topic from its end,
 * keeps every request that it sees (`seen`, every setup), answers only those of its setup (`data.testSetupId`) with the
 * reply envelope and the two reply headers (`kafka_correlationId`, `kafka_nest-is-disposed`), and sends state events
 * (key: the setup id as a text) on request. It runs no test: what it answers is what the spec sets in `answer`.
 */
class E2eFakeTestProcessingAgent {

    readonly seen: FakeAgentRequest[] = []
    /** What it replies to a request of its setup; `null`: nothing. */
    answer: (request: FakeAgentRequest) => FakeAgentAnswer
    private readonly kafka: Kafka
    private readonly groupId = `epic-measure-api-e2e.test-processing-agent.${randomUUID()}`
    private consumer!: Consumer
    private producer!: Producer
    private seq = 0
    /** The state of its last event; `null` before the first. */
    private last: EpicTestProcessingState | null = null

    constructor(broker: string, readonly testSetupId: number) {
        this.kafka = new Kafka({ clientId: 'epic-measure-api-e2e.test-processing-agent', brokers: [broker], logLevel: logLevel.NOTHING })
        this.answer = () => null
    }

    /** The requests for its own setup. */
    get requests(): FakeAgentRequest[] {
        return this.seen.filter((request) => request.data?.['testSetupId'] === this.testSetupId)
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

    /**
     * The state document as the reply of `GetState` gives it (the contract): the state of the last event with its `seq`
     * (0 before the first event), and `sentAt` now. It makes no event and does not advance `seq`.
     */
    currentState(): EpicTestProcessingState {
        return { ...(this.last ?? epicTestProcessingTestState(this.testSetupId, 0)), sentAt: new Date().toISOString() }
    }

    /** One state event of the setup, with the next `seq` of its run. */
    async sendState(change: Partial<EpicTestProcessingState> = {}): Promise<EpicTestProcessingState> {
        const state = epicTestProcessingTestState(this.testSetupId, ++this.seq, change)
        this.last = state
        const value = JSON.stringify(new SvtTestProcessingAgentKafka.TestSetupStateEvent({ state }))
        await this.producer.send({ topic: Topic.State, messages: [{ key: String(this.testSetupId), value }] })
        return state
    }

    private async handle(message: KafkaMessage): Promise<void> {
        const header = (name: string) => message.headers?.[name]?.toString()
        const { type, data } = JSON.parse(String(message.value)) as { type: string; data: Record<string, any> }
        const request = { type, data, userId: header(SvtKafkaHeader.UserId) }
        this.seen.push(request)
        const answer = data?.['testSetupId'] === this.testSetupId ? this.answer(request) : null
        const replyTopic = header(SvtTestProcessingAgentKafka.Header.ReplyTopic)
        if (!answer || !replyTopic) {
            return
        }
        await this.producer.send({
            topic: replyTopic,
            messages: [{
                partition: Number(header(SvtTestProcessingAgentKafka.Header.ReplyPartition)),
                value: JSON.stringify(epicTestProcessingTestReply(type, answer.status, answer.data ?? null, answer.message)),
                headers: {
                    [SvtTestProcessingAgentKafka.Header.CorrelationId]: header(SvtTestProcessingAgentKafka.Header.CorrelationId),
                    [SvtTestProcessingAgentKafka.Header.NestIsDisposed]: Buffer.from([0]),
                },
            }],
        })
    }

}

/** One event of a stream: its type (none for a state), and its data. */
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

describe('Test processing (e2e)', () => {

    const setup = new TestSetup()
    const config = loadEpicApiE2eConfig()
    /** Short waits, so that the suite does not wait 30 s for a 503. */
    const SETTINGS: EpicTestProcessingSettings = {
        ...EPIC_TEST_PROCESSING_SETTINGS,
        readWaitMs: 1_000,
        startWaitMs: 1_500,
        abortWaitMs: 1_000,
        dbReadWaitMs: 5_000,
        onlineMs: 3_000,
        pingMs: 1_000,
    }
    /**
     * The seed (`beforeAll`): test setups 1 and 2 with their configurations 1 and 2, the test type 1 with its
     * configuration 1, ASIC 1, and the tests 1 (on setup 1) and 2 (on setup 2). The fake agent serves setup 1; setup 2 has
     * an agent (`second`) only in the spec of the stream, and it answers nothing.
     */
    const SETUP = 1
    const LONELY_SETUP = 2
    const TEST = 1
    const LONELY_TEST = 2
    const agent = new E2eFakeTestProcessingAgent(config.kafkaBroker, SETUP)
    const second = new E2eFakeTestProcessingAgent(config.kafkaBroker, LONELY_SETUP)
    const ACCEPTED_AT = '2026-12-12T14:00:00.000Z'
    const ADMIN_ID = String(E2E_ADMIN.id)
    /** A state event as the stream gives it while the setup is online. */
    const ONLINE = { online: true, receivedAt: expect.any(String) as string }

    /** The answer of a fake agent that does what it is asked. */
    function success(request: FakeAgentRequest): FakeAgentAnswer {
        switch (request.type) {
            case 'GetState':
                return { status: EpicTestProcessingReplyStatus.Success, data: { state: agent.currentState() } }
            case 'StartTest':
                return { status: EpicTestProcessingReplyStatus.Success, data: { testId: request.data['testId'], acceptedAt: ACCEPTED_AT } }
            case 'AbortTest':
                return { status: EpicTestProcessingReplyStatus.Success, data: { testId: request.data['testId'], phase: 'aborting' } }
            default:
                return { status: EpicTestProcessingReplyStatus.BadRequest, message: `Unknown request type: ${request.type}` }
        }
    }

    /** Sends state events until the BFF has one: its consumer of the state events starts in the background. */
    async function makeOnline(fake = agent, change: Partial<EpicTestProcessingState> = {}): Promise<EpicTestProcessingState> {
        const states = setup.provider(EpicTestProcessingStateService)
        const deadline = Date.now() + 20_000
        for (;;) {
            const sent = await fake.sendState(change)
            for (let tick = 0; tick < 10; tick++) {
                const current = states.setupState(fake.testSetupId)
                if (current.online && current.state?.seq === sent.seq) {
                    return sent
                }
                await new Promise((resolve) => setTimeout(resolve, 50))
            }
            if (Date.now() > deadline) {
                throw new Error('The BFF got no state event within 20 s')
            }
        }
    }

    function openStream(cookie: string | undefined = setup.admin.cookie): Promise<E2eStream> {
        const controller = new AbortController()
        const headers: Record<string, string> = cookie ? { cookie } : {}
        return fetch(`${setup.url}/api/test-processing/events`, { headers, signal: controller.signal }).then((response) => {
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

    /** The next state event of a stream, skipping pings. */
    async function nextState(stream: E2eStream, timeoutMs = 10_000): Promise<EpicTestProcessingSetupState> {
        for (;;) {
            const event = await stream.next(timeoutMs)
            if (event.event === undefined) {
                return JSON.parse(event.data) as EpicTestProcessingSetupState
            }
        }
    }

    function streamsOpen(): boolean {
        const states = setup.provider(EpicTestProcessingStateService) as unknown as { receivedSubject: { observed: boolean } }
        return states.receivedSubject.observed
    }

    beforeAll(async () => {
        await setup.init((builder) => builder.overrideProvider(EpicTestProcessingSvc.SETTINGS).useValue(SETTINGS))
        await createWaferType(setup)
        await createWafer(setup)
        expectStatus(await setup.post('/api/svt-test-types', SVT_TEST_TYPE_CREATE), 201)
        expectStatus(await setup.post('/api/svt-test-setups', SVT_TEST_SETUP_CREATE), 201)
        expectStatus(await setup.post('/api/svt-test-setups', {
            ...SVT_TEST_SETUP_CREATE,
            name: 'ts_lonely',
            defaultConfig: { ...SVT_TEST_SETUP_CREATE.defaultConfig, name: 'ts_lonely_config_v0' },
        }), 201)
        for (const testSetupConfigId of [1, 2]) {
            expectStatus(await setup.post('/api/svt-tests', {
                dutEntityName: EpicSvtDutEntityName.Asic,
                dutId: 1,
                testTypeConfigId: 1,
                testSetupConfigId,
            }), 201)
        }
        await agent.start()
        await second.start()
    })

    afterAll(async () => {
        await agent.stop()
        await second.stop()
        await setup.close()
    })

    beforeEach(() => {
        agent.seen.length = 0
        agent.answer = success
        second.answer = () => null
    })

    describe('without an agent', () => {

        const ROUTES: [string, string][] = [
            ['GET', '/api/test-processing/setups'],
            ['GET', `/api/test-processing/setups/${SETUP}/state`],
            ['GET', '/api/test-processing/events'],
            ['POST', `/api/test-processing/tests/${TEST}/start`],
            ['POST', `/api/test-processing/tests/${TEST}/abort`],
        ]

        it('answers 401 without a session on every route, the stream too', async () => {
            for (const [method, path] of ROUTES) {
                const response = await setup.as(null).request(method, path)

                expect(response, `${method} ${path}`).toEqual({ status: 401, body: { statusCode: 401, message: 'Unauthorized' } })
            }
            expect(agent.seen).toEqual([])
        })

        it.each(['0', '-1', '1.5', '12abc', 'abc', '2147483648'])('answers 400 for the id %j, and asks nobody', async (id) => {
            expectError(
                await setup.get(`/api/test-processing/setups/${id}/state`),
                400,
                'testSetupId must be the id of a test setup: an integer from 1 to 2147483647',
            )
            for (const action of ['start', 'abort']) {
                expectError(
                    await setup.post(`/api/test-processing/tests/${id}/${action}`),
                    400,
                    'testId must be the id of a test: an integer from 1 to 2147483647',
                )
            }
            expect(agent.seen).toEqual([])
        })

        it('lists no setup before the first state event', async () => {
            expect(await setup.get('/api/test-processing/setups')).toEqual({ status: 200, body: [] })
        })

        it('says online: false with no state when GetState gets no reply within the wait', async () => {
            const started = Date.now()

            const response = await setup.get(`/api/test-processing/setups/${LONELY_SETUP}/state`)

            expect(response).toEqual({ status: 200, body: { testSetupId: LONELY_SETUP, online: false, receivedAt: null, state: null } })
            expect(Date.now() - started).toBeLessThan(SETTINGS.readWaitMs + 1_000)
            await waitFor(() => agent.seen.length > 0, 5_000, 'the GetState on the topic')
            expect(agent.seen).toEqual([{ type: 'GetState', data: { testSetupId: LONELY_SETUP }, userId: String(E2E_ADMIN.id) }])
        })

        it('answers 404 to start and abort a test that the DB does not have', async () => {
            for (const action of ['start', 'abort']) {
                expectError(await setup.post(`/api/test-processing/tests/99/${action}`), 404, 'Test 99 not found')
            }
            await new Promise((resolve) => setTimeout(resolve, 300))
            expect(agent.seen).toEqual([])
        })

        it('answers start and abort of a test of a setup without an agent 503 at once, and sends nothing', async () => {
            for (const action of ['start', 'abort']) {
                const started = Date.now()

                const response = await setup.post(`/api/test-processing/tests/${LONELY_TEST}/${action}`)

                expect(response).toEqual({
                    status: 503,
                    body: { statusCode: 503, error: 'Service Unavailable', message: `No agent serves test setup ${LONELY_SETUP}` },
                })
                expect(Date.now() - started).toBeLessThan(SETTINGS.dbReadWaitMs)
            }
            await new Promise((resolve) => setTimeout(resolve, 300))
            expect(agent.seen).toEqual([])
        })

        it('streams with the headers of NestJS, a ping and no state while no setup is known, and ends with the request', async () => {
            const stream = await openStream()

            expect(stream.response.status).toBe(200)
            expect(stream.response.headers.get('content-type')).toBe('text/event-stream')
            expect(stream.response.headers.get('cache-control')).toContain('no-cache')
            expect(stream.response.headers.get('x-accel-buffering')).toBe('no')
            const first = await stream.next(SETTINGS.pingMs + 2_000)
            expect(first.event).toBe('ping')
            expect(JSON.parse(first.data)).toEqual({ at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/) })
            expect(streamsOpen()).toBe(true)

            stream.close()

            await waitFor(() => !streamsOpen(), 5_000, 'the end of the subscription')
            expect(agent.seen).toEqual([])
        })

    })

    describe('with an agent', () => {

        let last: EpicTestProcessingState

        beforeEach(async () => {
            last = await makeOnline()
            agent.seen.length = 0
        })

        it('lists the setup of the agent with its last state', async () => {
            const response = await setup.get<EpicTestProcessingSetupState[]>('/api/test-processing/setups')

            expect(response.status).toBe(200)
            expect(response.body).toEqual([{ testSetupId: SETUP, online: true, receivedAt: expect.any(String), state: last }])
            expect(agent.seen).toEqual([])
        })

        it('answers GET state with the last state event, without a request to the agent', async () => {
            const response = await setup.get<EpicTestProcessingSetupState>(`/api/test-processing/setups/${SETUP}/state`)

            expect(response.status).toBe(200)
            expect(response.body).toEqual({ testSetupId: SETUP, online: true, receivedAt: expect.any(String), state: last })
            expect(agent.seen).toEqual([])
        })

        it('asks the agent with GetState when the last state is older than the online time, and keeps its reply', async () => {
            await new Promise((resolve) => setTimeout(resolve, SETTINGS.onlineMs + 100))

            const response = await setup.get<EpicTestProcessingSetupState>(`/api/test-processing/setups/${SETUP}/state`)

            // The reply of the agent: the seq of its last event, and a later sentAt (the contract). The BFF keeps it.
            expect(response.body).toEqual({
                testSetupId: SETUP,
                online: true,
                receivedAt: expect.any(String),
                state: { ...last, sentAt: expect.any(String) },
            })
            expect(Date.parse(response.body.state.sentAt)).toBeGreaterThan(Date.parse(last.sentAt))
            expect(agent.requests).toEqual([{ type: 'GetState', data: { testSetupId: SETUP }, userId: String(E2E_ADMIN.id) }])
            expect(setup.provider(EpicTestProcessingStateService).isOnline(SETUP)).toBe(true)
        })

        it('starts a test: finds its setup through the DB agent, sends StartTest with the user, and answers', async () => {
            const response = await setup.post(`/api/test-processing/tests/${TEST}/start`)

            expect(response).toEqual({ status: 200, body: { testId: TEST, testSetupId: SETUP, acceptedAt: ACCEPTED_AT } })
            expect(Object.keys(response.body)).toEqual(['testId', 'testSetupId', 'acceptedAt'])
            expect(agent.requests).toEqual([{ type: 'StartTest', data: { testSetupId: SETUP, testId: TEST }, userId: ADMIN_ID }])
        })

        it('sends the logged-in user in svt_userId: a user with the role User', async () => {
            const user = await setup.loginAs(SvtUserRole.User)

            const response = await setup.as(user).request('POST', `/api/test-processing/tests/${TEST}/start`)

            expect(response.status).toBe(200)
            expect(agent.requests.map((request) => request.userId)).toEqual([String(user.user.id)])
        })

        it.each([
            [EpicTestProcessingReplyStatus.BadRequest, 400, 'Bad Request'],
            [EpicTestProcessingReplyStatus.Unauthorized, 403, 'Forbidden'],
            [EpicTestProcessingReplyStatus.Forbidden, 403, 'Forbidden'],
            [EpicTestProcessingReplyStatus.NotFound, 404, 'Not Found'],
            [EpicTestProcessingReplyStatus.Conflict, 409, 'Conflict'],
            [EpicTestProcessingReplyStatus.Locked, 423, 'Locked'],
            [EpicTestProcessingReplyStatus.UnexpectedError, 500, 'Internal Server Error'],
            [EpicTestProcessingReplyStatus.Unavailable, 503, 'Service Unavailable'],
        ])('passes the refusal %s of the agent to start on as %i with its text', async (status, code, error) => {
            const message = `The fake agent answers ${status}: do something else`
            agent.answer = () => ({ status, message })

            const response = await setup.post(`/api/test-processing/tests/${TEST}/start`)

            expect(response).toEqual({ status: code, body: { statusCode: code, error, message } })
        })

        it('answers start 503 when the agent does not reply within the wait', async () => {
            agent.answer = () => null

            const response = await setup.post(`/api/test-processing/tests/${TEST}/start`)

            expectError(response, 503, `The agent of test setup ${SETUP} does not answer`)
            expect(agent.requests.map((request) => request.type)).toEqual(['StartTest'])
        })

        it('aborts the test that the state of a setup shows in current, and answers', async () => {
            await makeOnline(agent, { current: epicTestProcessingTestCurrent(TEST) })
            agent.seen.length = 0

            const response = await setup.post(`/api/test-processing/tests/${TEST}/abort`)

            expect(response).toEqual({ status: 200, body: { testId: TEST, testSetupId: SETUP, phase: EpicTestProcessingPhase.Aborting } })
            expect(agent.requests).toEqual([{ type: 'AbortTest', data: { testSetupId: SETUP, testId: TEST }, userId: ADMIN_ID }])
        })

        it('aborts through the setup of the test in the DB when no state runs it, and passes the refusal of the agent on', async () => {
            const message = `Test ${TEST} does not run on test setup ${SETUP}: it has ended, or it was never started here. `
                + 'See the state of the setup'
            agent.answer = (request) => (request.type === 'AbortTest' ? { status: EpicTestProcessingReplyStatus.Conflict, message } : null)

            const response = await setup.post(`/api/test-processing/tests/${TEST}/abort`)

            expect(response).toEqual({ status: 409, body: { statusCode: 409, error: 'Conflict', message } })
            expect(agent.requests.map((request) => request.data)).toEqual([{ testSetupId: SETUP, testId: TEST }])
        })

        it('answers abort 503 when the agent does not reply within the wait', async () => {
            agent.answer = () => null

            const response = await setup.post(`/api/test-processing/tests/${TEST}/abort`)

            expectError(response, 503, `The agent of test setup ${SETUP} does not answer`)
        })

        it('streams the state of every setup, every state event, a ping, and online: false per setup when its states stop', async () => {
            const states = setup.provider(EpicTestProcessingStateService)
            const stream = await openStream()

            expect(await nextState(stream)).toEqual({ ...ONLINE, testSetupId: SETUP, state: last })
            const other = await second.sendState()
            expect(await nextState(stream)).toEqual({ ...ONLINE, testSetupId: LONELY_SETUP, state: other })
            // Half of the online time later, a state of setup 1: it must not reset the timer of setup 2.
            await new Promise((resolve) => setTimeout(resolve, SETTINGS.onlineMs / 2))
            const running = await agent.sendState({ current: epicTestProcessingTestCurrent(TEST) })
            expect(await nextState(stream)).toEqual({ ...ONLINE, testSetupId: SETUP, state: running })

            // Setup 2 goes offline about 1.5 s before setup 1 (its state came 1.5 s earlier); setup 1 is online meanwhile.
            const events: E2eStreamEvent[] = []
            const nextOffline = async (): Promise<EpicTestProcessingSetupState> => {
                for (;;) {
                    const event = await stream.next(SETTINGS.onlineMs + 2_000)
                    events.push(event)
                    if (event.event === undefined) {
                        return JSON.parse(event.data) as EpicTestProcessingSetupState
                    }
                }
            }
            expect(await nextOffline()).toEqual({ testSetupId: LONELY_SETUP, online: false, receivedAt: expect.any(String), state: other })
            expect(states.isOnline(SETUP)).toBe(true)
            expect(await nextOffline()).toEqual({ testSetupId: SETUP, online: false, receivedAt: expect.any(String), state: running })
            stream.close()

            const ping = events.find((event) => event.event === 'ping')
            expect(ping).toBeDefined()
            expect(JSON.parse(ping.data)).toEqual({ at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/) })
            await waitFor(() => !streamsOpen(), 5_000, 'the end of the subscription')
        })

    })

})
