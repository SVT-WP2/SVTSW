// @vitest-environment node
import { HttpException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { ClientKafka } from '@nestjs/microservices'
import { Observable } from 'rxjs'
import { EpicSupervisorReplyStatus, EpicSupervisorTestOutcome } from 'svt-ts-types'
import { SvtKafkaHeader } from 'svt-ts-types/kafka'

import { EpicKafkaRecord, EpicRequestContext } from '../../../common'
import { EPIC_SUPERVISOR_SETTINGS, EpicSupervisorSettings } from '../models'
import { epicSupervisorTestReply, epicSupervisorTestResult, epicSupervisorTestState } from '../testing'

import { EpicSupervisorKafkaService } from './epic-supervisor-kafka.service'
import { EpicSupervisorStateService } from './epic-supervisor-state.service'
import { EpicSupervisorService } from './epic-supervisor.service'


type SentRequest = {
    topic: string
    type: string
    data: Record<string, any>
    headers: Record<string, string> | undefined
}

const SUPERVISOR_TOPIC = 'svt.supervisor.request'

/**
 * A `ClientKafka` as the module uses it: `send` records the request, and `answer` decides the reply of each one
 * (`undefined`: no reply, as when no Supervisor runs). `pending` counts the requests that still wait: an
 * unsubscription (the end of a wait) removes one, as NestJS removes it from its routing map.
 */
class FakeSupervisorClient {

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

describe('EpicSupervisorService', () => {

    const USER_ID = 2
    const settings: EpicSupervisorSettings = { ...EPIC_SUPERVISOR_SETTINGS }
    let client: FakeSupervisorClient
    let states: EpicSupervisorStateService
    let service: EpicSupervisorService

    /** Runs `call` as the logged-in user `USER_ID`, as the guard leaves a request. */
    function asUser<T>(call: () => Promise<T>): Promise<T> {
        return EpicRequestContext.run(() => {
            EpicRequestContext.setUserId(USER_ID)
            return call()
        })
    }

    /** Runs `call` and lets the fake reply and the waits pass. */
    async function settle<T>(call: () => Promise<T>, ms = 0): Promise<T> {
        const result = asUser(call)
        result.catch(() => undefined)
        await vi.advanceTimersByTimeAsync(Math.max(ms, 50))
        return result
    }

    function replyOk(data: Record<string, unknown>): (request: SentRequest) => unknown {
        return (request) => epicSupervisorTestReply(request.type, EpicSupervisorReplyStatus.Success, data)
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
        vi.useFakeTimers({ now: new Date('2026-12-13T14:00:00.000Z') })
        client = new FakeSupervisorClient()
        const kafka = new EpicSupervisorKafkaService(client as unknown as ClientKafka)
        kafka.onModuleInit()
        states = new EpicSupervisorStateService({ get: () => undefined } as unknown as ConfigService, settings)
        service = new EpicSupervisorService(kafka, states, settings)
    })

    afterEach(async () => {
        await states.onModuleDestroy()
        vi.useRealTimers()
    })

    it('subscribes the Kafka client to the replies of the Supervisor', () => {
        expect(client.subscribed).toEqual([SUPERVISOR_TOPIC])
    })

    describe('GET state', () => {

        it('answers a state that arrived in the last 15 s without asking the Supervisor', async () => {
            const state = epicSupervisorTestState(4)
            states.store(state)
            vi.advanceTimersByTime(14_000)

            const answer = await settle(() => service.getState())

            expect(answer).toEqual({ online: true, receivedAt: '2026-12-13T14:00:00.000Z', state })
            expect(Object.keys(answer)).toEqual(['online', 'receivedAt', 'state'])
            expect(client.sent).toEqual([])
        })

        it('asks the Supervisor with GetState when the last state is older, and keeps its reply like a state event', async () => {
            const kept = epicSupervisorTestState(4)
            states.store(kept)
            vi.advanceTimersByTime(20_000)
            // The reply as the Supervisor makes it: the seq of its last event, and sentAt of the moment of the reply.
            const fresh = { ...kept, sentAt: '2026-12-13T14:00:20.005Z' }
            client.answer = replyOk({ state: fresh })

            const answer = await settle(() => service.getState())

            expect(client.sent).toEqual([{
                topic: SUPERVISOR_TOPIC,
                type: 'GetState',
                data: {},
                headers: { [SvtKafkaHeader.UserId]: String(USER_ID) },
            }])
            expect(answer).toEqual({ online: true, receivedAt: '2026-12-13T14:00:20.010Z', state: fresh })
            expect(states.isOnline()).toBe(true)
        })

        it('says online: false with the last state when no reply came within 3 s, and drops the pending request', async () => {
            const old = epicSupervisorTestState(4)
            states.store(old)
            vi.advanceTimersByTime(20_000)

            const result = asUser(() => service.getState())
            await vi.advanceTimersByTimeAsync(2_999)
            expect(client.pending).toBe(1)
            await vi.advanceTimersByTimeAsync(1)

            expect(await result).toEqual({ online: false, receivedAt: '2026-12-13T14:00:00.000Z', state: old })
            expect(client.pending).toBe(0)
        })

        it('says online: false with no state when the BFF never had one', async () => {
            const result = asUser(() => service.getState())
            await vi.advanceTimersByTimeAsync(3_000)

            expect(await result).toEqual({ online: false, receivedAt: null, state: null })
            expect(client.sent.map((request) => request.type)).toEqual(['GetState'])
        })

        it('makes a reply without a readable state a 500', async () => {
            client.answer = replyOk({ state: { seq: 1 } })

            expect(await statusOf(() => service.getState()))
                .toEqual({ status: 500, message: 'The Supervisor sent a reply that the BFF cannot read' })
        })

        it('passes a refusal of the Supervisor on', async () => {
            client.answer = (request) => epicSupervisorTestReply(request.type, EpicSupervisorReplyStatus.UnexpectedError, null, 'Boom')

            expect(await statusOf(() => service.getState())).toEqual({ status: 500, message: 'Boom' })
        })

    })

    describe.each([
        ['run', 'RunTests', 15_000],
        ['cancel', 'CancelTests', 30_000],
    ] as const)('POST tests/%s', (route, type, waitMs) => {

        const call = (testIds: number[]) => () => service[route](testIds)
        const ENDED = 'Test 5 has ended (SUCCESS): a test runs once; create a new test to run it again'
        const NOT_IN_DB = 'Test 999 is not in the database: check the id of the test'
        const ITEMS = route === 'run'
            ? [
                epicSupervisorTestResult(4, EpicSupervisorTestOutcome.Queued, 1),
                epicSupervisorTestResult(5, EpicSupervisorTestOutcome.Refused, 2, ENDED),
                epicSupervisorTestResult(999, EpicSupervisorTestOutcome.Refused, null, NOT_IN_DB),
            ]
            : [
                epicSupervisorTestResult(4, EpicSupervisorTestOutcome.Cancelled, 1),
                epicSupervisorTestResult(5, EpicSupervisorTestOutcome.Aborting, 2),
                epicSupervisorTestResult(999, EpicSupervisorTestOutcome.Refused, null, NOT_IN_DB),
            ]

        beforeEach(() => {
            states.store(epicSupervisorTestState(1))
        })

        it(`sends ${type} with the ids and the user, and passes the items of the Supervisor on as they are`, async () => {
            const items = ITEMS.map((item) => ({ ...item }))
            client.answer = replyOk({ items })

            const answer = await settle(call([4, 5, 999]))

            expect(client.sent).toEqual([{
                topic: SUPERVISOR_TOPIC,
                type,
                data: { testIds: [4, 5, 999] },
                headers: { [SvtKafkaHeader.UserId]: String(USER_ID) },
            }])
            expect(answer).toEqual({ items: ITEMS })
            expect(answer.items).toBe(items)
            expect(Object.keys(answer)).toEqual(['items'])
            expect(answer.items.map((item) => Object.keys(item))).toEqual(ITEMS.map(() => ['testId', 'outcome', 'testSetupId', 'message']))
        })

        it('passes an item on with a key that the BFF does not know, unchanged', async () => {
            const item = { ...ITEMS[0], hint: 'later' }
            client.answer = replyOk({ items: [item] })

            const answer = await settle(call([4]))

            expect(answer.items).toEqual([item])
        })

        it('answers 503 at once and sends nothing while no state of the Supervisor arrived in the last 15 s', async () => {
            vi.advanceTimersByTime(15_000)

            const result = asUser(call([4]))
            result.catch(() => undefined)
            await vi.advanceTimersByTimeAsync(0)

            await expect(result).rejects.toThrow('The Supervisor does not run: tests cannot be queued or cancelled now')
            await expect(result).rejects.toMatchObject({ status: 503 })
            expect(client.sent).toEqual([])
        })

        it('answers 503 at once when the BFF never saw the Supervisor', async () => {
            const fresh = new EpicSupervisorService(
                new EpicSupervisorKafkaService(client as unknown as ClientKafka),
                new EpicSupervisorStateService({ get: () => undefined } as unknown as ConfigService, settings),
                settings,
            )

            expect(await statusOf(() => fresh[route]([4])))
                .toEqual({ status: 503, message: 'The Supervisor does not run: tests cannot be queued or cancelled now' })
            expect(client.sent).toEqual([])
        })

        it.each([
            [EpicSupervisorReplyStatus.BadRequest, 400],
            [EpicSupervisorReplyStatus.Unauthorized, 403],
            [EpicSupervisorReplyStatus.Forbidden, 403],
            [EpicSupervisorReplyStatus.NotFound, 404],
            [EpicSupervisorReplyStatus.Conflict, 409],
            [EpicSupervisorReplyStatus.Locked, 423],
            [EpicSupervisorReplyStatus.UnexpectedError, 500],
            [EpicSupervisorReplyStatus.Unavailable, 503],
        ])('passes the refusal %s of the whole request on as %i with the text of the Supervisor', async (status, code) => {
            const text = `The Supervisor says ${status}: do something else`
            client.answer = (request) => epicSupervisorTestReply(request.type, status, null, text)

            expect(await statusOf(call([4]))).toEqual({ status: code, message: text })
        })

        it(`answers 503 when the Supervisor does not reply within ${waitMs / 1000} s, and drops the pending request`, async () => {
            const result = asUser(call([4]))
            result.catch(() => undefined)

            await vi.advanceTimersByTimeAsync(waitMs - 1)
            expect(client.pending).toBe(1)
            await vi.advanceTimersByTimeAsync(1)

            await expect(result).rejects.toThrow('The Supervisor does not answer')
            await expect(result).rejects.toMatchObject({ status: 503 })
            expect(client.pending).toBe(0)
        })

        it.each([
            ['no items', {}],
            ['items that are no list', { items: 'queued' }],
            ['an item without a testId', { items: [{ outcome: 'queued', testSetupId: 1, message: null }] }],
        ])('makes a Success with %s a 500', async (_name, data) => {
            client.answer = replyOk(data)

            expect(await statusOf(call([4]))).toEqual({ status: 500, message: 'The Supervisor sent a reply that the BFF cannot read' })
        })

    })

})
