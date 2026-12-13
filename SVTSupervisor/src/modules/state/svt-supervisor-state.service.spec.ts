// @vitest-environment node
import { Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { ProducerRecord } from 'kafkajs'
import { EpicSupervisorSetup, EpicSupervisorSetupPhase, EpicSupervisorState } from 'svt-ts-types'
import { Mock } from 'vitest'

import { SvtSupervisorConfig } from '../../config'
import { shapeOfState, shapeOfStateEvent } from '../contract'
import { SvtSupervisorInstanceService, SvtSupervisorKafkaProducer } from '../kafka'

import { SvtSupervisorStatePublisher } from './svt-supervisor-state-publisher.service'
import { SvtSupervisorStateService } from './svt-supervisor-state.service'


const config: Partial<SvtSupervisorConfig> = { version: '0.1.0', stateIntervalMs: 5000 }
const configService = {
    get: (key: keyof SvtSupervisorConfig) => config[key],
} as unknown as ConfigService<SvtSupervisorConfig, true>

const flush = () => new Promise((resolve) => setImmediate(resolve))

/** A setup of the state as the agents make it: seen, online, idle. */
function setup(testSetupId: number, changes: Partial<EpicSupervisorSetup> = {}): EpicSupervisorSetup {
    return {
        testSetupId,
        agent: { seen: true, online: true, lastSeenAt: '2026-12-13T10:00:00.000Z' },
        phase: EpicSupervisorSetupPhase.Idle,
        testId: null,
        waiting: 0,
        next: [],
        hold: null,
        ...changes,
    }
}

describe('SvtSupervisorStateService', () => {

    it('starts with every key of the document, in the order of the contract, and what later tickets fill empty', () => {
        const state = new SvtSupervisorStateService(configService).snapshot(new Date('2026-12-13T14:00:00.000Z'))

        expect(shapeOfState.problems(state, 'state')).toEqual([])
        expect(Object.keys(state)).toEqual(['seq', 'sentAt', 'supervisor', 'db', 'queue', 'setups'])
        expect(state).toEqual({
            seq: 0,
            sentAt: '2026-12-13T14:00:00.000Z',
            supervisor: { version: '0.1.0', startedAt: expect.any(String) as string },
            db: { reachable: false, checkedAt: null, lastError: null },
            queue: { readAt: null, waiting: 0 },
            setups: [],
        } satisfies EpicSupervisorState)
    })

    it('gives seq 0 in GetState before the first event, grows it by one with every event, and GetState makes none', () => {
        const service = new SvtSupervisorStateService(configService)

        expect(service.snapshot().seq).toBe(0)
        expect(service.seq).toBe(0)
        expect(service.nextEvent().seq).toBe(1)
        expect(service.nextEvent().seq).toBe(2)
        expect(service.snapshot().seq).toBe(2)
        expect(service.snapshot().seq).toBe(2)
        expect(service.nextEvent().seq).toBe(3)
    })

    it('tells its listeners of a real change only; db.checkedAt, queue.readAt and agent.lastSeenAt alone are no real change', () => {
        const service = new SvtSupervisorStateService(configService)
        const listener = vi.fn()
        service.onChange(listener)

        expect(service.update({ db: { reachable: false, checkedAt: '2026-12-13T14:00:00.000Z', lastError: null } })).toBe(false)
        expect(service.update({ queue: { readAt: '2026-12-13T14:00:00.000Z', waiting: 0 } })).toBe(false)
        expect(listener).not.toHaveBeenCalled()
        const at = '2026-12-13T14:00:00.000Z'
        expect(service.snapshot()).toMatchObject({ db: { checkedAt: at }, queue: { readAt: at } })

        expect(service.update({ setups: [setup(1), setup(2)] })).toBe(true)
        expect(listener).toHaveBeenCalledTimes(1)

        // The next states of both agents: only the times they came change.
        const later = { seen: true, online: true, lastSeenAt: '2026-12-13T14:00:05.000Z' }
        expect(service.update({ setups: [setup(1, { agent: later }), setup(2, { agent: later })] })).toBe(false)
        expect(listener).toHaveBeenCalledTimes(1)
        expect(service.snapshot().setups.map(({ agent }) => agent.lastSeenAt)).toEqual([later.lastSeenAt, later.lastSeenAt])

        expect(service.update({ setups: [setup(1, { agent: later, phase: EpicSupervisorSetupPhase.Running, testId: 33 }), setup(2)] }))
            .toBe(true)
        expect(service.update({ setups: [setup(1, { agent: { ...later, online: false } }), setup(2)] })).toBe(true)
        expect(service.update({ db: { reachable: true, checkedAt: null, lastError: null } })).toBe(true)
        expect(service.update({ queue: { readAt: null, waiting: 3 } })).toBe(true)
        expect(listener).toHaveBeenCalledTimes(5)
        expect(shapeOfState.problems(service.snapshot(), 'state')).toEqual([])
    })

    it('counts a new setup, or one fewer, as a real change', () => {
        const service = new SvtSupervisorStateService(configService)
        service.update({ setups: [setup(1)] })

        expect(service.update({ setups: [setup(1), setup(2)] })).toBe(true)
        expect(service.update({ setups: [setup(2)] })).toBe(true)
    })

    it('keeps its document apart from the objects of a change and of a snapshot', () => {
        const service = new SvtSupervisorStateService(configService)
        const setups = [setup(1)]
        service.update({ setups })
        setups[0].testId = 99
        service.snapshot().setups[0].phase = EpicSupervisorSetupPhase.Waiting

        expect(service.snapshot().setups).toEqual([setup(1)])
        expect(service.current.setups).toEqual([setup(1)])
    })

    it('goes on telling the other listeners when one of them throws, and logs it', () => {
        const service = new SvtSupervisorStateService(configService)
        const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
        const second = vi.fn()
        service.onChange(() => {
            throw new Error('listener broke')
        })
        service.onChange(second)

        expect(service.update({ setups: [setup(1)] })).toBe(true)
        expect(second).toHaveBeenCalledTimes(1)
        expect(error).toHaveBeenCalledWith('A listener of the state failed', expect.stringContaining('listener broke'))
        error.mockRestore()
    })

})

describe('SvtSupervisorStatePublisher', () => {

    let sent: ProducerRecord[]
    let send: Mock<(record: ProducerRecord) => Promise<unknown>>
    let instance: SvtSupervisorInstanceService
    let state: SvtSupervisorStateService
    let publisher: SvtSupervisorStatePublisher

    beforeEach(() => {
        sent = []
        send = vi.fn((record: ProducerRecord) => (sent.push(record), Promise.resolve()))
        const producer = { send } as unknown as SvtSupervisorKafkaProducer
        instance = new SvtSupervisorInstanceService()
        state = new SvtSupervisorStateService(configService)
        publisher = new SvtSupervisorStatePublisher(configService, state, producer, instance)
        vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
        vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    })

    afterEach(() => {
        publisher.stop()
        instance.onApplicationShutdown()
        vi.restoreAllMocks()
        vi.useRealTimers()
    })

    /** The records sent so far; the value of each one checked against the contract. */
    function events(): { key: unknown; value: { type: string; data: { state: EpicSupervisorState } } }[] {
        return sent.map((record) => {
            const value = JSON.parse(String(record.messages[0].value)) as { type: string; data: { state: EpicSupervisorState } }
            expect(shapeOfStateEvent.problems(value, 'event')).toEqual([])
            return { key: record.messages[0].key, value }
        })
    }

    it('sends one event when the instance becomes active: the key supervisor, SupervisorState as the type', async () => {
        instance.assigned([0])
        await flush()

        expect(sent.map((record) => record.topic)).toEqual(['svt.supervisor.state'])
        expect(events()[0]).toEqual({
            key: 'supervisor',
            value: { type: 'SupervisorState', data: { state: expect.objectContaining({ seq: 1, setups: [] }) as unknown } },
        })
        expect(Object.keys(JSON.parse(String(sent[0].messages[0].value)) as object)).toEqual(['type', 'data'])
    })

    it('makes one event of all the changes of one turn of the event loop, and none of a change that changes nothing', async () => {
        instance.assigned([0])
        await flush()
        sent.length = 0

        state.update({ setups: [setup(1)] })
        state.update({ setups: [setup(1), setup(2)] })
        state.update({ setups: [setup(1), setup(2, { agent: { seen: true, online: true, lastSeenAt: '2026-12-13T10:00:05.000Z' } })] })
        await flush()
        state.update({ setups: [setup(1), setup(2)] })
        await flush()

        expect(events().map(({ value }) => value.data.state.seq)).toEqual([2])
        expect(events()[0].value.data.state.setups.map(({ testSetupId }) => testSetupId)).toEqual([1, 2])
    })

    it('makes no event for a state of an agent that changes only its time', async () => {
        instance.assigned([0])
        state.update({ setups: [setup(1)] })
        await flush()
        sent.length = 0

        for (const second of ['05', '10', '15']) {
            state.update({ setups: [setup(1, { agent: { seen: true, online: true, lastSeenAt: `2026-12-13T10:00:${second}.000Z` } })] })
            await flush()
        }

        expect(sent).toEqual([])
        publisher.publish()
        await flush()
        expect(events()[0].value.data.state.setups[0].agent.lastSeenAt).toBe('2026-12-13T10:00:15.000Z')
    })

    it('makes no second event for a change that the event of a tick already carried', async () => {
        instance.assigned([0])
        await flush()
        sent.length = 0

        state.update({ setups: [setup(1)] })
        publisher.publish()
        await flush()

        expect(events().map(({ value }) => [value.data.state.seq, value.data.state.setups.length])).toEqual([[2, 1]])
    })

    it('sends nothing while standby, neither a change nor a tick', async () => {
        vi.useFakeTimers()
        instance.assigned([])
        publisher.start()

        state.update({ setups: [setup(1)] })
        await vi.advanceTimersByTimeAsync(20_000)

        expect(sent).toEqual([])
    })

    it('sends an event every interval, changed or not', async () => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
        const start = Date.now()
        instance.assigned([0])
        await flush()
        sent.length = 0
        publisher.start()

        await vi.advanceTimersByTimeAsync(15_000)

        expect(events().map(({ value }) => [value.data.state.seq, Date.parse(value.data.state.sentAt) - start])).toEqual([
            [2, 5000],
            [3, 10_000],
            [4, 15_000],
        ])
    })

    it('sends one event at a time, and after it one more with the document of that moment', async () => {
        let release!: () => void
        send.mockImplementationOnce((record) => {
            sent.push(record)
            return new Promise((resolve) => {
                release = () => resolve([])
            })
        })
        instance.assigned([0])
        await flush()
        state.update({ setups: [setup(1)] })
        await flush()
        state.update({ setups: [setup(1), setup(2)] })
        await flush()
        expect(sent).toHaveLength(1)

        release()
        await flush()

        const seqAndSetups = events().map(({ value }) => [value.data.state.seq, value.data.state.setups.length])
        expect(seqAndSetups).toEqual([[1, 0], [2, 2]])
    })

    it('drops an event that cannot be sent, says so once, and sends the next one', async () => {
        const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
        send.mockRejectedValueOnce(new Error('broker away')).mockRejectedValueOnce(new Error('broker away'))
        instance.assigned([0])
        await flush()
        publisher.publish()
        await flush()
        publisher.publish()
        await flush()

        expect(warn).toHaveBeenCalledTimes(1)
        expect(send).toHaveBeenCalledTimes(3)
        expect(events().map(({ value }) => value.data.state.seq)).toEqual([3])
    })

})
