// @vitest-environment node
import { Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { ConsumerRunConfig, ConsumerSubscribeTopics, Kafka } from 'kafkajs'
import { Subscription } from 'rxjs'
import { EpicSupervisorSetupPhase, EpicSupervisorStateReceived } from 'svt-ts-types'
import { MockInstance } from 'vitest'

import { EPIC_SUPERVISOR_SETTINGS } from '../models'
import { EPIC_SUPERVISOR_TEST_STARTED_AT, epicSupervisorTestSetup, epicSupervisorTestState } from '../testing'

import { EpicSupervisorStateService, isOlderEpicSupervisorState, readEpicSupervisorState } from './epic-supervisor-state.service'


/** A kafkajs consumer as far as the service uses it. */
class FakeConsumer {

    readonly events = { CRASH: 'consumer.crash' }
    readonly listeners = new Map<string, (event: { payload: { error: Error; restart: boolean } }) => void>()
    readonly connect = vi.fn(() => (this.fail ? Promise.reject(new Error('Connection refused')) : Promise.resolve()))
    readonly subscribe = vi.fn((topics: ConsumerSubscribeTopics) => Promise.resolve(topics && undefined))
    readonly run = vi.fn((config: ConsumerRunConfig) => {
        this.config = config
        return Promise.resolve()
    })
    readonly disconnect = vi.fn(() => Promise.resolve())
    config: ConsumerRunConfig | null = null

    constructor(readonly groupId: string, private readonly fail: boolean) {
    }

    on(event: string, listener: (event: { payload: { error: Error; restart: boolean } }) => void): void {
        this.listeners.set(event, listener)
    }

    /** A record of the state topic, as kafkajs gives it to `eachMessage`. */
    deliver(value: string, key = 'supervisor'): Promise<void> {
        const message = { value: Buffer.from(value), key: Buffer.from(key), offset: '5' }
        return this.config.eachMessage({ message } as never)
    }

    crash(restart: boolean): void {
        this.listeners.get(this.events.CRASH)({ payload: { error: new Error('The broker went away'), restart } })
    }

}

class TestStateService extends EpicSupervisorStateService {

    readonly consumers: FakeConsumer[] = []
    failingStarts = 0

    protected override createKafka(): Kafka {
        return {
            consumer: ({ groupId }: { groupId: string }) => {
                const consumer = new FakeConsumer(groupId, this.failingStarts > 0)
                this.failingStarts--
                this.consumers.push(consumer)
                return consumer
            },
        } as unknown as Kafka
    }

}

function stateEvent(seq = 1): string {
    return JSON.stringify({ type: 'SupervisorState', data: { state: epicSupervisorTestState(seq) } })
}

/** The start of a later run of the Supervisor (a restart, or a standby instance that took over). */
const LATER_RUN = '2026-12-13T09:00:00.000Z'
/** The start of an earlier run (the instance that stops, or that is active again). */
const EARLIER_RUN = '2026-12-13T07:00:00.000Z'

describe('readEpicSupervisorState', () => {

    it('takes a whole state document as it is', () => {
        const state = epicSupervisorTestState(3)

        expect(readEpicSupervisorState(state)).toBe(state)
        expect(readEpicSupervisorState({ ...state, seq: 0 })).not.toBeNull()
    })

    it.each([
        ['null', null],
        ['a text', 'state'],
        ['no seq', { ...epicSupervisorTestState(), seq: undefined }],
        ['a text seq', { ...epicSupervisorTestState(), seq: '1' }],
        ['a fraction seq', { ...epicSupervisorTestState(), seq: 1.5 }],
        ['no sentAt', { ...epicSupervisorTestState(), sentAt: undefined }],
        ['a sentAt that is no time', { ...epicSupervisorTestState(), sentAt: 'now' }],
        ['no supervisor', { ...epicSupervisorTestState(), supervisor: null }],
        ['a supervisor that is a text', { ...epicSupervisorTestState(), supervisor: 'local' }],
        ['no startedAt', { ...epicSupervisorTestState(), supervisor: { version: 'local' } }],
        ['a startedAt that is no time', { ...epicSupervisorTestState(), supervisor: { version: 'local', startedAt: 'today' } }],
    ])('reads nothing from %s', (_name, value) => {
        expect(readEpicSupervisorState(value)).toBeNull()
    })

})

describe('isOlderEpicSupervisorState', () => {

    it('within a run: a lower seq, or the same seq with an earlier sentAt', () => {
        const kept = epicSupervisorTestState(5)
        const later = new Date(Date.parse(kept.sentAt) + 1_000).toISOString()

        expect(isOlderEpicSupervisorState(epicSupervisorTestState(4), kept, true)).toBe(true)
        expect(isOlderEpicSupervisorState(epicSupervisorTestState(4), kept, false)).toBe(true)
        expect(isOlderEpicSupervisorState(epicSupervisorTestState(6), kept, true)).toBe(false)
        expect(isOlderEpicSupervisorState(epicSupervisorTestState(5), { ...kept, sentAt: later }, true)).toBe(true)
        expect(isOlderEpicSupervisorState({ ...kept, sentAt: later }, kept, true)).toBe(false)
    })

    it('a later run is newer, whatever its seq', () => {
        expect(isOlderEpicSupervisorState(epicSupervisorTestState(1, {}, LATER_RUN), epicSupervisorTestState(80), true)).toBe(false)
    })

    it('an earlier run is older while the kept run is online, and newer once it has sent nothing for 15 s', () => {
        const last = epicSupervisorTestState(90, {}, EARLIER_RUN)
        const kept = epicSupervisorTestState(2)

        expect(isOlderEpicSupervisorState(last, kept, true)).toBe(true)
        expect(isOlderEpicSupervisorState(last, kept, false)).toBe(false)
    })

    it('knows the run by the time, not by the text of startedAt', () => {
        const kept = epicSupervisorTestState(5)
        const sameRun = epicSupervisorTestState(4, {}, '2026-12-13T08:00:00Z')

        expect(isOlderEpicSupervisorState(sameRun, kept, true)).toBe(true)
    })

})

describe('EpicSupervisorStateService', () => {

    const settings = { ...EPIC_SUPERVISOR_SETTINGS, consumerRetryMs: 1_000 }
    let service: TestStateService
    let logger: { warn: MockInstance<Logger['warn']>; log: MockInstance<Logger['log']> }

    beforeEach(() => {
        vi.useFakeTimers({ now: new Date('2026-12-13T14:00:00.000Z') })
        logger = {
            warn: vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined),
            log: vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined),
        }
        vi.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined)
        service = new TestStateService({ get: () => undefined } as unknown as ConfigService, settings)
    })

    afterEach(async () => {
        await service.onModuleDestroy()
        vi.useRealTimers()
        vi.restoreAllMocks()
    })

    describe('the kept state', () => {

        it('knows nothing before the first state', () => {
            expect(service.stateReceived()).toEqual({ online: false, receivedAt: null, state: null })
            expect(service.isOnline()).toBe(false)
        })

        it('keeps the state with the time it arrived, online for 15 s, then not, and keeps the last state', () => {
            const state = epicSupervisorTestState(1)
            vi.advanceTimersByTime(1_000)
            service.store(state)

            expect(service.stateReceived()).toEqual({ online: true, receivedAt: '2026-12-13T14:00:01.000Z', state })
            vi.advanceTimersByTime(14_999)
            expect(service.isOnline()).toBe(true)
            vi.advanceTimersByTime(1)
            expect(service.isOnline()).toBe(false)
            expect(service.stateReceived()).toEqual({ online: false, receivedAt: '2026-12-13T14:00:01.000Z', state })
        })

        it('replaces the state with a newer one of the same run', () => {
            service.store(epicSupervisorTestState(5))
            const newer = epicSupervisorTestState(6, { queue: { readAt: EPIC_SUPERVISOR_TEST_STARTED_AT, waiting: 3 } })

            expect(service.store(newer)).not.toBeNull()
            expect(service.stateReceived().state).toBe(newer)
        })

        it('keeps no state of the same run with a lower seq (a reply of GetState that an event overtook)', () => {
            const event = epicSupervisorTestState(5)
            service.store(event)

            expect(service.store(epicSupervisorTestState(4))).toBeNull()
            expect(service.stateReceived().state).toBe(event)
            expect(service.store(epicSupervisorTestState(5))).not.toBeNull()
        })

        it('keeps no event with the seq of the kept reply of GetState, which was made after it (the reply came first)', () => {
            const event = epicSupervisorTestState(5)
            const reply = { ...event, sentAt: new Date(Date.parse(event.sentAt) + 2_000).toISOString() }

            service.store(reply)

            expect(service.store(event)).toBeNull()
            expect(service.stateReceived().state).toBe(reply)
            expect(service.store(epicSupervisorTestState(6))).not.toBeNull()
        })

        it('takes the state of a new run of the Supervisor, whatever its seq (a restart, a hand-over)', () => {
            service.store(epicSupervisorTestState(50))
            const newRun = epicSupervisorTestState(1, {}, LATER_RUN)

            expect(service.store(newRun)).not.toBeNull()
            expect(service.stateReceived().state).toBe(newRun)
        })

        it('drops the last event of a stopping Supervisor that comes after the first events of the one that took over', () => {
            service.store(epicSupervisorTestState(1, {}, LATER_RUN))
            const taken = epicSupervisorTestState(2, {}, LATER_RUN)
            service.store(taken)

            expect(service.store(epicSupervisorTestState(90))).toBeNull()
            vi.advanceTimersByTime(14_999)
            expect(service.store(epicSupervisorTestState(91))).toBeNull()
            expect(service.stateReceived().state).toBe(taken)
        })

        it('takes an earlier run again once the kept run has sent nothing for 15 s (it is the active one again)', () => {
            service.store(epicSupervisorTestState(3, {}, LATER_RUN))
            vi.advanceTimersByTime(15_000)
            const back = epicSupervisorTestState(120)

            expect(service.store(back)).not.toBeNull()
            expect(service.stateReceived()).toEqual({ online: true, receivedAt: '2026-12-13T14:00:15.000Z', state: back })
            // From then on the earlier run is the kept one: the later run is newer again.
            expect(service.store(epicSupervisorTestState(4, {}, LATER_RUN))).not.toBeNull()
        })

        it('gives every state that it keeps to received$, as online', () => {
            const received: EpicSupervisorStateReceived[] = []
            service.received$.subscribe((item) => received.push(item))

            service.store(epicSupervisorTestState(2))
            service.store(epicSupervisorTestState(1))
            service.store(epicSupervisorTestState(3))

            expect(received.map((item) => [item.online, item.state.seq])).toEqual([[true, 2], [true, 3]])
        })

        it('reads a record of the state topic, and logs and drops one that cannot be read', () => {
            const record = (value: string | null, offset: string) => ({
                value: value === null ? null : Buffer.from(value),
                key: Buffer.from('supervisor'),
                offset,
            })

            expect(service.receive(record(stateEvent(1), '1'))?.state.seq).toBe(1)
            expect(service.receive(record('not json', '2'))).toBeNull()
            expect(service.receive(record('{"type":"TestSetupState","data":{"state":{}}}', '3'))).toBeNull()
            expect(service.receive(record(JSON.stringify({ type: 'SupervisorState', data: { state: { seq: 2 } } }), '4'))).toBeNull()
            expect(service.receive(record(JSON.stringify({ type: 'SupervisorState' }), '5'))).toBeNull()
            expect(service.receive(record(null, '6'))).toBeNull()

            expect(logger.warn).toHaveBeenCalledTimes(5)
            expect(logger.warn.mock.calls[0][0]).toBe(
                'A record of svt.supervisor.state at offset 2 (key supervisor) is no state event of the contract: dropped',
            )
            expect(service.stateReceived().state?.seq).toBe(1)
        })

    })

    describe('the consumer', () => {

        it('starts in the background, in a new group with no stored offsets, from the end of the topic', async () => {
            service.onModuleInit()
            await vi.advanceTimersByTimeAsync(0)

            const [consumer] = service.consumers
            expect(consumer.groupId).toMatch(/^epic-ui\.supervisor-state\.[0-9a-f]{8}$/)
            expect(consumer.groupId).toBe(service.consumerGroupId)
            expect(consumer.subscribe).toHaveBeenCalledWith({ topics: ['svt.supervisor.state'], fromBeginning: false })
            expect(consumer.config?.autoCommit).toBe(false)

            await consumer.deliver(stateEvent(3))

            expect(service.stateReceived().state?.seq).toBe(3)
        })

        it('makes a new group at every start of the BFF', () => {
            const other = new TestStateService({ get: () => undefined } as unknown as ConfigService, settings)

            expect(other.consumerGroupId).not.toBe(service.consumerGroupId)
        })

        it('tries again after a start that failed, and says so once', async () => {
            service.failingStarts = 2
            service.onModuleInit()
            await vi.advanceTimersByTimeAsync(0)

            expect(service.consumers).toHaveLength(1)
            expect(service.consumers[0].disconnect).toHaveBeenCalled()
            await vi.advanceTimersByTimeAsync(1_000)
            expect(service.consumers).toHaveLength(2)
            await vi.advanceTimersByTimeAsync(1_000)
            expect(service.consumers).toHaveLength(3)
            expect(service.consumers[2].run).toHaveBeenCalled()

            expect(logger.warn).toHaveBeenCalledTimes(1)
            expect(logger.warn.mock.calls[0][0])
                .toContain('The consumer of the state events of the Supervisor could not start (Connection refused)')
            expect(logger.log).toHaveBeenCalledWith('The consumer of the state events of the Supervisor runs again')
        })

        it('leaves a crash that kafkajs restarts to kafkajs, and replaces a consumer that kafkajs gave up', async () => {
            service.onModuleInit()
            await vi.advanceTimersByTimeAsync(0)

            service.consumers[0].crash(true)
            await vi.advanceTimersByTimeAsync(1_000)
            expect(service.consumers).toHaveLength(1)

            service.consumers[0].crash(false)
            await vi.advanceTimersByTimeAsync(0)
            expect(service.consumers[0].disconnect).toHaveBeenCalled()
            await vi.advanceTimersByTimeAsync(1_000)
            expect(service.consumers).toHaveLength(2)
            expect(service.consumers[1].groupId).toBe(service.consumers[0].groupId)
        })

        it('leaves its group when the module stops, and ends received$ and stopped$', async () => {
            const ends: string[] = []
            service.received$.subscribe({ complete: () => ends.push('received') })
            service.stopped$.subscribe({ next: () => ends.push('stopped'), complete: () => ends.push('stopped complete') })
            service.onModuleInit()
            await vi.advanceTimersByTimeAsync(0)

            await service.onModuleDestroy()

            expect(service.consumers[0].disconnect).toHaveBeenCalled()
            expect(ends).toEqual(['stopped', 'stopped complete', 'received'])
        })

        it('starts no consumer after the module stopped, also when a retry was due', async () => {
            service.failingStarts = 1
            service.onModuleInit()
            await vi.advanceTimersByTimeAsync(0)

            await service.onModuleDestroy()
            await vi.advanceTimersByTimeAsync(5_000)

            expect(service.consumers).toHaveLength(1)
        })

    })

    describe('stream()', () => {

        let events: EpicSupervisorStateReceived[]
        let subscription: Subscription

        function open(): void {
            events = []
            subscription = service.stream().subscribe({ next: (event) => events.push(event) })
        }

        function observed(): boolean {
            return (service as unknown as { receivedSubject: { observed: boolean } }).receivedSubject.observed
        }

        afterEach(() => {
            subscription?.unsubscribe()
        })

        it('gives nothing while the BFF has no state of the Supervisor, then every state as it comes', () => {
            open()
            expect(events).toEqual([])

            const first = epicSupervisorTestState(1)
            service.store(first)
            vi.advanceTimersByTime(5_000)
            const running = epicSupervisorTestState(2, {
                setups: [epicSupervisorTestSetup(1, { phase: EpicSupervisorSetupPhase.Running, testId: 4, waiting: 1, next: [5] })],
            })
            service.store(running)
            service.store(epicSupervisorTestState(1))

            expect(events).toEqual([
                { online: true, receivedAt: '2026-12-13T14:00:00.000Z', state: first },
                { online: true, receivedAt: '2026-12-13T14:00:05.000Z', state: running },
            ])
        })

        it('gives the kept state at once, and one online: false 15 s after it arrived when no state follows', () => {
            const state = epicSupervisorTestState(1)
            service.store(state)
            vi.advanceTimersByTime(10_000)
            open()

            expect(events).toEqual([{ online: true, receivedAt: '2026-12-13T14:00:00.000Z', state }])
            vi.advanceTimersByTime(4_999)
            expect(events).toHaveLength(1)
            vi.advanceTimersByTime(1)
            vi.advanceTimersByTime(60_000)

            expect(events).toEqual([
                { online: true, receivedAt: '2026-12-13T14:00:00.000Z', state },
                { online: false, receivedAt: '2026-12-13T14:00:00.000Z', state },
            ])
        })

        it('gives a kept state that is offline once, as offline, and no event after it', () => {
            const state = epicSupervisorTestState(1)
            service.store(state)
            vi.advanceTimersByTime(20_000)
            open()

            vi.advanceTimersByTime(60_000)

            expect(events).toEqual([{ online: false, receivedAt: '2026-12-13T14:00:00.000Z', state }])
        })

        it('sends no online: false while the states keep coming (every 5 s), and online again after the next one', () => {
            open()
            for (let seq = 1; seq <= 6; seq++) {
                service.store(epicSupervisorTestState(seq))
                vi.advanceTimersByTime(5_000)
            }
            vi.advanceTimersByTime(15_000)
            service.store(epicSupervisorTestState(7))

            expect(events.map((event) => event.online)).toEqual([true, true, true, true, true, true, false, true])
            expect(events[6].state?.seq).toBe(6)
        })

        it('holds nothing once its subscriber goes: no timer, no subscription of the states', () => {
            service.store(epicSupervisorTestState(1))
            open()
            expect(vi.getTimerCount()).toBe(1)
            expect(observed()).toBe(true)

            subscription.unsubscribe()
            service.store(epicSupervisorTestState(2))
            vi.advanceTimersByTime(60_000)

            expect(vi.getTimerCount()).toBe(0)
            expect(observed()).toBe(false)
            expect(events).toHaveLength(1)
        })

        it('ends when the module stops, never errors, and ends at once when it opens after the stop', async () => {
            let ended = false
            let failed = false
            service.store(epicSupervisorTestState(1))
            service.stream().subscribe({ complete: () => (ended = true), error: () => (failed = true) })

            await service.onModuleDestroy()

            expect(ended).toBe(true)
            expect(failed).toBe(false)
            expect(vi.getTimerCount()).toBe(0)
            const late: EpicSupervisorStateReceived[] = []
            let lateEnded = false
            service.stream().subscribe({ next: (event) => late.push(event), complete: () => (lateEnded = true) })
            expect([late, lateEnded]).toEqual([[], true])
        })

    })

})
