// @vitest-environment node
import { HttpException, MessageEvent } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { ClientKafka } from '@nestjs/microservices'
import { Observable, Subscription } from 'rxjs'
import { EpicWpAgentFunction, EpicWpAgentMachineState, EpicWpAgentReplyStatus } from 'svt-ts-types'
import { SvtKafkaHeader } from 'svt-ts-types/kafka'

import { EpicKafkaRecord, EpicRequestContext } from '../../../common'
import { EPIC_WP_AGENT_SETTINGS, EpicWpAgentSettings } from '../models'
import { EPIC_WP_AGENT_TEST_SETUP, epicWpAgentTestReply, epicWpAgentTestSession, epicWpAgentTestState } from '../testing'

import { EpicWpAgentKafkaService } from './epic-wp-agent-kafka.service'
import { EpicWpAgentStateService } from './epic-wp-agent-state.service'
import { EpicWpAgentService } from './epic-wp-agent.service'


type SentRequest = {
    topic: string
    type: string
    data: Record<string, any>
    headers: Record<string, string> | undefined
}

/**
 * A `ClientKafka` as the module uses it: `send` records the request, and `answer` decides the reply of each one
 * (`undefined`: no reply, as for a machine with no running agent). `pending` counts the requests that still wait: an
 * unsubscription (the end of a wait) removes one, as NestJS removes it from its routing map.
 */
class FakeWpAgentClient {

    readonly sent: SentRequest[] = []
    readonly subscribed: string[] = []
    pending = 0
    answer: (request: SentRequest) => unknown = () => undefined

    subscribeToResponseOf(pattern: string): void {
        this.subscribed.push(pattern)
    }

    send<T>(topic: string, record: EpicKafkaRecord): Observable<T> {
        return new Observable<T>((subscriber) => {
            const message = JSON.parse(record.value) as { type: string; data: Record<string, any> }
            const request = { topic, type: message.type, data: message.data, headers: record.headers }
            this.sent.push(request)
            this.pending++
            const reply = this.answer(request)
            if (reply !== undefined) {
                setTimeout(() => {
                    subscriber.next(reply as T)
                    subscriber.complete()
                }, 10)
            }
            return () => {
                this.pending--
            }
        })
    }

}

