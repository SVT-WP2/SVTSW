// @vitest-environment node
import { Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { ProducerRecord } from 'kafkajs'
import { EpicWpAgentState } from 'svt-ts-types'
import { Mock } from 'vitest'

import { SvtWpAgentNextConfig } from '../../config'
import { SvtWpAgentNextInstanceService, SvtWpAgentNextKafkaProducer } from '../kafka'

import { SvtWpAgentNextStatePublisher } from './svt-wp-agent-next-state-publisher.service'
import { SvtWpAgentNextStateService } from './svt-wp-agent-next-state.service'


const config: Partial<SvtWpAgentNextConfig> = { machineName: 'WPSIM', version: '0.1.0', toolMock: true, stateIntervalMs: 5000 }
const configService = { get: (key: keyof SvtWpAgentNextConfig) => config[key] } as unknown as ConfigService<SvtWpAgentNextConfig, true>

const flush = () => new Promise((resolve) => setImmediate(resolve))

describe('SvtWpAgentNextStateService', () => {

    it('starts with every key of the document, in the order of the contract, and what later tickets fill empty', () => {
        const state = new SvtWpAgentNextStateService(configService).snapshot(new Date('2026-12-02T14:00:00.000Z'))

        expect(Object.keys(state)).toEqual([
            'wpMachineName', 'seq', 'sentAt', 'agent', 'db', 'machine', 'oldAgent', 'tool', 'connection', 'session', 'operation',
            'lastResult', 'setup', 'alignment', 'facts', 'unmet', 'hints',
        ])
        expect(state).toEqual({
            wpMachineName: 'WPSIM',
            seq: 0,
            sentAt: '2026-12-02T14:00:00.000Z',
            agent: { version: '0.1.0', startedAt: expect.any(String) as string, mock: true },
            db: { ok: false, lastError: null, checkedAt: null },
            machine: null,
            oldAgent: { active: false, seenAt: null },
            tool: { running: false, version: null, startedAt: null, restarts: 0, lastExit: null },
            connection: { connected: false, address: null, port: null, since: null, addressChanged: false, lastError: null },
            session: null,
            operation: null,
            lastResult: null,
            setup: null,
            alignment: null,
            facts: null,
            unmet: ['toolRunning', 'connected', 'waferLoaded', 'aligned'],
            hints: [],
        } satisfies EpicWpAgentState)
    })

    it('grows seq by one with every event, and GetState gives the current seq without an event', () => {
        const service = new SvtWpAgentNextStateService(configService)

        expect(service.nextEvent().seq).toBe(1)
        expect(service.nextEvent().seq).toBe(2)
        expect(service.snapshot().seq).toBe(2)
        expect(service.snapshot().seq).toBe(2)
        expect(service.nextEvent().seq).toBe(3)
    })

    it('derives unmet from the document: waferLoaded needs a load record, aligned an alignment, idle a free slot', () => {
        const service = new SvtWpAgentNextStateService(configService)

        service.update({ setup: { wafer: { id: 24, orientation: 'West', loadId: null }, probeCard: null } })
        expect(service.snapshot().unmet).toEqual(['toolRunning', 'connected', 'waferLoaded', 'aligned'])

        service.update({
            setup: { wafer: { id: 24, orientation: 'West', loadId: 612 }, probeCard: null },
            alignment: { loadId: 612, alignedAt: 'a', projectName: 'p', alignmentProject: 'q', die: { col: 0, row: 0 }, userId: null },
        })
        expect(service.snapshot().unmet).toEqual(['toolRunning', 'connected'])

        service.update({
            tool: { running: true, version: '0.1.0', startedAt: 'a', restarts: 0, lastExit: null },
            operation: { requestId: 'r', command: 'MoveChuckWide', userId: 12, startedAt: 'a', progress: null },
        })
        expect(service.snapshot().unmet).toEqual(['connected', 'idle'])
    })

    it('tells its listeners of a real change only; db.checkedAt alone is no real change', () => {
        const service = new SvtWpAgentNextStateService(configService)
        const listener = vi.fn()
        service.onChange(listener)

        expect(service.update({ db: { ok: false, lastError: null, checkedAt: null } })).toBe(false)
        expect(service.update({ db: { ok: false, lastError: null, checkedAt: '2026-12-02T14:00:00.000Z' } })).toBe(false)
        expect(listener).not.toHaveBeenCalled()
        expect(service.snapshot().db.checkedAt).toBe('2026-12-02T14:00:00.000Z')

        expect(service.update({ db: { ok: true, lastError: null, checkedAt: '2026-12-02T14:00:05.000Z' } })).toBe(true)
        expect(listener).toHaveBeenCalledTimes(1)
    })

    it('keeps its document apart from the objects of a change and of a snapshot', () => {
        const service = new SvtWpAgentNextStateService(configService)
        const machine = { id: 1, address: '192.0.2.10', port: 35555 }
        service.update({ machine })
        machine.address = '192.0.2.99'
        service.snapshot().machine!.port = 1

        expect(service.snapshot().machine).toEqual({ id: 1, address: '192.0.2.10', port: 35555 })
    })

    it('has idle in unmet while the operation slot is held, also before operation is set (#430)', () => {
        const service = new SvtWpAgentNextStateService(configService)
        const listener = vi.fn()
        service.onChange(listener)

        expect(service.setSlotHeld(true)).toBe(true)
        expect(service.snapshot().unmet).toEqual(['toolRunning', 'connected', 'idle', 'waferLoaded', 'aligned'])
        expect(service.update({ db: { ok: true, lastError: null, checkedAt: null } })).toBe(true)
        expect(service.snapshot().unmet).toContain('idle')

        expect(service.setSlotHeld(false)).toBe(true)
        expect(service.snapshot().unmet).not.toContain('idle')
        expect(listener).toHaveBeenCalledTimes(3)
    })

    it('derives connection.addressChanged: connected, and the record (trimmed) or its port differs (#430)', () => {
        const service = new SvtWpAgentNextStateService(configService)
        const connected = { connected: true, address: '192.0.2.10', port: 35555, since: 'a', addressChanged: false, lastError: null }

        service.update({ machine: { id: 1, address: '  192.0.2.10 ', port: 35555 }, connection: connected })
        expect(service.snapshot().connection.addressChanged).toBe(false)

        service.update({ machine: { id: 1, address: '192.0.2.20', port: 35555 } })
        expect(service.snapshot().connection.addressChanged).toBe(true)
        service.update({ machine: { id: 1, address: '192.0.2.10', port: 35556 } })
        expect(service.snapshot().connection.addressChanged).toBe(true)
        // A writer cannot set it by hand: it follows the record and the connection.
        service.update({ connection: { ...connected, addressChanged: false } })
        expect(service.snapshot().connection.addressChanged).toBe(true)

        service.update({ machine: null })
        expect(service.snapshot().connection.addressChanged).toBe(false)
        service.update({ machine: { id: 1, address: '192.0.2.20', port: 35555 }, connection: { ...connected, connected: false } })
        expect(service.snapshot().connection.addressChanged).toBe(false)
    })

    it('derives hints from the copy of the facts, only while connected and with facts (#430)', () => {
        const service = new SvtWpAgentNextStateService(configService)
        const facts = (chuckZPositionState: string | null, cameraMountPoint: string | null, currentWorkingArea: string | null) => ({
            readAt: 'a', after: 'ShowStatus', x: 0, y: 0, z: 0, chuckZPositionState, currentWorkingArea, cameraMountPoint,
            waferMapDiePosition: null, dieIndex: null, totalDiesNumber: null, projectName: null, errors: [],
        })
        const connected = { connected: true, address: '192.0.2.10', port: 35555, since: 'a', addressChanged: false, lastError: null }

        service.update({ facts: facts('In Contact', 'Probing', 'Probing') })
        expect(service.snapshot().hints).toEqual([])

        service.update({ connection: connected })
        expect(service.snapshot().hints).toEqual(['separation'])
        service.update({ facts: facts('In Separation', 'Probing', 'Probing') })
        expect(service.snapshot().hints).toEqual([])
        service.update({ facts: facts('In Default', 'OffAxisCamera', 'OffAxis') })
        expect(service.snapshot().hints).toEqual(['probingArea'])
        service.update({ facts: facts('In Default', 'Probing', 'Probing') })
        expect(service.snapshot().hints).toEqual(['separation'])
        service.update({ facts: facts(null, null, null) })
        expect(service.snapshot().hints).toEqual(['separation', 'probingArea'])

        service.update({ facts: null })
        expect(service.snapshot().hints).toEqual([])
    })

})

describe('SvtWpAgentNextStatePublisher', () => {

    let sent: ProducerRecord[]
    let send: Mock<(record: ProducerRecord) => Promise<unknown>>
    let instance: SvtWpAgentNextInstanceService
    let state: SvtWpAgentNextStateService
    let publisher: SvtWpAgentNextStatePublisher

    beforeEach(() => {
        sent = []
        send = vi.fn((record: ProducerRecord) => (sent.push(record), Promise.resolve()))
        const producer = { send } as unknown as SvtWpAgentNextKafkaProducer
        instance = new SvtWpAgentNextInstanceService(configService)
        state = new SvtWpAgentNextStateService(configService)
        publisher = new SvtWpAgentNextStatePublisher(configService, state, producer, instance)
        vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
        vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    })

    afterEach(() => {
        publisher.stop()
        instance.onApplicationShutdown()
        vi.restoreAllMocks()
        vi.useRealTimers()
    })

    function events(): { key: unknown; value: { type: string; data: { state: EpicWpAgentState } } }[] {
        return sent.map((record) => ({
            key: record.messages[0].key,
            value: JSON.parse(String(record.messages[0].value)) as { type: string; data: { state: EpicWpAgentState } },
        }))
    }

    it('sends one event when the instance becomes active: the machine name as the key, WpMachineState as the type', async () => {
        instance.assigned([0])
        await flush()

        expect(sent.map((record) => record.topic)).toEqual(['svt.wp-agent-next.state'])
        expect(events()[0]).toMatchObject({
            key: 'WPSIM',
            value: { type: 'WpMachineState', data: { state: { wpMachineName: 'WPSIM', seq: 1 } } },
        })
    })

    it('makes one event of all the changes of one turn of the event loop, and none of a change that changes nothing', async () => {
        instance.assigned([0])
        await flush()
        sent.length = 0

        state.update({ machine: { id: 1, address: '192.0.2.10', port: 35555 } })
        state.update({ session: { id: 88, userId: 12, userName: null, process: 'Manual', openedAt: 'a' } })
        state.update({ machine: { id: 1, address: '192.0.2.10', port: 35555 } })
        await flush()
        state.update({ machine: { id: 1, address: '192.0.2.10', port: 35555 } })
        await flush()

        expect(events().map(({ value }) => value.data.state.seq)).toEqual([2])
        expect(events()[0].value.data.state).toMatchObject({ machine: { address: '192.0.2.10' }, session: { id: 88 } })
    })

    it('makes no second event for a change that the event of a tick already carried', async () => {
        instance.assigned([0])
        await flush()
        sent.length = 0

        state.update({ machine: { id: 1, address: '192.0.2.10', port: 35555 } })
        publisher.publish()
        await flush()

        expect(events().map(({ value }) => [value.data.state.seq, value.data.state.machine?.address])).toEqual([[2, '192.0.2.10']])
    })

    it('sends nothing while standby, neither a change nor a tick', async () => {
        vi.useFakeTimers()
        instance.assigned([])
        publisher.start()

        state.update({ machine: { id: 1, address: '192.0.2.10', port: 35555 } })
        await vi.advanceTimersByTimeAsync(20_000)

        expect(sent).toEqual([])
    })

    it('sends an event every interval, changed or not, and calls the listeners of the tick', async () => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
        const start = Date.now()
        instance.assigned([0])
        await flush()
        sent.length = 0
        const tick = vi.fn()
        publisher.onTick(tick)
        publisher.start()

        await vi.advanceTimersByTimeAsync(15_000)

        expect(events().map(({ value }) => [value.data.state.seq, Date.parse(value.data.state.sentAt) - start])).toEqual([
            [2, 5000],
            [3, 10_000],
            [4, 15_000],
        ])
        expect(tick).toHaveBeenCalledTimes(3)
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
        state.update({ machine: { id: 1, address: '192.0.2.10', port: 35555 } })
        await flush()
        state.update({ machine: { id: 1, address: '192.0.2.11', port: 35555 } })
        await flush()
        expect(sent).toHaveLength(1)

        release()
        await flush()

        const seqAndAddress = events().map(({ value }) => [value.data.state.seq, value.data.state.machine?.address ?? null])
        expect(seqAndAddress).toEqual([[1, null], [2, '192.0.2.11']])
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
