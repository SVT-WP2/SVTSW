// @vitest-environment node
import { HttpException, MessageEvent } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { ClientKafka } from '@nestjs/microservices'
import { Observable, Subscription } from 'rxjs'
import {
    EpicSupervisorStateReceived,
    EpicTestProcessingPhase,
    EpicTestProcessingReplyStatus,
    EpicTestProcessingSetupState,
} from 'svt-ts-types'
import { SvtKafkaHeader } from 'svt-ts-types/kafka'

import { EpicKafkaRecord, EpicRequestContext } from '../../../common'
import { EPIC_SUPERVISOR_SETTINGS, EpicSupervisorStateService } from '../../supervisor'
import { epicSupervisorTestState } from '../../supervisor/testing'
import { EPIC_TEST_PROCESSING_SETTINGS, EpicTestProcessingSettings } from '../models'
import { epicTestProcessingTestCurrent, epicTestProcessingTestReply, epicTestProcessingTestState } from '../testing'

import { EpicTestProcessingKafkaService } from './epic-test-processing-kafka.service'
import { EpicTestProcessingStateService } from './epic-test-processing-state.service'
import { EpicTestProcessingService } from './epic-test-processing.service'


type SentRequest = {
    topic: string
    type: string
    data: Record<string, any>
    headers: Record<string, string> | undefined
}

const AGENT_TOPIC = 'svt.test-processing-agent.request'
const DB_TOPIC = 'svt.db-agent.request'

/**
 * A `ClientKafka` as the module uses it: `send` records the request, and `answer` (for the agents) or `db` (for the
 * DB agent) decides the reply of each one (`undefined`: no reply, as for a setup with no running agent). `pending`
 * counts the requests that still wait: an unsubscription (the end of a wait) removes one, as NestJS removes it from its
 * routing map.
 */
class FakeTestProcessingClient {

    readonly sent: SentRequest[] = []
    readonly subscribed: string[] = []
    pending = 0
    answer: (request: SentRequest) => unknown = () => undefined
    db: (request: SentRequest) => unknown = () => undefined

    subscribeToResponseOf(pattern: string): void {
        this.subscribed.push(pattern)
    }