describe('EpicWpAgentService', () => {

    const MACHINE = 'CERN WP'
    const USER_ID = 4
    const settings: EpicWpAgentSettings = { ...EPIC_WP_AGENT_SETTINGS }
    let client: FakeWpAgentClient
    let states: EpicWpAgentStateService
    let service: EpicWpAgentService

    /** Runs `call` as the logged-in user `USER_ID`, as the guard leaves a request. */
    function asUser<T>(call: () => Promise<T>): Promise<T> {
        return EpicRequestContext.run(() => {
            EpicRequestContext.setUserId(USER_ID)
            return call()
        })
    }

    /** Runs `call` and lets the fake replies and the waits pass. */
    async function settle<T>(call: () => Promise<T>, ms = 0): Promise<T> {
        const result = asUser(call)
        result.catch(() => undefined)
        await vi.advanceTimersByTimeAsync(Math.max(ms, 20))
        return result
    }

    function replyOk(data: Record<string, unknown>): (request: SentRequest) => unknown {
        return (request) => epicWpAgentTestReply(request.type, EpicWpAgentReplyStatus.Success, data)
    }

    async function statusOf(call: () => Promise<unknown>): Promise<{ status: number; message: string }> {
        try {
            await settle(call, 25_000)
        }
        catch (error) {
            return { status: (error as HttpException).getStatus(), message: (error as HttpException).message }
        }
        throw new Error('The call did not fail')
    }

    beforeEach(() => {
        vi.useFakeTimers({ now: new Date('2026-12-02T14:00:00.000Z') })
        client = new FakeWpAgentClient()
        const kafka = new EpicWpAgentKafkaService(client as unknown as ClientKafka)
        kafka.onModuleInit()
        states = new EpicWpAgentStateService({ get: () => undefined } as unknown as ConfigService, settings)
        service = new EpicWpAgentService(kafka, states, settings)
    })

    afterEach(async () => {
        await states.onModuleDestroy()
        vi.useRealTimers()
    })

    it('subscribes the Kafka client to the replies of the request topic of the WP agent', () => {
        expect(client.subscribed).toEqual(['svt.wp-agent-next.request'])
    })

    describe('each route sends its message with the user of the request', () => {

        const session = epicWpAgentTestSession(USER_ID)

        it.each([
            {
                route: 'GET state (no state kept)',
                call: (it: EpicWpAgentService) => it.getState(MACHINE),
                reply: { state: epicWpAgentTestState(MACHINE) },
                sends: { type: 'GetState', data: { wpMachineName: MACHINE } },
            },
            {
                route: 'GET commands',
                call: (it: EpicWpAgentService) => it.getCommands(MACHINE),
                reply: { toolVersion: '0.1.0', commands: [] },
                sends: { type: 'GetCommands', data: { wpMachineName: MACHINE } },
            },
            {
                route: 'POST session',
                call: (it: EpicWpAgentService) => it.openSession(MACHINE, {}),
                reply: { session },
                sends: { type: 'OpenSession', data: { wpMachineName: MACHINE } },
            },
            {
                route: 'POST session with a process',
                call: (it: EpicWpAgentService) => it.openSession(MACHINE, { process: 'Wafer test', takeOver: false }),
                reply: { session },
                sends: { type: 'OpenSession', data: { wpMachineName: MACHINE, process: 'Wafer test' } },
            },
            {
                route: 'POST session with takeOver',
                call: (it: EpicWpAgentService) => it.openSession(MACHINE, { takeOver: true }),
                reply: { session },
                sends: { type: 'TakeOverSession', data: { wpMachineName: MACHINE } },
            },
            {
                route: 'DELETE session',
                call: (it: EpicWpAgentService) => it.closeSession(MACHINE),
                reply: { session },
                sends: { type: 'CloseSession', data: { wpMachineName: MACHINE } },
            },
            {
                route: 'PUT loaded-wafer',
                call: (it: EpicWpAgentService) => it.setLoadedWafer(MACHINE, { waferId: 24, orientation: 'West' }),
                reply: { setup: EPIC_WP_AGENT_TEST_SETUP, alignment: null },
                sends: { type: 'SetLoadedWafer', data: { wpMachineName: MACHINE, waferId: 24, orientation: 'West' } },
            },
            {
                route: 'PUT loaded-wafer (unload)',
                call: (it: EpicWpAgentService) => it.setLoadedWafer(MACHINE, { waferId: null, orientation: null }),
                reply: { setup: { wafer: null, probeCard: null }, alignment: null },
                sends: { type: 'SetLoadedWafer', data: { wpMachineName: MACHINE, waferId: null, orientation: null } },
            },
            {
                route: 'PUT installed-probe-card',
                call: (it: EpicWpAgentService) => it.setInstalledProbeCard(MACHINE, { probeCardId: 3, orientation: 'West' }),
                reply: { setup: EPIC_WP_AGENT_TEST_SETUP },
                sends: { type: 'SetInstalledProbeCard', data: { wpMachineName: MACHINE, probeCardId: 3, orientation: 'West' } },
            },
        ])('$route sends $sends.type', async ({ call, reply, sends }) => {
            client.answer = replyOk(reply)

            await settle(() => call(service))

            expect(client.sent).toEqual([{
                topic: 'svt.wp-agent-next.request',
                ...sends,
                headers: { [SvtKafkaHeader.UserId]: String(USER_ID) },
            }])
        })

        it('answers with the parts of the reply that the route gives', async () => {
            client.answer = replyOk({ session, extra: 'not passed on' })
            expect(await settle(() => service.openSession(MACHINE, {}))).toEqual({ session })

            client.answer = replyOk({ setup: EPIC_WP_AGENT_TEST_SETUP, alignment: null })
            expect(await settle(() => service.setLoadedWafer(MACHINE, { waferId: 24, orientation: 'West' })))
                .toEqual({ setup: EPIC_WP_AGENT_TEST_SETUP, alignment: null })

            client.answer = replyOk({ setup: EPIC_WP_AGENT_TEST_SETUP })
            expect(await settle(() => service.setInstalledProbeCard(MACHINE, { probeCardId: 3, orientation: 'West' })))
                .toEqual({ setup: EPIC_WP_AGENT_TEST_SETUP })

            client.answer = replyOk({ toolVersion: '0.1.0', commands: [] })
            expect(await settle(() => service.getCommands(MACHINE))).toEqual({ toolVersion: '0.1.0', commands: [] })
        })

    })

    describe('the statuses of the agent', () => {

        it.each([
            [EpicWpAgentReplyStatus.BadRequest, 400],
            [EpicWpAgentReplyStatus.Unauthorized, 403],
            [EpicWpAgentReplyStatus.Forbidden, 403],
            [EpicWpAgentReplyStatus.NotFound, 404],
            [EpicWpAgentReplyStatus.Conflict, 409],
            [EpicWpAgentReplyStatus.Locked, 423],
            [EpicWpAgentReplyStatus.UnexpectedError, 500],
            [EpicWpAgentReplyStatus.Unavailable, 503],
        ])('%s becomes %i with the text of the agent', async (status, code) => {
            client.answer = (request) => epicWpAgentTestReply(request.type, status, null, `The agent says ${status}`)

            expect(await statusOf(() => service.openSession(MACHINE, {}))).toEqual({ status: code, message: `The agent says ${status}` })
        })

        it.each([
            ['GET commands', (it: EpicWpAgentService) => it.getCommands(MACHINE), 3_000],
            ['POST session', (it: EpicWpAgentService) => it.openSession(MACHINE, {}), 10_000],
            ['DELETE session', (it: EpicWpAgentService) => it.closeSession(MACHINE), 10_000],
            ['PUT loaded-wafer', (it: EpicWpAgentService) => it.setLoadedWafer(MACHINE, { waferId: null, orientation: null }), 10_000],
            [
                'PUT installed-probe-card',
                (it: EpicWpAgentService) => it.setInstalledProbeCard(MACHINE, { probeCardId: null, orientation: null }),
                10_000,
            ],
        ])('%s with no reply within %i ms is 503, and the pending request is dropped', async (route, call, waitMs) => {
            const result = asUser(() => call(service))
            result.catch(() => undefined)

            await vi.advanceTimersByTimeAsync(waitMs - 1)
            expect(client.pending).toBe(1)
            await vi.advanceTimersByTimeAsync(1)

            await expect(result).rejects.toThrow('The WP agent of CERN WP does not answer')
            await expect(result).rejects.toMatchObject({ status: 503 })
            expect(client.pending).toBe(0)
        })

    })

    describe('POST commands', () => {

        const done = { requestId: 'fixed-id', command: 'MoveChuckWide', result: { moved: true }, warnings: ['a warning'] }

        beforeEach(() => {
            states.store(epicWpAgentTestState(MACHINE))
        })

        it('answers the reply that came in time, and sends the command with its parameters and a new UUID', async () => {
            client.answer = (request) => epicWpAgentTestReply(
                request.type,
                EpicWpAgentReplyStatus.Success,
                { ...done, requestId: request.data['requestId'] },
            )

            const answer = await settle(() => service.executeCommand(MACHINE, { command: 'MoveChuckWide', params: { speed: 1 } }))

            const [request] = client.sent
            expect(request.type).toBe('ExecuteCommand')
            expect(request.data)
                .toEqual({ wpMachineName: MACHINE, command: 'MoveChuckWide', params: { speed: 1 }, requestId: expect.any(String) })
            expect(request.data['requestId']).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
            expect(request.headers).toEqual({ [SvtKafkaHeader.UserId]: String(USER_ID) })
            expect(answer).toEqual({ ...done, requestId: request.data['requestId'], pending: false })
        })

        it('passes the requestId of the body on, and sends no params when the body has none', async () => {
            client.answer = replyOk(done)

            await settle(() => service.executeCommand(MACHINE, { command: 'Initialize', requestId: 'fixed-id' }))

            expect(client.sent[0].data).toEqual({ wpMachineName: MACHINE, command: 'Initialize', requestId: 'fixed-id' })
        })

        it('answers pending with the requestId that it sent when no reply came within 20 s, and drops the pending request', async () => {
            const result = asUser(() => service.executeCommand(MACHINE, { command: '_Wait', params: { seconds: 30 } }))

            await vi.advanceTimersByTimeAsync(19_999)
            expect(client.pending).toBe(1)
            await vi.advanceTimersByTimeAsync(1)

            expect(await result).toEqual({ requestId: client.sent[0].data['requestId'], pending: true })
            expect(client.pending).toBe(0)
        })

        it('answers 503 at once and sends nothing while the agent is not online', async () => {
            vi.advanceTimersByTime(15_000)

            const failure = await statusOf(() => service.executeCommand(MACHINE, { command: 'Initialize' }))

            expect(failure).toEqual({
                status: 503,
                message: 'The WP agent of CERN WP is not online: it sent no state in the last 15 s. '
                    + 'Check that it runs, then send the command again',
            })
            expect(client.sent).toEqual([])
        })

        it('gives a refusal of the agent its HTTP status', async () => {
            client.answer = (request) => epicWpAgentTestReply(request.type, EpicWpAgentReplyStatus.Locked, null, 'Open a session first')

            expect(await statusOf(() => service.executeCommand(MACHINE, { command: 'MoveChuckWide' })))
                .toEqual({ status: 423, message: 'Open a session first' })
        })

    })

    describe('POST functions/<route> (#463)', () => {

        const F = EpicWpAgentFunction

        beforeEach(() => {
            states.store(epicWpAgentTestState(MACHINE))
        })

        /** A fake agent that replies to a function with its requestId, a result and a warning. */
        function replyDone(): (request: SentRequest) => unknown {
            return (request) => epicWpAgentTestReply(
                request.type,
                EpicWpAgentReplyStatus.Success,
                { requestId: request.data['requestId'], result: { message: `${request.type} done` }, warnings: ['a warning'] },
            )
        }

        it.each([
            [F.Connect, {}, {}],
            [F.Connect, { force: true }, { force: true }],
            [F.Disconnect, {}, {}],
            [F.MoveChuckToSeparation, {}, {}],
            [F.MoveChuckToOffAxis, {}, {}],
            [F.MoveChuckToSafePosition, {}, {}],
            [F.AlignLoadedWafer, { wpProjectId: 2 }, { wpProjectId: 2 }],
            [F.MoveChuckToProbingArea, {}, {}],
            [F.MoveToDie, { col: -1, row: 1 }, { col: -1, row: 1 }],
            [F.MoveToDie, { label: 'A1' }, { label: 'A1' }],
            [F.Contact, {}, {}],
        ])('%s with %j sends its own message with %j, a new UUID and the user, and answers the reply', async (fn, body, keys) => {
            client.answer = replyDone()

            const answer = await settle(() => service.runFunction(MACHINE, fn, body as never))

            const [request] = client.sent
            expect(client.sent).toEqual([{
                topic: 'svt.wp-agent-next.request',
                type: fn,
                data: { wpMachineName: MACHINE, ...keys, requestId: expect.any(String) },
                headers: { [SvtKafkaHeader.UserId]: String(USER_ID) },
            }])
            expect(request.data['requestId']).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
            expect(answer).toEqual({
                requestId: request.data['requestId'],
                pending: false,
                result: { message: `${fn} done` },
                warnings: ['a warning'],
            })
        })

        it('passes the requestId of the body on, and no key with null (the contract has none) nor of another function', async () => {
            client.answer = replyDone()
            const body = { col: null, row: 1, label: 'A1', requestId: 'fixed-id', force: true, sessionId: 3 }

            await settle(() => service.runFunction(MACHINE, F.MoveToDie, body as never))
            await settle(() => service.runFunction(MACHINE, F.Connect, { force: null }))

            expect(client.sent.map((request) => request.data)).toEqual([
                { wpMachineName: MACHINE, row: 1, label: 'A1', requestId: 'fixed-id' },
                { wpMachineName: MACHINE, requestId: expect.any(String) },
            ])
        })

        it('answers pending with the requestId that it sent when no reply came within 20 s, and drops the pending request', async () => {
            const result = asUser(() => service.runFunction(MACHINE, F.AlignLoadedWafer, { wpProjectId: 1 }))

            await vi.advanceTimersByTimeAsync(19_999)
            expect(client.pending).toBe(1)
            await vi.advanceTimersByTimeAsync(1)

            expect(await result).toEqual({ requestId: client.sent[0].data['requestId'], pending: true })
            expect(client.pending).toBe(0)
        })

        it('answers 503 at once and sends nothing while the agent is not online', async () => {
            vi.advanceTimersByTime(15_000)

            const failure = await statusOf(() => service.runFunction(MACHINE, F.Connect, {}))

            expect(failure).toEqual({
                status: 503,
                message: 'The WP agent of CERN WP is not online: it sent no state in the last 15 s. '
                    + 'Check that it runs, then send the function again',
            })
            expect(client.sent).toEqual([])
        })

        it.each([
            [EpicWpAgentReplyStatus.BadRequest, 400],
            [EpicWpAgentReplyStatus.Forbidden, 403],
            [EpicWpAgentReplyStatus.NotFound, 404],
            [EpicWpAgentReplyStatus.Conflict, 409],
            [EpicWpAgentReplyStatus.Locked, 423],
            [EpicWpAgentReplyStatus.Unavailable, 503],
        ])('gives the refusal %s of the agent its HTTP status %i and its text', async (status, code) => {
            const text = 'The project P1 is for another wafer type than the loaded wafer: pick a project of its wafer type'
            client.answer = (request) => epicWpAgentTestReply(request.type, status, null, text)

            expect(await statusOf(() => service.runFunction(MACHINE, F.AlignLoadedWafer, { wpProjectId: 3 })))
                .toEqual({ status: code, message: text })
        })

    })

    describe('GET state', () => {

        it('answers a state that arrived in the last 15 s without asking the agent', async () => {
            const state = epicWpAgentTestState(MACHINE)
            states.store(state)
            vi.advanceTimersByTime(14_000)

            const answer = await settle(() => service.getState(MACHINE))

            expect(answer).toEqual({ online: true, receivedAt: '2026-12-02T14:00:00.000Z', state })
            expect(client.sent).toEqual([])
        })

        it('asks the agent when the last state is older, and keeps its reply like a state event', async () => {
            states.store(epicWpAgentTestState(MACHINE, 1))
            vi.advanceTimersByTime(20_000)
            const fresh = epicWpAgentTestState(MACHINE, 2)
            client.answer = replyOk({ state: fresh })

            const answer = await settle(() => service.getState(MACHINE))

            expect(client.sent.map((request) => request.type)).toEqual(['GetState'])
            expect(answer).toEqual({ online: true, receivedAt: '2026-12-02T14:00:20.010Z', state: fresh })
            expect(states.isOnline(MACHINE)).toBe(true)
        })

        it('says online: false with the last state when no reply came within 3 s', async () => {
            const old = epicWpAgentTestState(MACHINE, 1)
            states.store(old)
            vi.advanceTimersByTime(20_000)

            const result = asUser(() => service.getState(MACHINE))
            await vi.advanceTimersByTimeAsync(3_000)

            expect(await result).toEqual({ online: false, receivedAt: '2026-12-02T14:00:00.000Z', state: old })
            expect(client.pending).toBe(0)
        })

        it('says online: false with no state when the BFF never had one', async () => {
            const result = asUser(() => service.getState(MACHINE))
            await vi.advanceTimersByTimeAsync(3_000)

            expect(await result).toEqual({ online: false, receivedAt: null, state: null })
        })

        it('makes a reply without a readable state a 500', async () => {
            client.answer = replyOk({ state: { wpMachineName: MACHINE } })

            expect(await statusOf(() => service.getState(MACHINE))).toEqual({
                status: 500,
                message: 'The WP agent of CERN WP sent a reply that the BFF cannot read',
            })
        })

    })

    describe('the stream', () => {

        let events: MessageEvent[]
        let subscription: Subscription

        function open(wpMachineName = MACHINE): void {
            events = []
            subscription = service.events(wpMachineName).subscribe({ next: (event) => events.push(event) })
        }

        function datas(): EpicWpAgentMachineState[] {
            return events.filter((event) => event.type === undefined).map((event) => event.data as EpicWpAgentMachineState)
        }

        afterEach(() => {
            subscription?.unsubscribe()
        })

        it('starts with the state that the BFF has now, without asking the agent', () => {
            const state = epicWpAgentTestState(MACHINE)
            states.store(state)
            vi.advanceTimersByTime(4_000)

            open()

            expect(events).toEqual([{ data: { online: true, receivedAt: '2026-12-02T14:00:00.000Z', state } }])
            expect(client.sent).toEqual([])
        })

        it('starts with online: false and no state when the BFF has none', () => {
            open()

            expect(events).toEqual([{ data: { online: false, receivedAt: null, state: null } }])
        })

        it('sends every state of the machine, and none of other machines', () => {
            open('cern wp')

            states.store(epicWpAgentTestState(MACHINE, 1))
            states.store(epicWpAgentTestState('Prague WP', 1))
            vi.advanceTimersByTime(5_000)
            states.store(epicWpAgentTestState(MACHINE, 2))

            expect(datas().map((data) => [data.online, data.state?.seq, data.receivedAt])).toEqual([
                [false, undefined, null],
                [true, 1, '2026-12-02T14:00:00.000Z'],
                [true, 2, '2026-12-02T14:00:05.000Z'],
            ])
        })

        it('sends one online: false with the last state when 15 s pass without a state', () => {
            const state = epicWpAgentTestState(MACHINE)
            states.store(state)
            vi.advanceTimersByTime(10_000)
            open()

            vi.advanceTimersByTime(4_999)
            expect(datas()).toHaveLength(1)
            vi.advanceTimersByTime(1)
            vi.advanceTimersByTime(60_000)

            expect(datas()).toEqual([
                { online: true, receivedAt: '2026-12-02T14:00:00.000Z', state },
                { online: false, receivedAt: '2026-12-02T14:00:00.000Z', state },
            ])
        })

        it('sends no online: false while states keep coming', () => {
            open()
            for (let seq = 1; seq <= 6; seq++) {
                states.store(epicWpAgentTestState(MACHINE, seq))
                vi.advanceTimersByTime(5_000)
            }

            expect(datas().map((data) => data.online)).toEqual([false, true, true, true, true, true, true])
        })

        it('sends a ping with its time every 15 s: data, so that the browser dispatches it', () => {
            open()

            vi.advanceTimersByTime(45_000)

            expect(events.filter((event) => event.type === 'ping')).toEqual([
                { type: 'ping', data: { at: '2026-12-02T14:00:15.000Z' } },
                { type: 'ping', data: { at: '2026-12-02T14:00:30.000Z' } },
                { type: 'ping', data: { at: '2026-12-02T14:00:45.000Z' } },
            ])
        })

        it('serves many streams at once, each with the states of its machine; one that ends leaves the others running', () => {
            const streams = [MACHINE, 'cern wp', 'Prague WP'].map((wpMachineName) => {
                const received: MessageEvent[] = []
                const stream = service.events(wpMachineName).subscribe({ next: (event) => received.push(event) })
                return { received, stream }
            })
            const seqs = (received: MessageEvent[]) => received
                .filter((event) => event.type === undefined)
                .map((event) => (event.data as EpicWpAgentMachineState).state?.seq ?? null)
            const pings = (received: MessageEvent[]) => received.filter((event) => event.type === 'ping').length

            states.store(epicWpAgentTestState(MACHINE, 1))
            streams[0].stream.unsubscribe()
            states.store(epicWpAgentTestState(MACHINE, 2))
            states.store(epicWpAgentTestState('Prague WP', 7))
            vi.advanceTimersByTime(15_000)

            expect(streams.map(({ received }) => seqs(received))).toEqual([[null, 1], [null, 1, 2, 2], [null, 7, 7]])
            expect(streams.map(({ received }) => pings(received))).toEqual([0, 1, 1])
            const internals = states as unknown as { receivedSubject: { observed: boolean } }
            expect(internals.receivedSubject.observed).toBe(true)

            streams.forEach(({ stream }) => stream.unsubscribe())

            expect(internals.receivedSubject.observed).toBe(false)
            expect(vi.getTimerCount()).toBe(0)
        })

        it('holds nothing once the client goes: no timer, no subscription of the states', () => {
            states.store(epicWpAgentTestState(MACHINE))
            open()
            expect(vi.getTimerCount()).toBe(2)

            subscription.unsubscribe()
            states.store(epicWpAgentTestState(MACHINE, 2))
            vi.advanceTimersByTime(60_000)

            expect(vi.getTimerCount()).toBe(0)
            expect((states as unknown as { receivedSubject: { observed: boolean } }).receivedSubject.observed).toBe(false)
            expect(events).toHaveLength(1)
        })

        it('ends when the module stops, and never errors', async () => {
            let ended = false
            let failed = false
            service.events(MACHINE).subscribe({ complete: () => (ended = true), error: () => (failed = true) })

            await states.onModuleDestroy()

            expect(ended).toBe(true)
            expect(failed).toBe(false)
            expect(vi.getTimerCount()).toBe(0)
        })

    })

})
