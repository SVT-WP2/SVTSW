import { randomUUID } from 'node:crypto'

import { Consumer, Kafka, KafkaMessage, logLevel, Producer } from 'kafkajs'
import {
    EPIC_WP_AGENT_FUNCTION_ROUTES,
    EpicWpAgentFunction,
    EpicWpAgentMachineState,
    EpicWpAgentReplyStatus,
    EpicWpAgentState,
} from 'svt-ts-types'
import { SvtKafkaHeader, SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import { EPIC_WP_AGENT_SETTINGS, EpicWpAgentSettings, EpicWpAgentStateService, EpicWpAgentSvc } from '../../src/modules/wp-agent'
import {
    EPIC_WP_AGENT_TEST_SETUP,
    epicWpAgentTestReply,
    epicWpAgentTestSession,
    epicWpAgentTestState,
} from '../../src/modules/wp-agent/testing'
import { E2E_ADMIN, expectError, loadEpicApiE2eConfig, TestSetup } from '../utils'


type FakeAgentRequest = {
    type: string
    data: Record<string, any>
    /** The text of the header `svt_userId`, or `undefined` without it. */
    userId: string | undefined
}

/** The reply of the fake agent to a request, or `null` for none (an agent that does not answer). */
type FakeAgentAnswer = { status: EpicWpAgentReplyStatus; data?: Record<string, unknown>; message?: string } | null

const Topic = SvtWpAgentNextKafka.TopicName

/**
 * A WP agent of one machine on the e2e broker, as the contract describes it: it reads the request topic from its end,
 * keeps every request that it sees (`seen`, every machine), answers only those of its machine with the reply envelope
 * and the two reply headers (`kafka_correlationId`, `kafka_nest-is-disposed`), and sends state events on request.
 */
class E2eFakeWpAgent {

    readonly seen: FakeAgentRequest[] = []
    /** What it replies to a request of its machine; `null`: nothing. */
    answer: (request: FakeAgentRequest) => FakeAgentAnswer
    private readonly kafka: Kafka
    private readonly groupId = `epic-measure-api-e2e.wp-agent.${randomUUID()}`
    private consumer!: Consumer
    private producer!: Producer
    private seq = 0

    constructor(broker: string, readonly wpMachineName: string) {
        this.kafka = new Kafka({ clientId: 'epic-measure-api-e2e.wp-agent', brokers: [broker], logLevel: logLevel.NOTHING })
        this.answer = () => null
    }

    /** The requests for its own machine. */
    get requests(): FakeAgentRequest[] {
        return this.seen.filter((request) => this.isMine(request))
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

    /** The state document of the machine now, with the next `seq` of its run. */
    nextState(): EpicWpAgentState {
        return epicWpAgentTestState(this.wpMachineName, ++this.seq)
    }

    /** One state event of the machine. */
    async sendState(): Promise<EpicWpAgentState> {
        const state = this.nextState()
        const value = JSON.stringify(new SvtWpAgentNextKafka.WpMachineStateEvent({ state }))
        await this.producer.send({ topic: Topic.State, messages: [{ key: this.wpMachineName, value }] })
        return state
    }

    /** The agent compares the machine name trimmed and without case. */
    private isMine(request: FakeAgentRequest): boolean {
        return String(request.data?.['wpMachineName']).trim().toLowerCase() === this.wpMachineName.toLowerCase()
    }

    private async handle(message: KafkaMessage): Promise<void> {
        const header = (name: string) => message.headers?.[name]?.toString()
        const { type, data } = JSON.parse(String(message.value)) as { type: string; data: Record<string, any> }
        const request = { type, data, userId: header(SvtKafkaHeader.UserId) }
        this.seen.push(request)
        const answer = this.isMine(request) ? this.answer(request) : null
        const replyTopic = header(SvtWpAgentNextKafka.Header.ReplyTopic)
        if (!answer || !replyTopic) {
            return
        }
        await this.producer.send({
            topic: replyTopic,
            messages: [{
                partition: Number(header(SvtWpAgentNextKafka.Header.ReplyPartition)),
                value: JSON.stringify(epicWpAgentTestReply(type, answer.status, answer.data ?? null, answer.message)),
                headers: {
                    [SvtWpAgentNextKafka.Header.CorrelationId]: header(SvtWpAgentNextKafka.Header.CorrelationId),
                    [SvtWpAgentNextKafka.Header.NestIsDisposed]: Buffer.from([0]),
                },
            }],
        })
    }

}

/** One event of a stream: its type (none for a state), and its data. */
type E2eStreamEvent = { event?: string; data?: string }

/** A stream of `GET .../events`, read event by event. */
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

describe('WP agent (e2e)', () => {

    const setup = new TestSetup()
    const config = loadEpicApiE2eConfig()
    /** Short waits, so that the suite does not wait 20 s for a 202. */
    const SETTINGS: EpicWpAgentSettings = {
        ...EPIC_WP_AGENT_SETTINGS,
        readWaitMs: 1_000,
        commandWaitMs: 1_500,
        changeWaitMs: 1_000,
        onlineMs: 3_000,
        pingMs: 1_000,
    }
    /** The machine of the fake agent; `LONELY` has no agent. */
    const MACHINE = 'E2E WP'
    const LONELY = 'Lonely WP'
    const agent = new E2eFakeWpAgent(config.kafkaBroker, MACHINE)
    const session = epicWpAgentTestSession(E2E_ADMIN.id)

    const routeOf = (wpMachineName: string, path: string) => `/api/wp-agent/machines/${encodeURIComponent(wpMachineName)}/${path}`

    /** The answer of a fake agent that does what it is asked. */
    function success(request: FakeAgentRequest): FakeAgentAnswer {
        if ((SvtWpAgentNextKafka.FUNCTION_TYPES as readonly string[]).includes(request.type)) {
            const result = { message: `${request.type} done` }
            return { status: EpicWpAgentReplyStatus.Success, data: { requestId: request.data['requestId'], result, warnings: [] } }
        }
        const data = (): Record<string, unknown> => {
            switch (request.type) {
                case 'GetState':
                    return { state: agent.nextState() }
                case 'GetCommands':
                    return { toolVersion: '0.1.0', commands: [] }
                case 'ExecuteCommand':
                    return { requestId: request.data['requestId'], command: request.data['command'], result: { done: true }, warnings: [] }
                case 'SetLoadedWafer':
                    return { setup: EPIC_WP_AGENT_TEST_SETUP, alignment: null }
                case 'SetInstalledProbeCard':
                    return { setup: EPIC_WP_AGENT_TEST_SETUP }
                default:
                    return { session }
            }
        }
        return { status: EpicWpAgentReplyStatus.Success, data: data() }
    }

    /**
     * A fake agent that answers `AlignLoadedWafer` by the project id: 1 as a success, 3 with a refusal (409, a text of the
     * agent, here a made-up copy), any other with a 404. It does not apply the agent's rule of a project that fits: that
     * is the agent's and its mock's (`WPAgentNext`). The spec checks that the BFF sends each id and passes on the
     * success and the refusal with its status and text.
     */
    const REFUSED_PROJECT = 'The project MOCK_OtherWaferType_NotchW_ArrowW is for another wafer type than the loaded wafer: '
        + 'pick a project of its wafer type'

    function answeringByProjectId(request: FakeAgentRequest): FakeAgentAnswer {
        if (request.type === EpicWpAgentFunction.AlignLoadedWafer) {
            switch (request.data['wpProjectId']) {
                case 1:
                    break
                case 3:
                    return { status: EpicWpAgentReplyStatus.Conflict, message: REFUSED_PROJECT }
                default:
                    return { status: EpicWpAgentReplyStatus.NotFound, message: `The DB has no WP project ${request.data['wpProjectId']}` }
            }
        }
        return success(request)
    }

    const functionRoute = (fn: EpicWpAgentFunction) => `functions/${EPIC_WP_AGENT_FUNCTION_ROUTES[fn]}`

    /** Sends state events until the BFF has one: its consumer of the state events starts in the background. */
    async function makeOnline(): Promise<EpicWpAgentState> {
        const states = setup.provider(EpicWpAgentStateService)
        const deadline = Date.now() + 20_000
        for (;;) {
            const sent = await agent.sendState()
            for (let tick = 0; tick < 10; tick++) {
                const current = states.machineState(MACHINE)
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

    function openStream(path: string, cookie: string | undefined = setup.admin.cookie): Promise<E2eStream> {
        const controller = new AbortController()
        return fetch(`${setup.url}${path}`, { headers: cookie ? { cookie } : {}, signal: controller.signal }).then((response) => {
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
    async function nextState(stream: E2eStream, timeoutMs = 10_000): Promise<EpicWpAgentMachineState> {
        for (;;) {
            const event = await stream.next(timeoutMs)
            if (event.event === undefined) {
                return JSON.parse(event.data) as EpicWpAgentMachineState
            }
        }
    }

    function streamsOpen(): boolean {
        return (setup.provider(EpicWpAgentStateService) as unknown as { receivedSubject: { observed: boolean } }).receivedSubject.observed
    }

    beforeAll(async () => {
        await setup.init((builder) => builder.overrideProvider(EpicWpAgentSvc.SETTINGS).useValue(SETTINGS))
        await agent.start()
    })

    afterAll(async () => {
        await agent.stop()
        await setup.close()
    })

    beforeEach(() => {
        agent.seen.length = 0
        agent.answer = success
    })

    describe('without an agent', () => {

        const BODIES: Record<string, unknown> = {
            'POST commands': { command: 'ShowStatus' },
            'POST functions/align-loaded-wafer': { wpProjectId: 1 },
            'POST session': {},
            'PUT loaded-wafer': { waferId: null, orientation: null },
            'PUT installed-probe-card': { probeCardId: null, orientation: null },
        }
        const ROUTES: [string, string, unknown][] = [
            ['GET', 'state', undefined],
            ['GET', 'events', undefined],
            ['GET', 'commands', undefined],
            ['POST', 'commands', BODIES['POST commands']],
            ['POST', 'session', BODIES['POST session']],
            ['DELETE', 'session', undefined],
            ['PUT', 'loaded-wafer', BODIES['PUT loaded-wafer']],
            ['PUT', 'installed-probe-card', BODIES['PUT installed-probe-card']],
            ...Object.values(EpicWpAgentFunction).map((fn): [string, string, unknown] => {
                const path = functionRoute(fn)
                return ['POST', path, BODIES[`POST ${path}`] ?? {}]
            }),
        ]

        it('answers 401 without a session on every route, the stream too', async () => {
            for (const [method, path, body] of ROUTES) {
                const response = await setup.as(null).request(method, routeOf(LONELY, path), body)

                expect(response, `${method} ${path}`).toEqual({ status: 401, body: { statusCode: 401, message: 'Unauthorized' } })
            }
            expect(agent.seen).toEqual([])
        })

        it('answers 400 for a machine name that is empty after trimming, or longer than 100 characters', async () => {
            for (const name of ['  ', 'x'.repeat(101)]) {
                for (const [method, path, body] of ROUTES) {
                    const response = await setup.request(method, routeOf(name, path), body)

                    expectError(response, 400, 'wpMachineName must be the name of a machine: 1 to 100 characters after trimming')
                }
            }
            expect(agent.seen).toEqual([])
        })

        it.each([
            ['POST', 'commands', {}, 'command must be a string'],
            ['POST', 'commands', { command: '' }, 'command should not be empty'],
            ['POST', 'commands', { command: 5 }, 'command must be a string'],
            ['POST', 'commands', { command: 'OpenProject', params: [1] }, 'params must be an object'],
            ['POST', 'commands', { command: 'OpenProject', params: 'projectName=P1' }, 'params must be an object'],
            ['POST', 'commands', { command: 'ShowStatus', requestId: 'a request' }, 'requestId must be 1 to 64 characters'],
            ['POST', 'commands', { command: 'ShowStatus', requestId: 'x'.repeat(65) }, 'requestId must be 1 to 64 characters'],
            ['POST', 'session', { process: 5 }, 'process must be a string'],
            ['POST', 'session', { takeOver: 'true' }, 'takeOver must be a boolean value'],
            ['PUT', 'loaded-wafer', {}, 'waferId must be an integer number'],
            ['PUT', 'loaded-wafer', { waferId: '24', orientation: 'West' }, 'waferId must be an integer number'],
            ['PUT', 'loaded-wafer', { waferId: 24 }, 'orientation must be a string'],
            ['PUT', 'loaded-wafer', { waferId: 24, orientation: 3 }, 'orientation must be a string'],
            ['PUT', 'installed-probe-card', { probeCardId: 1.5, orientation: null }, 'probeCardId must be an integer number'],
            ['PUT', 'installed-probe-card', { probeCardId: null }, 'orientation must be a string'],
            ['POST', 'functions/connect', { force: 'yes' }, 'force must be a boolean value'],
            ['POST', 'functions/connect', { requestId: 'a request' }, 'requestId must be 1 to 64 characters'],
            ['POST', 'functions/move-chuck-to-safe-position', { requestId: 5 }, 'requestId must be a string'],
            ['POST', 'functions/align-loaded-wafer', {}, 'wpProjectId must be an integer number'],
            ['POST', 'functions/align-loaded-wafer', { wpProjectId: '2' }, 'wpProjectId must be an integer number'],
            ['POST', 'functions/align-loaded-wafer', { wpProjectId: 1.5 }, 'wpProjectId must be an integer number'],
            ['POST', 'functions/move-to-die', { col: '1', row: 1 }, 'col must be an integer number'],
            ['POST', 'functions/move-to-die', { col: 1, row: 0.5 }, 'row must be an integer number'],
            ['POST', 'functions/move-to-die', { label: 5 }, 'label must be a string'],
            ['POST', 'functions/connect', { force: null }, 'force must be a boolean value'],
            ['POST', 'functions/move-to-die', { col: null, row: 1 }, 'col must be an integer number'],
            ['POST', 'functions/move-to-die', { label: null }, 'label must be a string'],
        ])('answers 400 to %s %s with the body %j', async (method, path, body, message) => {
            const response = await setup.request(method, routeOf(MACHINE, path), body)

            expectError(response, 400, message)
            expect(agent.seen).toEqual([])
        })

        it('says online: false with no state when GetState gets no reply within the wait', async () => {
            const started = Date.now()

            const response = await setup.get(routeOf(LONELY, 'state'))

            expect(response).toEqual({ status: 200, body: { online: false, receivedAt: null, state: null } })
            expect(Date.now() - started).toBeLessThan(SETTINGS.readWaitMs + 1_000)
            await waitFor(() => agent.seen.length > 0, 5_000, 'the GetState on the topic')
            expect(agent.seen).toEqual([{ type: 'GetState', data: { wpMachineName: LONELY }, userId: String(E2E_ADMIN.id) }])
        })

        it('answers POST commands 503 at once, and sends nothing', async () => {
            const started = Date.now()

            const response = await setup.post(routeOf(LONELY, 'commands'), { command: 'ShowStatus' })

            expectError(response, 503, 'The WP agent of Lonely WP is not online: it sent no state in the last 3 s')
            expect(Date.now() - started).toBeLessThan(500)
            await new Promise((resolve) => setTimeout(resolve, 500))
            expect(agent.seen).toEqual([])
        })

        it.each(Object.values(EpicWpAgentFunction))('answers the route of %s 503 at once, and sends nothing', async (fn) => {
            const body = fn === EpicWpAgentFunction.AlignLoadedWafer ? { wpProjectId: 1 } : {}

            const response = await setup.post(routeOf(LONELY, functionRoute(fn)), body)

            expectError(response, 503, 'The WP agent of Lonely WP is not online: it sent no state in the last 3 s. '
                + 'Check that it runs, then send the function again')
            await new Promise((resolve) => setTimeout(resolve, 300))
            expect(agent.seen).toEqual([])
        })

        it.each([
            ['GET', 'commands', undefined],
            ['POST', 'session', {}],
            ['DELETE', 'session', undefined],
            ['PUT', 'loaded-wafer', { waferId: null, orientation: null }],
            ['PUT', 'installed-probe-card', { probeCardId: null, orientation: null }],
        ])('answers %s %s 503 when no reply comes within the wait', async (method, path, body) => {
            const response = await setup.request(method, routeOf(LONELY, path), body)

            expectError(response, 503, 'The WP agent of Lonely WP does not answer')
        })

        it('streams the first event with the headers of NestJS, and ends the subscription when the request is closed', async () => {
            const stream = await openStream(routeOf(LONELY, 'events'))

            expect(stream.response.status).toBe(200)
            expect(stream.response.headers.get('content-type')).toBe('text/event-stream')
            expect(stream.response.headers.get('cache-control')).toContain('no-cache')
            expect(stream.response.headers.get('x-accel-buffering')).toBe('no')
            const first = await stream.next()
            expect(first).toEqual({ event: undefined, data: JSON.stringify({ online: false, receivedAt: null, state: null }) })
            expect(streamsOpen()).toBe(true)

            stream.close()

            await waitFor(() => !streamsOpen(), 5_000, 'the end of the subscription')
            expect(agent.seen).toEqual([])
        })

    })

    describe('with an agent', () => {

        let last: EpicWpAgentState

        beforeEach(async () => {
            last = await makeOnline()
            agent.seen.length = 0
        })

        it('answers GET state with the last state event, without a request to the agent', async () => {
            const response = await setup.get<EpicWpAgentMachineState>(routeOf(MACHINE, 'state'))

            expect(response.status).toBe(200)
            expect(response.body).toEqual({ online: true, receivedAt: expect.any(String), state: last })
            expect(agent.seen).toEqual([])
        })

        it('asks the agent with GetState when the last state is older than the online time, and keeps its reply', async () => {
            await new Promise((resolve) => setTimeout(resolve, SETTINGS.onlineMs + 100))

            const response = await setup.get<EpicWpAgentMachineState>(`/api/wp-agent/machines/${encodeURIComponent(' e2e wp ')}/state`)

            const replied = epicWpAgentTestState(MACHINE, last.seq + 1)
            expect(response.body).toEqual({ online: true, receivedAt: expect.any(String), state: replied })
            expect(agent.requests).toEqual([{ type: 'GetState', data: { wpMachineName: 'e2e wp' }, userId: String(E2E_ADMIN.id) }])
            expect(setup.provider(EpicWpAgentStateService).isOnline(MACHINE)).toBe(true)
        })

        it.each([
            ['GET', 'commands', undefined, 'GetCommands', {}, { toolVersion: '0.1.0', commands: [] }],
            [
                'POST', 'commands', { command: 'MoveChuckWide', params: { x: 1 }, requestId: 'e2e-1' },
                'ExecuteCommand', { command: 'MoveChuckWide', params: { x: 1 }, requestId: 'e2e-1' },
                { requestId: 'e2e-1', pending: false, command: 'MoveChuckWide', result: { done: true }, warnings: [] },
            ],
            ['POST', 'session', {}, 'OpenSession', {}, { session }],
            ['POST', 'session', { process: 'Wafer test', takeOver: true }, 'TakeOverSession', { process: 'Wafer test' }, { session }],
            ['DELETE', 'session', undefined, 'CloseSession', {}, { session }],
            [
                'PUT', 'loaded-wafer', { waferId: 24, orientation: 'West' },
                'SetLoadedWafer', { waferId: 24, orientation: 'West' }, { setup: EPIC_WP_AGENT_TEST_SETUP, alignment: null },
            ],
            [
                'PUT', 'installed-probe-card', { probeCardId: null, orientation: null },
                'SetInstalledProbeCard', { probeCardId: null, orientation: null }, { setup: EPIC_WP_AGENT_TEST_SETUP },
            ],
        ])('answers %s %s 200 with the reply of %s, sent with the user in svt_userId', async (method, path, body, type, data, expected) => {
            const response = await setup.request(method, routeOf(MACHINE, path), body)

            expect(response).toEqual({ status: 200, body: expected })
            expect(agent.requests).toEqual([{ type, data: { wpMachineName: MACHINE, ...data }, userId: String(E2E_ADMIN.id) }])
        })

        it.each([
            [EpicWpAgentReplyStatus.BadRequest, 400, 'Bad Request'],
            [EpicWpAgentReplyStatus.Unauthorized, 403, 'Forbidden'],
            [EpicWpAgentReplyStatus.Forbidden, 403, 'Forbidden'],
            [EpicWpAgentReplyStatus.NotFound, 404, 'Not Found'],
            [EpicWpAgentReplyStatus.Conflict, 409, 'Conflict'],
            [EpicWpAgentReplyStatus.Locked, 423, 'Locked'],
            [EpicWpAgentReplyStatus.UnexpectedError, 500, 'Internal Server Error'],
            [EpicWpAgentReplyStatus.Unavailable, 503, 'Service Unavailable'],
        ])('answers the status %s of the agent with %i and its text', async (status, code, error) => {
            agent.answer = () => ({ status, message: `The fake agent answers ${status}: do something else` })

            const response = await setup.request('PUT', routeOf(MACHINE, 'loaded-wafer'), { waferId: 24, orientation: 'West' })

            const message = `The fake agent answers ${status}: do something else`
            expect(response).toEqual({ status: code, body: { statusCode: code, error, message } })
        })

        it('answers POST commands 202 with the requestId that it sent when the agent does not reply in time', async () => {
            agent.answer = () => null

            const response = await setup.post(routeOf(MACHINE, 'commands'), { command: '_Wait', params: { seconds: 30 } })

            expect(response.status).toBe(202)
            expect(agent.requests).toHaveLength(1)
            expect(response.body).toEqual({ requestId: agent.requests[0].data['requestId'], pending: true })
            expect(agent.requests[0].data['requestId']).toMatch(/^[0-9a-f-]{36}$/)
        })

        it.each([
            [EpicWpAgentFunction.Connect, { force: true }, { force: true }],
            [EpicWpAgentFunction.Disconnect, {}, {}],
            [EpicWpAgentFunction.MoveChuckToSeparation, {}, {}],
            [EpicWpAgentFunction.MoveChuckToOffAxis, {}, {}],
            [EpicWpAgentFunction.MoveChuckToSafePosition, { requestId: 'e2e-safe' }, {}],
            [EpicWpAgentFunction.AlignLoadedWafer, { wpProjectId: 1 }, { wpProjectId: 1 }],
            [EpicWpAgentFunction.MoveChuckToProbingArea, {}, {}],
            [EpicWpAgentFunction.MoveToDie, { col: -1, row: 1 }, { col: -1, row: 1 }],
            [EpicWpAgentFunction.MoveToDie, { label: 'A1' }, { label: 'A1' }],
            [EpicWpAgentFunction.Contact, {}, {}],
        ])('answers the route of %s with %j 200 with its reply, sent as its own message with the user', async (fn, body, keys) => {
            const response = await setup.post(routeOf(MACHINE, functionRoute(fn)), body)

            expect(agent.requests).toHaveLength(1)
            const [request] = agent.requests
            const requestId = (body as { requestId?: string }).requestId ?? request.data['requestId']
            expect(request).toEqual({ type: fn, data: { wpMachineName: MACHINE, ...keys, requestId }, userId: String(E2E_ADMIN.id) })
            expect(requestId).toMatch(/^[A-Za-z0-9._-]{1,64}$/)
            expect(response).toEqual({ status: 200, body: { requestId, pending: false, result: { message: `${fn} done` }, warnings: [] } })
        })

        it('sends connect, a move and two alignments in order; passes on the agent\'s success and its refusal of a project', async () => {
            agent.answer = answeringByProjectId

            const connected = await setup.post(routeOf(MACHINE, functionRoute(EpicWpAgentFunction.Connect)), {})
            const moved = await setup.post(routeOf(MACHINE, functionRoute(EpicWpAgentFunction.MoveChuckToSafePosition)), {})
            const aligned = await setup.post(routeOf(MACHINE, functionRoute(EpicWpAgentFunction.AlignLoadedWafer)), { wpProjectId: 1 })
            const refused = await setup.post(routeOf(MACHINE, functionRoute(EpicWpAgentFunction.AlignLoadedWafer)), { wpProjectId: 3 })

            expect([connected.status, moved.status, aligned.status]).toEqual([200, 200, 200])
            expect(aligned.body).toEqual({
                requestId: agent.requests[2].data['requestId'],
                pending: false,
                result: { message: 'AlignLoadedWafer done' },
                warnings: [],
            })
            expect(refused).toEqual({ status: 409, body: { statusCode: 409, error: 'Conflict', message: REFUSED_PROJECT } })
            expect(agent.requests.map((request) => [request.type, request.data['wpProjectId']])).toEqual([
                [EpicWpAgentFunction.Connect, undefined],
                [EpicWpAgentFunction.MoveChuckToSafePosition, undefined],
                [EpicWpAgentFunction.AlignLoadedWafer, 1],
                [EpicWpAgentFunction.AlignLoadedWafer, 3],
            ])
        })

        it('passes a refusal of a function with its status and text, and sends no sessionId of the body', async () => {
            const text = 'No project is open on the machine, so the heights of the chuck are not known. An Expert opens one by '
                + 'aligning the wafer (AlignLoadedWafer)'
            agent.answer = () => ({ status: EpicWpAgentReplyStatus.Conflict, message: text })

            const response = await setup.post(routeOf(MACHINE, functionRoute(EpicWpAgentFunction.MoveChuckToSeparation)), { sessionId: 4 })

            expect(response).toEqual({ status: 409, body: { statusCode: 409, error: 'Conflict', message: text } })
            expect(agent.requests[0].data).toEqual({ wpMachineName: MACHINE, requestId: expect.any(String) })
        })

        it('answers a function 202 with the requestId that it sent when the agent does not reply in time', async () => {
            agent.answer = () => null

            const response = await setup.post(routeOf(MACHINE, functionRoute(EpicWpAgentFunction.AlignLoadedWafer)), { wpProjectId: 1 })

            expect(response.status).toBe(202)
            expect(agent.requests).toHaveLength(1)
            expect(response.body).toEqual({ requestId: agent.requests[0].data['requestId'], pending: true })
        })

        it('streams the state now, every state event, a ping, and online: false when the states stop', async () => {
            const stream = await openStream(routeOf(MACHINE, 'events'))

            expect(await nextState(stream)).toEqual({ online: true, receivedAt: expect.any(String), state: last })
            const sent = await agent.sendState()
            expect(await nextState(stream)).toEqual({ online: true, receivedAt: expect.any(String), state: sent })
            const events: E2eStreamEvent[] = []
            while (!events.some((event) => event.event === undefined)) {
                events.push(await stream.next(SETTINGS.onlineMs + 2_000))
            }
            stream.close()

            expect(events.filter((event) => event.event === 'ping').length).toBeGreaterThanOrEqual(1)
            // The ping has data (its time), so that a browser dispatches it to a listener of `ping`.
            const ping = events.find((event) => event.event === 'ping')
            expect(ping).toEqual({ event: 'ping', data: expect.any(String) })
            expect(JSON.parse(ping.data)).toEqual({ at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/) })
            expect(JSON.parse(events.at(-1).data)).toEqual({ online: false, receivedAt: expect.any(String), state: sent })
            await waitFor(() => !streamsOpen(), 5_000, 'the end of the subscription')
        })

    })

})