    send<T>(topic: string, record: EpicKafkaRecord): Observable<T> {
        return new Observable<T>((subscriber) => {
            const message = JSON.parse(record.value) as { type: string; data: Record<string, any> }
            const request = { topic, type: message.type, data: message.data, headers: record.headers }
            this.sent.push(request)
            this.pending++
            const reply = topic === DB_TOPIC ? this.db(request) : this.answer(request)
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

    /** The requests to the agents. */
    get toAgents(): SentRequest[] {
        return this.sent.filter((request) => request.topic === AGENT_TOPIC)
    }

    /** The requests to the DB agent. */
    get toDb(): SentRequest[] {
        return this.sent.filter((request) => request.topic === DB_TOPIC)
    }

}

/** A reply of the DB agent: `Success` with `data`, or a refusal with the code `-1` that the DB agent writes. */
function dbReply(type: string, data: Record<string, unknown> | null, status = 'Success', message = ''): Record<string, unknown> {
    return { type: `${type}Reply`, status, data, error: status === 'Success' ? null : { code: -1, message } }
}

/**
 * The DB of the specs: test 4 on the setup configuration 2 of setup 1, test 9 on the configuration 3 of setup 2. Any
 * other test is not there.
 */
function dbOf(request: SentRequest): unknown {
    const tests: Record<number, number> = { 4: 2, 9: 3 }
    const configs: Record<number, number> = { 2: 1, 3: 2 }
    const [id] = (request.data['filter']?.['ids'] ?? []) as number[]
    if (request.type === 'GetAllSvtTests') {
        const items = tests[id] ? [{ id, testSetupConfigId: tests[id], testTypeConfigId: 1 }] : []
        return dbReply(request.type, { items, totalCount: items.length })
    }
    if (request.type === 'GetAllSvtTestSetupConfigs') {
        return dbReply(request.type, { items: configs[id] ? [{ id, setupId: configs[id], name: `Config ${id}` }] : [] })
    }
    return undefined
}

describe('EpicTestProcessingService', () => {

    const USER_ID = 2
    const settings: EpicTestProcessingSettings = { ...EPIC_TEST_PROCESSING_SETTINGS }
    let client: FakeTestProcessingClient
    let states: EpicTestProcessingStateService
    let supervisor: EpicSupervisorStateService
    let service: EpicTestProcessingService

    /** Runs `call` as the logged-in user `USER_ID`, as the guard leaves a request. */
    function asUser<T>(call: () => Promise<T>): Promise<T> {
        return EpicRequestContext.run(() => {
            EpicRequestContext.setUserId(USER_ID)
            return call()
        })
    }

    /** Runs `call` and lets the fake replies (three in a row at most) and the waits pass. */
    async function settle<T>(call: () => Promise<T>, ms = 0): Promise<T> {
        const result = asUser(call)
        result.catch(() => undefined)
        await vi.advanceTimersByTimeAsync(Math.max(ms, 50))
        return result
    }

    function replyOk(data: Record<string, unknown>): (request: SentRequest) => unknown {
        return (request) => epicTestProcessingTestReply(request.type, EpicTestProcessingReplyStatus.Success, data)
    }

    async function statusOf(call: () => Promise<unknown>): Promise<{ status: number; message: string }> {
        try {
            await settle(call, 35_000)
        }
        catch (error) {
            return { status: (error as HttpException).getStatus(), message: (error as HttpException).message }
        }
        throw new Error('The call did not fail')
    }

    beforeEach(() => {
        vi.useFakeTimers({ now: new Date('2026-12-12T14:00:00.000Z') })
        client = new FakeTestProcessingClient()
        client.db = dbOf
        const kafka = new EpicTestProcessingKafkaService(client as unknown as ClientKafka)
        kafka.onModuleInit()
        states = new EpicTestProcessingStateService({ get: () => undefined } as unknown as ConfigService, settings)
        supervisor = new EpicSupervisorStateService({ get: () => undefined } as unknown as ConfigService, EPIC_SUPERVISOR_SETTINGS)
        service = new EpicTestProcessingService(kafka, states, settings, supervisor)
    })

    afterEach(async () => {
        await states.onModuleDestroy()
        await supervisor.onModuleDestroy()
        vi.useRealTimers()
    })

    it('subscribes the Kafka client to the replies of the agents and of the DB agent', () => {
        expect(client.subscribed).toEqual([AGENT_TOPIC, DB_TOPIC])
    })

    describe('GET setups', () => {

        it('lists the setups that the BFF has seen, sorted by the setup id, without asking anybody', () => {
            const two = epicTestProcessingTestState(2)
            const one = epicTestProcessingTestState(1)
            states.store(two)
            vi.advanceTimersByTime(20_000)
            states.store(one)

            expect(service.setups()).toEqual([
                { testSetupId: 1, online: true, receivedAt: '2026-12-12T14:00:20.000Z', state: one },
                { testSetupId: 2, online: false, receivedAt: '2026-12-12T14:00:00.000Z', state: two },
            ])
            expect(client.sent).toEqual([])
        })

        it('lists nothing while no agent was seen', () => {
            expect(service.setups()).toEqual([])
        })

    })

    describe('GET setups/:testSetupId/state', () => {

        it('answers a state that arrived in the last 15 s without asking the agent', async () => {
            const state = epicTestProcessingTestState(1)
            states.store(state)
            vi.advanceTimersByTime(14_000)

            const answer = await settle(() => service.getState(1))

            expect(answer).toEqual({ testSetupId: 1, online: true, receivedAt: '2026-12-12T14:00:00.000Z', state })
            expect(client.sent).toEqual([])
        })

        it('asks the agent with GetState when the last state is older, and keeps its reply like a state event', async () => {
            const kept = epicTestProcessingTestState(1, 1)
            states.store(kept)
            vi.advanceTimersByTime(20_000)
            // The reply as the agent makes it: the seq of its last event, and sentAt of the moment of the reply.
            const fresh = { ...kept, sentAt: '2026-12-12T14:00:20.005Z' }
            client.answer = replyOk({ state: fresh })

            const answer = await settle(() => service.getState(1))

            expect(client.sent).toEqual([{
                topic: AGENT_TOPIC,
                type: 'GetState',
                data: { testSetupId: 1 },
                headers: { [SvtKafkaHeader.UserId]: String(USER_ID) },
            }])
            expect(answer).toEqual({ testSetupId: 1, online: true, receivedAt: '2026-12-12T14:00:20.010Z', state: fresh })
            expect(states.isOnline(1)).toBe(true)
        })

        it('says online: false with the last state when no reply came within 3 s, and drops the pending request', async () => {
            const old = epicTestProcessingTestState(1, 1)
            states.store(old)
            vi.advanceTimersByTime(20_000)

            const result = asUser(() => service.getState(1))
            await vi.advanceTimersByTimeAsync(2_999)
            expect(client.pending).toBe(1)
            await vi.advanceTimersByTimeAsync(1)

            expect(await result).toEqual({ testSetupId: 1, online: false, receivedAt: '2026-12-12T14:00:00.000Z', state: old })
            expect(client.pending).toBe(0)
        })

        it('says online: false with no state when the BFF never had one of the setup', async () => {
            const result = asUser(() => service.getState(7))
            await vi.advanceTimersByTimeAsync(3_000)

            expect(await result).toEqual({ testSetupId: 7, online: false, receivedAt: null, state: null })
        })

        it('makes a reply without a readable state a 500', async () => {
            client.answer = replyOk({ state: { testSetupId: 1 } })

            expect(await statusOf(() => service.getState(1))).toEqual({
                status: 500,
                message: 'The agent of test setup 1 sent a reply that the BFF cannot read',
            })
        })

        it('passes a refusal of the agent on', async () => {
            const status = EpicTestProcessingReplyStatus.UnexpectedError
            client.answer = (request) => epicTestProcessingTestReply(request.type, status, null, 'Boom')

            expect(await statusOf(() => service.getState(1))).toEqual({ status: 500, message: 'Boom' })
        })

    })

    describe('POST tests/:testId/abort', () => {

        it('sends AbortTest to the setup whose kept state runs the test, without reading the DB, and answers', async () => {
            states.store(epicTestProcessingTestState(1))
            states.store(epicTestProcessingTestState(2, 1, { current: epicTestProcessingTestCurrent(4) }))
            client.answer = replyOk({ testId: 4, phase: EpicTestProcessingPhase.Aborting })

            const answer = await settle(() => service.abort(4))

            expect(client.sent).toEqual([{
                topic: AGENT_TOPIC,
                type: 'AbortTest',
                data: { testSetupId: 2, testId: 4 },
                headers: { [SvtKafkaHeader.UserId]: String(USER_ID) },
            }])
            expect(answer).toEqual({ testId: 4, testSetupId: 2, phase: 'aborting' })
            expect(Object.keys(answer)).toEqual(['testId', 'testSetupId', 'phase'])
        })

        it('finds the setup through the DB when no kept state runs the test, and passes the refusal of its agent on', async () => {
            states.store(epicTestProcessingTestState(1))
            const text = 'Test 4 does not run on test setup 1: it has ended, or it was never started here. See the state of the setup'
            client.answer = (request) => epicTestProcessingTestReply(request.type, EpicTestProcessingReplyStatus.Conflict, null, text)

            expect(await statusOf(() => service.abort(4))).toEqual({ status: 409, message: text })
            expect(client.sent.map((request) => [request.type, request.data])).toEqual([
                ['GetAllSvtTests', { filter: { ids: [4] }, pager: { limit: 1, offset: 0 } }],
                ['GetAllSvtTestSetupConfigs', { filter: { ids: [2] } }],
                ['AbortTest', { testSetupId: 1, testId: 4 }],
            ])
        })

        it('answers recording when the test was cancelled before its tool was ready', async () => {
            states.store(epicTestProcessingTestState(1, 1, { current: epicTestProcessingTestCurrent(4, EpicTestProcessingPhase.Starting) }))
            client.answer = replyOk({ testId: 4, phase: EpicTestProcessingPhase.Recording })

            expect(await settle(() => service.abort(4))).toEqual({ testId: 4, testSetupId: 1, phase: 'recording' })
        })

        it('answers 404 for a test that the DB does not have and that no setup runs', async () => {
            expect(await statusOf(() => service.abort(99))).toEqual({ status: 404, message: 'Test 99 not found' })
            expect(client.toAgents).toEqual([])
        })

        it('answers 503 at once and sends nothing while the setup that runs the test is silent', async () => {
            states.store(epicTestProcessingTestState(2, 1, { current: epicTestProcessingTestCurrent(4) }))
            vi.advanceTimersByTime(15_000)

            expect(await statusOf(() => service.abort(4))).toEqual({ status: 503, message: 'No agent serves test setup 2' })
            expect(client.sent).toEqual([])
        })

        it('answers 503 when the agent does not reply within 10 s, and drops the pending request', async () => {
            states.store(epicTestProcessingTestState(1, 1, { current: epicTestProcessingTestCurrent(4) }))
            const result = asUser(() => service.abort(4))
            result.catch(() => undefined)

            await vi.advanceTimersByTimeAsync(9_999)
            expect(client.pending).toBe(1)
            await vi.advanceTimersByTimeAsync(1)

            await expect(result).rejects.toThrow('The agent of test setup 1 does not answer')
            await expect(result).rejects.toMatchObject({ status: 503 })
            expect(client.pending).toBe(0)
        })

        it.each([
            [EpicTestProcessingReplyStatus.Unauthorized, 403],
            [EpicTestProcessingReplyStatus.Forbidden, 403],
            [EpicTestProcessingReplyStatus.Unavailable, 503],
        ])('passes the refusal %s of the agent on as %i with its text', async (status, code) => {
            states.store(epicTestProcessingTestState(1, 1, { current: epicTestProcessingTestCurrent(4) }))
            client.answer = (request) => epicTestProcessingTestReply(request.type, status, null, 'AbortTest needs a user')

            expect(await statusOf(() => service.abort(4))).toEqual({ status: code, message: 'AbortTest needs a user' })
        })

        it('sends AbortTest of a test that no kept state runs to the agent of its own setup, with the user', async () => {
            states.store(epicTestProcessingTestState(1))
            states.store(epicTestProcessingTestState(2))
            client.answer = replyOk({ testId: 9, phase: EpicTestProcessingPhase.Aborting })

            const answer = await settle(() => service.abort(9))

            const user = { [SvtKafkaHeader.UserId]: String(USER_ID) }
            expect(client.sent).toEqual([
                {
                    topic: DB_TOPIC,
                    type: 'GetAllSvtTests',
                    data: { filter: { ids: [9] }, pager: { limit: 1, offset: 0 } },
                    headers: user,
                },
                { topic: DB_TOPIC, type: 'GetAllSvtTestSetupConfigs', data: { filter: { ids: [3] } }, headers: user },
                { topic: AGENT_TOPIC, type: 'AbortTest', data: { testSetupId: 2, testId: 9 }, headers: user },
            ])
            expect(answer).toEqual({ testId: 9, testSetupId: 2, phase: 'aborting' })
        })

        it('answers 503 for a test of a setup that the BFF never saw, and sends nothing to an agent', async () => {
            client.db = (request) => (request.type === 'GetAllSvtTestSetupConfigs'
                ? dbReply(request.type, { items: [{ id: 2, setupId: 12, name: 'Elsewhere' }] })
                : dbOf(request))

            expect(await statusOf(() => service.abort(4))).toEqual({ status: 503, message: 'No agent serves test setup 12' })
            expect(client.toAgents).toEqual([])
        })

        it('makes a Success without phase a 500', async () => {
            states.store(epicTestProcessingTestState(1, 1, { current: epicTestProcessingTestCurrent(4) }))
            client.answer = replyOk({ testId: 4 })

            expect(await statusOf(() => service.abort(4)))
                .toEqual({ status: 500, message: 'The agent of test setup 1 sent a reply that the BFF cannot read' })
        })

        describe('the read of the setup of a test that no kept state runs', () => {

            beforeEach(() => {
                states.store(epicTestProcessingTestState(1))
            })

            it('answers 503 when the DB agent does not reply within 10 s, and drops the pending request', async () => {
                client.db = () => undefined
                const result = asUser(() => service.abort(4))
                result.catch(() => undefined)

                await vi.advanceTimersByTimeAsync(9_999)
                expect(client.pending).toBe(1)
                await vi.advanceTimersByTimeAsync(1)

                await expect(result).rejects
                    .toThrow('The DB agent does not answer: the test setup of test 4 cannot be found. Try again later')
                await expect(result).rejects.toMatchObject({ status: 503 })
                expect(client.pending).toBe(0)
                expect(client.toAgents).toEqual([])
            })

            it('answers 503 when the DB agent does not reply to the read of the setup configuration', async () => {
                client.db = (request) => (request.type === 'GetAllSvtTests' ? dbOf(request) : undefined)

                expect(await statusOf(() => service.abort(4))).toEqual({
                    status: 503,
                    message: 'The DB agent does not answer: the test setup of test 4 cannot be found. Try again later',
                })
            })

            it('makes a refusal of the DB agent its HTTP error, as the other routes of the DB agent do', async () => {
                client.db = (request) => dbReply(request.type, null, 'BadRequest', 'filter.ids must be an array')

                expect(await statusOf(() => service.abort(4))).toEqual({ status: 400, message: '[-1]: filter.ids must be an array' })
                expect(client.toAgents).toEqual([])
            })

            it('makes a test whose setup configuration the DB does not have a 500', async () => {
                client.db = (request) => (request.type === 'GetAllSvtTestSetupConfigs'
                    ? dbReply(request.type, { items: [] })
                    : dbOf(request))

                expect(await statusOf(() => service.abort(4)))
                    .toEqual({ status: 500, message: 'The DB agent has no test setup configuration 2 of test 4' })
            })

        })

    })

    describe('the stream', () => {

        let events: MessageEvent[]
        let subscription: Subscription

        function open(): void {
            events = []
            subscription = service.events().subscribe({ next: (event) => events.push(event) })
        }

        function datas(): EpicTestProcessingSetupState[] {
            return events.filter((event) => event.type === undefined).map((event) => event.data as EpicTestProcessingSetupState)
        }

        /** The data of the events `supervisor` (#488). */
        function supervisorDatas(): EpicSupervisorStateReceived[] {
            return events.filter((event) => event.type === 'supervisor').map((event) => event.data as EpicSupervisorStateReceived)
        }

        function supervisorObserved(): boolean {
            return (supervisor as unknown as { receivedSubject: { observed: boolean } }).receivedSubject.observed
        }

        afterEach(() => {
            subscription?.unsubscribe()
        })

        it('starts with one event for every setup that the BFF knows, sorted by the setup id, without asking an agent', () => {
            const two = epicTestProcessingTestState(2)
            states.store(two)
            vi.advanceTimersByTime(16_000)
            const one = epicTestProcessingTestState(1)
            states.store(one)
            vi.advanceTimersByTime(4_000)

            open()

            expect(events).toEqual([
                { data: { testSetupId: 1, online: true, receivedAt: '2026-12-12T14:00:16.000Z', state: one } },
                { data: { testSetupId: 2, online: false, receivedAt: '2026-12-12T14:00:00.000Z', state: two } },
            ])
            expect(client.sent).toEqual([])
        })

        it('starts with no event when the BFF knows no setup', () => {
            open()

            expect(events).toEqual([])
        })

        it('sends every state of every setup as it comes', () => {
            open()

            states.store(epicTestProcessingTestState(1, 1))
            states.store(epicTestProcessingTestState(2, 1))
            vi.advanceTimersByTime(5_000)
            states.store(epicTestProcessingTestState(1, 2, { current: epicTestProcessingTestCurrent(4) }))
            states.store(epicTestProcessingTestState(1, 1))

            expect(datas().map((data) => [data.testSetupId, data.online, data.state?.seq, data.receivedAt])).toEqual([
                [1, true, 1, '2026-12-12T14:00:00.000Z'],
                [2, true, 1, '2026-12-12T14:00:00.000Z'],
                [1, true, 2, '2026-12-12T14:00:05.000Z'],
            ])
            expect(datas()[2].state?.current?.testId).toBe(4)
        })

        it('sends one online: false with the last state when 15 s pass without a state of a setup', () => {
            const state = epicTestProcessingTestState(1)
            states.store(state)
            vi.advanceTimersByTime(10_000)
            open()

            vi.advanceTimersByTime(4_999)
            expect(datas()).toHaveLength(1)
            vi.advanceTimersByTime(1)
            vi.advanceTimersByTime(60_000)

            expect(datas()).toEqual([
                { testSetupId: 1, online: true, receivedAt: '2026-12-12T14:00:00.000Z', state },
                { testSetupId: 1, online: false, receivedAt: '2026-12-12T14:00:00.000Z', state },
            ])
        })

        it('keeps a timer per setup: the states of setup 2 do not keep setup 1 online', () => {
            open()
            states.store(epicTestProcessingTestState(1, 1))
            for (let seq = 1; seq <= 6; seq++) {
                states.store(epicTestProcessingTestState(2, seq))
                vi.advanceTimersByTime(5_000)
            }

            expect(datas().map((data) => [data.testSetupId, data.online])).toEqual([
                [1, true],
                [2, true],
                [2, true],
                [2, true],
                [1, false],
                [2, true],
                [2, true],
                [2, true],
            ])
        })

        it('sends no online: false while the states of a setup keep coming, and online again after the next one', () => {
            open()
            for (let seq = 1; seq <= 6; seq++) {
                states.store(epicTestProcessingTestState(1, seq))
                vi.advanceTimersByTime(5_000)
            }
            vi.advanceTimersByTime(15_000)
            states.store(epicTestProcessingTestState(1, 7))

            expect(datas().map((data) => data.online)).toEqual([true, true, true, true, true, true, false, true])
        })

        it('sends no online: false for a setup that was offline when the stream opened', () => {
            states.store(epicTestProcessingTestState(1))
            vi.advanceTimersByTime(20_000)
            open()

            vi.advanceTimersByTime(60_000)

            expect(datas().map((data) => data.online)).toEqual([false])
        })

        it('sends a ping with its time every 15 s: data, so that the browser dispatches it', () => {
            open()

            vi.advanceTimersByTime(45_000)

            expect(events.filter((event) => event.type === 'ping')).toEqual([
                { type: 'ping', data: { at: '2026-12-12T14:00:15.000Z' } },
                { type: 'ping', data: { at: '2026-12-12T14:00:30.000Z' } },
                { type: 'ping', data: { at: '2026-12-12T14:00:45.000Z' } },
            ])
        })

        it('serves many streams at once; one that ends leaves the others running', () => {
            const streams = [1, 2, 3].map(() => {
                const received: MessageEvent[] = []
                const stream = service.events().subscribe({ next: (event) => received.push(event) })
                return { received, stream }
            })
            const seqs = (received: MessageEvent[]) => received
                .filter((event) => event.type === undefined)
                .map((event) => (event.data as EpicTestProcessingSetupState).state?.seq ?? null)

            states.store(epicTestProcessingTestState(1, 1))
            streams[0].stream.unsubscribe()
            states.store(epicTestProcessingTestState(2, 7))
            vi.advanceTimersByTime(15_000)

            expect(streams.map(({ received }) => seqs(received))).toEqual([[1], [1, 7, 1, 7], [1, 7, 1, 7]])
            const internals = states as unknown as { receivedSubject: { observed: boolean } }
            expect(internals.receivedSubject.observed).toBe(true)

            streams.forEach(({ stream }) => stream.unsubscribe())

            expect(internals.receivedSubject.observed).toBe(false)
            expect(vi.getTimerCount()).toBe(0)
        })

        it('holds nothing once the client goes: no timer, no subscription of the states', () => {
            states.store(epicTestProcessingTestState(1))
            states.store(epicTestProcessingTestState(2))
            open()
            expect(vi.getTimerCount()).toBe(3)

            subscription.unsubscribe()
            states.store(epicTestProcessingTestState(1, 2))
            vi.advanceTimersByTime(60_000)

            expect(vi.getTimerCount()).toBe(0)
            expect((states as unknown as { receivedSubject: { observed: boolean } }).receivedSubject.observed).toBe(false)
            expect(events).toHaveLength(2)
        })

        describe('the state of the Supervisor (#488)', () => {

            it('sends the kept state of the Supervisor after the first events of the setups, as the event supervisor', () => {
                const two = epicTestProcessingTestState(2)
                const one = epicTestProcessingTestState(1)
                states.store(two)
                states.store(one)
                const kept = epicSupervisorTestState(7)
                supervisor.store(kept)
                vi.advanceTimersByTime(4_000)

                open()

                expect(events).toEqual([
                    { data: { testSetupId: 1, online: true, receivedAt: '2026-12-12T14:00:00.000Z', state: one } },
                    { data: { testSetupId: 2, online: true, receivedAt: '2026-12-12T14:00:00.000Z', state: two } },
                    { type: 'supervisor', data: { online: true, receivedAt: '2026-12-12T14:00:00.000Z', state: kept } },
                ])
                expect(client.sent).toEqual([])
            })

            it('sends the kept state of the Supervisor first when the BFF knows no setup, and nothing when it has none', () => {
                open()
                expect(events).toEqual([])
                subscription.unsubscribe()

                const kept = epicSupervisorTestState(1)
                supervisor.store(kept)
                vi.advanceTimersByTime(20_000)
                open()

                expect(events).toEqual([
                    { type: 'supervisor', data: { online: false, receivedAt: '2026-12-12T14:00:00.000Z', state: kept } },
                ])
            })

            it('sends every state of the Supervisor as it comes, between the states of the setups', () => {
                open()

                states.store(epicTestProcessingTestState(1, 1))
                supervisor.store(epicSupervisorTestState(1))
                vi.advanceTimersByTime(5_000)
                const queued = epicSupervisorTestState(2, { queue: { readAt: '2026-12-13T08:00:05.000Z', waiting: 3 } })
                supervisor.store(queued)
                states.store(epicTestProcessingTestState(1, 2))
                supervisor.store(epicSupervisorTestState(1))

                expect(events.map((event) => [event.type ?? 'setup', (event.data as { state: { seq: number } }).state.seq])).toEqual([
                    ['setup', 1],
                    ['supervisor', 1],
                    ['supervisor', 2],
                    ['setup', 2],
                ])
                expect(supervisorDatas()[1]).toEqual({ online: true, receivedAt: '2026-12-12T14:00:05.000Z', state: queued })
            })

            it('sends one supervisor with online: false and the last state after 15 s without a state of the Supervisor', () => {
                const state = epicSupervisorTestState(3)
                supervisor.store(state)
                vi.advanceTimersByTime(10_000)
                open()

                vi.advanceTimersByTime(4_999)
                expect(supervisorDatas()).toHaveLength(1)
                vi.advanceTimersByTime(1)
                vi.advanceTimersByTime(60_000)

                expect(supervisorDatas()).toEqual([
                    { online: true, receivedAt: '2026-12-12T14:00:00.000Z', state },
                    { online: false, receivedAt: '2026-12-12T14:00:00.000Z', state },
                ])
            })

            it('leaves the events of the setups and the ping as they were', () => {
                const setupState = epicTestProcessingTestState(1)
                const receivedAt = '2026-12-12T14:00:00.000Z'
                states.store(setupState)
                supervisor.store(epicSupervisorTestState(1))
                open()

                vi.advanceTimersByTime(30_000)

                // Both timers end at 15 s: the offline event of the setup comes first, as without the Supervisor.
                expect(events.filter((event) => event.type !== 'supervisor')).toEqual([
                    { data: { testSetupId: 1, online: true, receivedAt, state: setupState } },
                    { data: { testSetupId: 1, online: false, receivedAt, state: setupState } },
                    { type: 'ping', data: { at: '2026-12-12T14:00:15.000Z' } },
                    { type: 'ping', data: { at: '2026-12-12T14:00:30.000Z' } },
                ])
                expect(supervisorDatas().map((data) => data.online)).toEqual([true, false])
            })

            it('holds nothing of the Supervisor once the client goes: no timer, no subscription of its states', () => {
                supervisor.store(epicSupervisorTestState(1))
                open()
                expect(supervisorObserved()).toBe(true)
                expect(vi.getTimerCount()).toBe(2)

                subscription.unsubscribe()
                supervisor.store(epicSupervisorTestState(2))
                vi.advanceTimersByTime(60_000)

                expect(supervisorObserved()).toBe(false)
                expect(vi.getTimerCount()).toBe(0)
                expect(supervisorDatas()).toHaveLength(1)
            })

        })

        it('ends when the module stops, and never errors', async () => {
            let ended = false
            let failed = false
            states.store(epicTestProcessingTestState(1))
            service.events().subscribe({ complete: () => (ended = true), error: () => (failed = true) })

            await states.onModuleDestroy()

            expect(ended).toBe(true)
            expect(failed).toBe(false)
            expect(vi.getTimerCount()).toBe(0)
        })

    })

})
