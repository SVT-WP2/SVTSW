// @vitest-environment node
import { Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { ConsumerRunConfig, ConsumerSubscribeTopics, Kafka } from 'kafkajs'
import { MockInstance } from 'vitest'

import { EPIC_WP_AGENT_SETTINGS } from '../models'
import { epicWpAgentTestState } from '../testing'

import { EpicWpAgentStateReceived, EpicWpAgentStateService } from './epic-wp-agent-state.service'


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
    deliver(value: string, key = 'CERN WP'): Promise<void> {
        const message = { value: Buffer.from(value), key: Buffer.from(key), offset: '5' }
        return this.config.eachMessage({ message } as never)
    }

    crash(restart: boolean): void {
        this.listeners.get(this.events.CRASH)({ payload: { error: new Error('The broker went away'), restart } })
    }

}

class TestStateService extends EpicWpAgentStateService {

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

function stateEvent(wpMachineName: string, seq = 1): string {
    return JSON.stringify({ type: 'WpMachineState', data: { state: epicWpAgentTestState(wpMachineName, seq) } })
}

describe('EpicWpAgentStateService', () => {

    const settings = { ...EPIC_WP_AGENT_SETTINGS, consumerRetryMs: 1_000 }
    let service: TestStateService
    let logger: { warn: MockInstance<Logger['warn']>; log: MockInstance<Logger['log']> }

    beforeEach(() => {
        vi.useFakeTimers({ now: new Date('2026-12-02T14:00:00.000Z') })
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

    describe('the last state per machine', () => {

        it('keeps the last state of each machine with the time it arrived, and knows nothing of other machines', () => {
            const first = epicWpAgentTestState('CERN WP', 1)
            const second = epicWpAgentTestState('CERN WP', 2)
            const other = epicWpAgentTestState('Prague WP', 9)

            service.store(first)
            vi.advanceTimersByTime(1_000)
            service.store(other)
            service.store(second)

            expect(service.machineState('CERN WP')).toEqual({ online: true, receivedAt: '2026-12-02T14:00:01.000Z', state: second })
            expect(service.machineState('Prague WP').state).toBe(other)
            expect(service.machineState('Unknown WP')).toEqual({ online: false, receivedAt: null, state: null })
        })

        it('finds a machine by its name trimmed and without case, as the agent compares it', () => {
            service.store(epicWpAgentTestState('CERN WP'))

            expect(service.isOnline(' cern wp ')).toBe(true)
        })

        it('is online for 15 s after a state arrived, then not, and keeps the last state', () => {
            const state = epicWpAgentTestState('CERN WP')
            service.store(state)

            vi.advanceTimersByTime(14_999)
            expect(service.isOnline('CERN WP')).toBe(true)

            vi.advanceTimersByTime(1)
            expect(service.isOnline('CERN WP')).toBe(false)
            expect(service.machineState('CERN WP')).toEqual({ online: false, receivedAt: '2026-12-02T14:00:00.000Z', state })
        })

        it('keeps no state of the same run with a lower seq (a reply of GetState that an event overtook)', () => {
            const event = epicWpAgentTestState('CERN WP', 5)
            const agent = { version: '0.1.0', startedAt: '2026-12-02T13:59:00.000Z', mock: true }
            const newRun = epicWpAgentTestState('CERN WP', 1, { agent })

            service.store(event)

            expect(service.store(epicWpAgentTestState('CERN WP', 4))).toBeNull()
            expect(service.machineState('CERN WP').state).toBe(event)
            expect(service.store(epicWpAgentTestState('CERN WP', 5))).not.toBeNull()
            expect(service.store(newRun)).not.toBeNull()
            expect(service.machineState('CERN WP').state).toBe(newRun)
        })

        it('keeps no event with the seq of the kept reply of GetState, which was made after it (the reply came first)', () => {
            const event = epicWpAgentTestState('CERN WP', 5)
            const reply = epicWpAgentTestState('CERN WP', 5, { sentAt: new Date(Date.parse(event.sentAt) + 2_000).toISOString() })

            service.store(reply)

            expect(service.store(event)).toBeNull()
            expect(service.machineState('CERN WP').state).toBe(reply)
            expect(service.store(epicWpAgentTestState('CERN WP', 6))).not.toBeNull()
        })

        it('gives every state that it keeps to received$', () => {
            const received: EpicWpAgentStateReceived[] = []
            service.received$.subscribe((item) => received.push(item))

            service.store(epicWpAgentTestState('CERN WP', 2))
            service.store(epicWpAgentTestState('CERN WP', 1))

            expect(received.map((item) => [item.wpMachineName, item.state.seq])).toEqual([['CERN WP', 2]])
        })

        it('reads a record of the state topic, and logs and drops one that cannot be read', () => {
            expect(service.receive({ value: Buffer.from(stateEvent('CERN WP')), key: null, offset: '1' })?.state.seq).toBe(1)
            expect(service.receive({ value: Buffer.from('not json'), key: Buffer.from('CERN WP'), offset: '2' })).toBeNull()
            expect(service.receive({ value: Buffer.from('{"type":"Other","data":{}}'), key: null, offset: '3' })).toBeNull()
            const blankName = '{"type":"WpMachineState","data":{"state":{"wpMachineName":" "}}}'
            expect(service.receive({ value: Buffer.from(blankName), key: null, offset: '4' })).toBeNull()
            expect(service.receive({ value: null, key: null, offset: '5' })).toBeNull()

            expect(logger.warn).toHaveBeenCalledTimes(4)
            expect(logger.warn.mock.calls[0][0]).toBe(
                'A record of svt.wp-agent-next.state at offset 2 (key CERN WP) is no state event of the contract: dropped',
            )
            expect(service.machineState('CERN WP').state?.seq).toBe(1)
        })

    })

    describe('the consumer', () => {

        it('starts in the background, in a new group with no stored offsets, from the end of the topic', async () => {
            service.onModuleInit()
            await vi.advanceTimersByTimeAsync(0)

            const [consumer] = service.consumers
            expect(consumer.groupId).toMatch(/^epic-ui\.wp-agent-state\.[0-9a-f]{8}$/)
            expect(consumer.groupId).toBe(service.consumerGroupId)
            expect(consumer.subscribe).toHaveBeenCalledWith({ topics: ['svt.wp-agent-next.state'], fromBeginning: false })
            expect(consumer.config?.autoCommit).toBe(false)

            await consumer.deliver(stateEvent('CERN WP', 3))

            expect(service.machineState('CERN WP').state?.seq).toBe(3)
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
