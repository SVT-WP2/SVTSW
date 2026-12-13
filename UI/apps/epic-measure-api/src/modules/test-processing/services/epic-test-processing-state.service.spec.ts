// @vitest-environment node
import { Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { ConsumerRunConfig, ConsumerSubscribeTopics, Kafka } from 'kafkajs'
import { EpicTestProcessingPhase } from 'svt-ts-types'
import { MockInstance } from 'vitest'

import { EPIC_TEST_PROCESSING_SETTINGS } from '../models'
import { epicTestProcessingTestCurrent, epicTestProcessingTestState } from '../testing'

import { EpicTestProcessingStateReceived, EpicTestProcessingStateService } from './epic-test-processing-state.service'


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
    deliver(value: string, key = '1'): Promise<void> {
        const message = { value: Buffer.from(value), key: Buffer.from(key), offset: '5' }
        return this.config.eachMessage({ message } as never)
    }

    crash(restart: boolean): void {
        this.listeners.get(this.events.CRASH)({ payload: { error: new Error('The broker went away'), restart } })
    }

}

class TestStateService extends EpicTestProcessingStateService {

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

function stateEvent(testSetupId: number, seq = 1): string {
    return JSON.stringify({ type: 'TestSetupState', data: { state: epicTestProcessingTestState(testSetupId, seq) } })
}

describe('EpicTestProcessingStateService', () => {

    const settings = { ...EPIC_TEST_PROCESSING_SETTINGS, consumerRetryMs: 1_000 }
    let service: TestStateService
    let logger: { warn: MockInstance<Logger['warn']>; log: MockInstance<Logger['log']> }

    beforeEach(() => {
        vi.useFakeTimers({ now: new Date('2026-12-12T14:00:00.000Z') })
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

    describe('the last state per setup', () => {

        it('keeps the last state of each setup with the time it arrived, and knows nothing of other setups', () => {
            const first = epicTestProcessingTestState(1, 1)
            const second = epicTestProcessingTestState(1, 2)
            const other = epicTestProcessingTestState(2, 9)

            service.store(first)
            vi.advanceTimersByTime(1_000)
            service.store(other)
            service.store(second)

            expect(service.setupState(1)).toEqual({ testSetupId: 1, online: true, receivedAt: '2026-12-12T14:00:01.000Z', state: second })
            expect(service.setupState(2).state).toBe(other)
            expect(service.setupState(3)).toEqual({ testSetupId: 3, online: false, receivedAt: null, state: null })
        })

        it('lists every setup that it has seen, sorted by the setup id, online or not', () => {
            service.store(epicTestProcessingTestState(10, 1))
            service.store(epicTestProcessingTestState(2, 1))
            vi.advanceTimersByTime(10_000)
            service.store(epicTestProcessingTestState(7, 1))
            vi.advanceTimersByTime(5_000)

            expect(service.setupStates().map((setup) => [setup.testSetupId, setup.online, setup.receivedAt])).toEqual([
                [2, false, '2026-12-12T14:00:00.000Z'],
                [7, true, '2026-12-12T14:00:10.000Z'],
                [10, false, '2026-12-12T14:00:00.000Z'],
            ])
            expect(service.setupStates().map((setup) => setup.state?.testSetupId)).toEqual([2, 7, 10])
        })

        it('lists nothing before the first state', () => {
            expect(service.setupStates()).toEqual([])
        })

        it('is online for 15 s after a state arrived, then not, and keeps the last state', () => {
            const state = epicTestProcessingTestState(1)
            service.store(state)

            vi.advanceTimersByTime(14_999)
            expect(service.isOnline(1)).toBe(true)

            vi.advanceTimersByTime(1)
            expect(service.isOnline(1)).toBe(false)
            expect(service.setupState(1)).toEqual({ testSetupId: 1, online: false, receivedAt: '2026-12-12T14:00:00.000Z', state })
        })

        it('replaces a state with a newer one of the same run', () => {
            service.store(epicTestProcessingTestState(1, 5))
            const newer = epicTestProcessingTestState(1, 6)

            expect(service.store(newer)).not.toBeNull()
            expect(service.setupState(1).state).toBe(newer)
        })

        it('keeps no state of the same run with a lower seq (a reply of GetState that an event overtook)', () => {
            const event = epicTestProcessingTestState(1, 5)
            service.store(event)

            expect(service.store(epicTestProcessingTestState(1, 4))).toBeNull()
            expect(service.setupState(1).state).toBe(event)
            expect(service.store(epicTestProcessingTestState(1, 5))).not.toBeNull()
        })

        it('takes the state of a new run of the agent, whatever its seq', () => {
            service.store(epicTestProcessingTestState(1, 50))
            const agent = { version: '0.1.0', startedAt: '2026-12-12T13:59:00.000Z' }
            const newRun = epicTestProcessingTestState(1, 1, { agent })

            expect(service.store(newRun)).not.toBeNull()
            expect(service.setupState(1).state).toBe(newRun)
        })

        it('keeps no event with the seq of the kept reply of GetState, which was made after it (the reply came first)', () => {
            const event = epicTestProcessingTestState(1, 5)
            const reply = epicTestProcessingTestState(1, 5, { sentAt: new Date(Date.parse(event.sentAt) + 2_000).toISOString() })

            service.store(reply)

            expect(service.store(event)).toBeNull()
            expect(service.setupState(1).state).toBe(reply)
            expect(service.store(epicTestProcessingTestState(1, 6))).not.toBeNull()
        })

        it('gives every state that it keeps to received$', () => {
            const received: EpicTestProcessingStateReceived[] = []
            service.received$.subscribe((item) => received.push(item))

            service.store(epicTestProcessingTestState(1, 2))
            service.store(epicTestProcessingTestState(1, 1))
            service.store(epicTestProcessingTestState(2, 1))

            expect(received.map((item) => [item.testSetupId, item.state.seq])).toEqual([[1, 2], [2, 1]])
        })

        it('finds the setup that runs a test in the kept states, the one received last when two do', () => {
            service.store(epicTestProcessingTestState(1, 1, { current: epicTestProcessingTestCurrent(4) }))
            const aborting = epicTestProcessingTestCurrent(5, EpicTestProcessingPhase.Aborting)
            service.store(epicTestProcessingTestState(2, 1, { current: aborting }))

            expect(service.setupRunning(4)).toBe(1)
            expect(service.setupRunning(5)).toBe(2)
            expect(service.setupRunning(6)).toBeNull()

            vi.advanceTimersByTime(1_000)
            service.store(epicTestProcessingTestState(3, 1, { current: epicTestProcessingTestCurrent(4) }))
            expect(service.setupRunning(4)).toBe(3)

            service.store(epicTestProcessingTestState(3, 2))
            expect(service.setupRunning(4)).toBe(1)
        })

        it('reads a record of the state topic, and logs and drops one that cannot be read', () => {
            expect(service.receive({ value: Buffer.from(stateEvent(1)), key: null, offset: '1' })?.state.seq).toBe(1)
            expect(service.receive({ value: Buffer.from('not json'), key: Buffer.from('1'), offset: '2' })).toBeNull()
            expect(service.receive({ value: Buffer.from('{"type":"Other","data":{}}'), key: null, offset: '3' })).toBeNull()
            for (const testSetupId of [0, -1, 1.5, '1', 2147483648, null]) {
                const state = { ...epicTestProcessingTestState(1), testSetupId }
                const value = Buffer.from(JSON.stringify({ type: 'TestSetupState', data: { state } }))
                expect(service.receive({ value, key: null, offset: '4' })).toBeNull()
            }
            const textSeq = { ...epicTestProcessingTestState(1), seq: '1' }
            const noSeq = Buffer.from(JSON.stringify({ type: 'TestSetupState', data: { state: textSeq } }))
            expect(service.receive({ value: noSeq, key: null, offset: '5' })).toBeNull()
            expect(service.receive({ value: null, key: null, offset: '6' })).toBeNull()

            expect(logger.warn).toHaveBeenCalledTimes(10)
            expect(logger.warn.mock.calls[0][0]).toBe(
                'A record of svt.test-processing-agent.state at offset 2 (key 1) is no state event of the contract: dropped',
            )
            expect(service.setupState(1).state?.seq).toBe(1)
        })

    })

    describe('the consumer', () => {

        it('starts in the background, in a new group with no stored offsets, from the end of the topic', async () => {
            service.onModuleInit()
            await vi.advanceTimersByTimeAsync(0)

            const [consumer] = service.consumers
            expect(consumer.groupId).toMatch(/^epic-ui\.test-processing-state\.[0-9a-f]{8}$/)
            expect(consumer.groupId).toBe(service.consumerGroupId)
            expect(consumer.subscribe).toHaveBeenCalledWith({ topics: ['svt.test-processing-agent.state'], fromBeginning: false })
            expect(consumer.config?.autoCommit).toBe(false)

            await consumer.deliver(stateEvent(2, 3), '2')

            expect(service.setupState(2).state?.seq).toBe(3)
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
            expect(logger.warn.mock.calls[0][0]).toContain('The consumer of the state events could not start (Connection refused)')
            expect(logger.log).toHaveBeenCalledWith('The consumer of the state events runs again')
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

})
