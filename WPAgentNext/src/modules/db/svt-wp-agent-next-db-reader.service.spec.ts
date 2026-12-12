// @vitest-environment node
import { Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { ProducerRecord } from 'kafkajs'
import { EpicWpAgentState } from 'svt-ts-types'
import { EpicKafkaReplyStatus } from 'svt-ts-types/kafka'

import { SvtWpAgentNextConfig } from '../../config'
import { SvtWpAgentNextInstanceService, SvtWpAgentNextKafkaProducer } from '../kafka'
import { SvtWpAgentNextStatePublisher, SvtWpAgentNextStateService } from '../state'

import { stateOfOperatingData, SvtWpAgentNextDbReader } from './svt-wp-agent-next-db-reader.service'
import {
    dbReply,
    fakeWpAgentSession,
    fakeWpAgentWaferAlignment,
    fakeWpMachine,
    fakeWpMachineOperatingData,
    SvtWpAgentNextFakeDbClient,
} from './testing'


const config: Partial<SvtWpAgentNextConfig> = { machineName: 'WPSIM', version: '0.1.0', toolMock: false, stateIntervalMs: 5000 }
const configService = { get: (key: keyof SvtWpAgentNextConfig) => config[key] } as unknown as ConfigService<SvtWpAgentNextConfig, true>
const REPLY = 'GetWpMachineOperatingDataReply'

const flush = () => new Promise((resolve) => setImmediate(resolve))

describe('stateOfOperatingData', () => {

    const at = '2026-12-02T14:02:30.000Z'

    it('maps a Success: the machine, the setup with the current load, the alignment and the session', () => {
        const data = fakeWpMachineOperatingData({
            machine: fakeWpMachine({
                id: 1,
                hostName: '192.0.2.10',
                connectionPort: 35555,
                loadedWaferId: 24,
                loadedWaferOrientation: 'West',
                installedProbeCardId: 3,
                installedProbeCardOrientation: 'West',
            }),
            loadedWaferLoadId: 612,
            session: fakeWpAgentSession(),
            alignment: fakeWpAgentWaferAlignment(),
        })

        expect(stateOfOperatingData(dbReply(REPLY, EpicKafkaReplyStatus.Success, { entity: data }), at)).toEqual({
            db: { ok: true, lastError: null, checkedAt: at },
            machine: { id: 1, address: '192.0.2.10', port: 35555 },
            setup: { wafer: { id: 24, orientation: 'West', loadId: 612 }, probeCard: { id: 3, orientation: 'West' } },
            alignment: {
                loadId: 612,
                alignedAt: '2026-12-02T13:58:40.000Z',
                projectName: 'ER2_example_NotchW_ArrowW',
                alignmentProject: 'ER2_example_align',
                die: { col: -1, row: 1 },
                userId: 12,
            },
            session: { id: 88, userId: 12, userName: null, process: 'Manual', openedAt: '2026-12-02T13:54:10.000Z' },
        })
    })

    it('maps a wafer without a load record (loadId null), and no probe card, alignment or session', () => {
        const data = fakeWpMachineOperatingData({ machine: fakeWpMachine({ loadedWaferId: 24, loadedWaferOrientation: 'North' }) })

        expect(stateOfOperatingData(dbReply(REPLY, EpicKafkaReplyStatus.Success, { entity: data }), at)).toMatchObject({
            setup: { wafer: { id: 24, orientation: 'North', loadId: null }, probeCard: null },
            alignment: null,
            session: null,
        })
    })

    it('maps a NotFound: the DB answered, and there is no machine, setup, alignment or session', () => {
        expect(stateOfOperatingData(dbReply(REPLY, EpicKafkaReplyStatus.NotFound, null, 'Wafer probe machine \'WPSIM\' not found'), at))
            .toEqual({ db: { ok: true, lastError: null, checkedAt: at }, machine: null, setup: null, alignment: null, session: null })
    })

    it('maps any other status to db.ok false with the reason, and nothing else', () => {
        expect(stateOfOperatingData(dbReply(REPLY, EpicKafkaReplyStatus.BadRequest, null, 'names 2 machines'), at))
            .toEqual({ db: { ok: false, lastError: 'The DB agent answered BadRequest: names 2 machines', checkedAt: at } })
    })

    it('does not read a Success whose data is not the operating data', () => {
        expect(stateOfOperatingData(dbReply(REPLY, EpicKafkaReplyStatus.Success, { entity: { machine: {} } }), at)).toBeNull()
        expect(stateOfOperatingData(dbReply(REPLY, EpicKafkaReplyStatus.Success, null), at)).toBeNull()
    })

})

describe('SvtWpAgentNextDbReader', () => {

    let db: SvtWpAgentNextFakeDbClient
    let sent: ProducerRecord[]
    let instance: SvtWpAgentNextInstanceService
    let state: SvtWpAgentNextStateService
    let publisher: SvtWpAgentNextStatePublisher
    let reader: SvtWpAgentNextDbReader

    beforeEach(() => {
        db = new SvtWpAgentNextFakeDbClient()
        sent = []
        const send = vi.fn((record: ProducerRecord) => (sent.push(record), Promise.resolve()))
        const producer = { send } as unknown as SvtWpAgentNextKafkaProducer
        instance = new SvtWpAgentNextInstanceService(configService)
        state = new SvtWpAgentNextStateService(configService)
        publisher = new SvtWpAgentNextStatePublisher(configService, state, producer, instance)
        reader = new SvtWpAgentNextDbReader(configService, db, state, publisher, instance)
        reader.onModuleInit()
        vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
        vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    })

    afterEach(() => {
        publisher.stop()
        instance.onApplicationShutdown()
        vi.restoreAllMocks()
        vi.useRealTimers()
    })

    function events(): EpicWpAgentState[] {
        return sent.map((record) => (JSON.parse(String(record.messages[0].value)) as { data: { state: EpicWpAgentState } }).data.state)
    }

    it('reads nothing and sends nothing while standby; reads and publishes once it gets the partition', async () => {
        db.setMachine('WPSIM', fakeWpMachineOperatingData())
        instance.assigned([])
        reader.readIfActive()
        await flush()
        expect(db.requests).toEqual([])
        expect(sent).toEqual([])

        instance.assigned([0])
        await flush()

        expect(db.requests).toEqual([{ type: 'GetWpMachineOperatingData', data: { wpMachineName: 'WPSIM' }, options: {} }])
        expect(events().at(-1)).toMatchObject({ db: { ok: true }, machine: { address: '192.0.2.10' } })
    })

    it('reads as soon as the DB client gets ready when the read of the activation found it not ready', async () => {
        db.setMachine('WPSIM', fakeWpMachineOperatingData())
        db.ready = false
        instance.assigned([0])
        await flush()
        expect(state.snapshot().db).toMatchObject({ ok: false, lastError: 'The DB client is not ready' })

        db.ready = true
        await flush()
        // The change of the read makes its event in the next turn.
        await flush()

        expect(db.requests).toHaveLength(2)
        expect(state.snapshot()).toMatchObject({ db: { ok: true, lastError: null }, machine: { address: '192.0.2.10' } })
        expect(events().at(-1)).toMatchObject({ db: { ok: true }, machine: { address: '192.0.2.10' } })
    })

    it('reads nothing when the DB client gets ready while the instance is standby', async () => {
        db.ready = false
        instance.assigned([])

        db.ready = true
        await flush()

        expect(db.requests).toEqual([])
    })

    it('shows a changed address in the next state, with no restart', async () => {
        db.setMachine('WPSIM', fakeWpMachineOperatingData())
        instance.assigned([0])
        await flush()
        db.setMachine('WPSIM', fakeWpMachineOperatingData({ machine: fakeWpMachine({ hostName: '192.0.2.20' }) }))

        await reader.read()

        expect(state.snapshot().machine).toEqual({ id: 1, address: '192.0.2.20', port: 35555 })
    })

    it('keeps the rest of the state after a failed read, and says why in db', async () => {
        db.setMachine('WPSIM', fakeWpMachineOperatingData({ loadedWaferLoadId: 612, machine: fakeWpMachine({ loadedWaferId: 24 }) }))
        instance.assigned([0])
        await flush()
        const before = state.snapshot()

        db.ready = false
        await reader.read()

        const after = state.snapshot()
        expect(after.db).toEqual({ ok: false, lastError: 'The DB client is not ready', checkedAt: expect.any(String) as string })
        expect({ ...after, db: null, sentAt: null }).toEqual({ ...before, db: null, sentAt: null })
    })

    it('keeps the rest after a status that is neither Success nor NotFound', async () => {
        db.setMachine('WPSIM', fakeWpMachineOperatingData())
        instance.assigned([0])
        await flush()
        db.answer('GetWpMachineOperatingData', () => dbReply(REPLY, EpicKafkaReplyStatus.UnexpectedError, null, 'Unexpected error'))

        await reader.read()

        expect(state.snapshot()).toMatchObject({
            db: { ok: false, lastError: 'The DB agent answered UnexpectedError: Unexpected error' },
            machine: { address: '192.0.2.10' },
        })
    })

    it('knows whether the DB was ever read: not after failures, yes after a NotFound and stays so', async () => {
        db.ready = false
        await reader.read()
        expect(state.dbEverRead).toBe(false)

        db.ready = true
        await reader.read()
        expect(state.snapshot()).toMatchObject({ db: { ok: true }, machine: null })
        expect(state.dbEverRead).toBe(true)

        db.ready = false
        await reader.read()
        expect(state.dbEverRead).toBe(true)
    })

    it('stamps db.checkedAt with the time of the attempt', async () => {
        vi.useFakeTimers({ toFake: ['Date'] })
        vi.setSystemTime(new Date('2026-12-02T14:02:30.000Z'))

        await reader.read()

        expect(state.snapshot().db.checkedAt).toBe('2026-12-02T14:02:30.000Z')
    })

    it('starts a read at a tick only when none is pending, and the state events stay on time while it hangs', async () => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
        const start = Date.now()
        db.hang('GetWpMachineOperatingData')
        instance.assigned([0])
        await flush()
        sent.length = 0
        publisher.start()

        await vi.advanceTimersByTimeAsync(15_000)

        expect(db.requests).toHaveLength(1)
        expect(reader.isReading).toBe(true)
        expect(events().map((event) => Date.parse(event.sentAt) - start)).toEqual([5000, 10_000, 15_000])
    })

    describe('the sessions (#432)', () => {

        const session = fakeWpAgentSession({ id: 7, userId: 16 })

        it('shows the session of a read as the view gives it (the sessions service: the name, or none)', async () => {
            db.setMachine('WPSIM', fakeWpMachineOperatingData({ session }))
            const seen: unknown[] = []
            reader.viewSessionsWith((row) => {
                seen.push(row)
                return row && { id: row.id, userId: row.userId, userName: 'Bo Example', process: row.process, openedAt: row.openedAt }
            })

            await reader.readNow()
            expect(state.current.session)
                .toEqual({ id: 7, userId: 16, userName: 'Bo Example', process: 'Manual', openedAt: session.openedAt })

            db.setMachine('WPSIM', null)
            await reader.readNow()
            expect(seen).toEqual([session, null])
            expect(state.current.session).toBeNull()
        })

        it('leaves the session, the setup and the alignment of a read that crossed a write of the agent out of the state', async () => {
            db.setMachine('WPSIM', fakeWpMachineOperatingData({ session }))
            await reader.readNow()
            const view = vi.fn(() => null)
            reader.viewSessionsWith(view)
            db.setMachine('WPSIM', fakeWpMachineOperatingData({
                machine: fakeWpMachine({ hostName: '192.0.2.11', loadedWaferId: 24, loadedWaferOrientation: 'West' }),
                loadedWaferLoadId: 612,
            }))
            db.holdBack('GetWpMachineOperatingData')

            const crossing = reader.readNow()
            reader.invalidateReadsInFlight()
            db.release('GetWpMachineOperatingData')
            const read = await crossing

            expect(read).toEqual({ kind: 'record', machine: { id: 1, address: '192.0.2.11', port: 35555 } })
            expect(view).not.toHaveBeenCalled()
            expect(state.current.session).toMatchObject({ id: 7 })
            expect(state.current.setup?.wafer).toBeNull()
            expect(state.current.machine).toEqual({ id: 1, address: '192.0.2.11', port: 35555 })
            expect(state.current.db.ok).toBe(true)

            // The next read is applied whole.
            await reader.readNow()
            expect(view).toHaveBeenCalledTimes(1)
            expect(state.current.session).toBeNull()
            expect(state.current.setup?.wafer).toEqual({ id: 24, orientation: 'West', loadId: 612 })
        })

        it('keeps why the last read failed, and whether the DB agent answered, until a read is answered', async () => {
            expect(reader.lastFailure).toBeNull()
            db.ready = false
            await reader.readNow()
            expect(reader.lastFailure).toEqual({ reason: 'The DB client is not ready', answered: false })

            db.ready = true
            db.answer('GetWpMachineOperatingData', () => dbReply(REPLY, EpicKafkaReplyStatus.BadRequest, null, 'names 2 machines'))
            await reader.readNow()
            expect(reader.lastFailure).toEqual({ reason: 'The DB agent answered BadRequest: names 2 machines', answered: true })

            db.answer('GetWpMachineOperatingData', () => dbReply(REPLY, EpicKafkaReplyStatus.NotFound, null, 'not found'))
            await reader.readNow()
            expect(reader.lastFailure).toBeNull()
        })

    })

})
