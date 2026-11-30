import { EpicWpMachine } from 'svt-ts-types'
import {
    SvtDbAgentKafka,
    SvtDbAgentKafkaWafers,
    SvtDbAgentKafkaWaferTypes,
    SvtDbAgentKafkaWpAgent,
    SvtDbAgentKafkaWpMachines,
} from 'svt-ts-types/kafka'

import { SvtDbAgentNextReply } from '../../src/modules/dispatch'
import { asE2eUser, createE2eUser, insertProbeCard, TestSetup, WP_MACHINE_CREATE } from '../utils'


const SMALL_MAP = JSON.stringify({
    Groups: { Group_0: [{ PosInGroup: 0, FamilyType: 'MOSAIX' }] },
    MapGroups: {
        MapGroupsRow0: {
            MapGroupsColumns: [{
                GroupName: 'Group_0',
                ExistingAsics: ['All'],
                MechanicallyDamagedASICs: [],
                ASICsCoveredByGreenLayer: [],
                MechanicallyIntegerASICs: [0],
            }],
        },
    },
})

/** The second machine: a made-up one, with the example address of the documentation. */
const MOCK_CREATE = { ...WP_MACHINE_CREATE, name: 'MOCK', serialNumber: 'MC0000', hostName: '192.0.2.10', swVersion: '26.0' }

const MACHINE_1: EpicWpMachine = {
    id: 1,
    ...WP_MACHINE_CREATE,
    loadedWaferId: null,
    loadedWaferOrientation: null,
    installedProbeCardId: null,
    installedProbeCardOrientation: null,
}

const SESSION_KEYS = ['id', 'wpMachineId', 'userId', 'process', 'openedAt', 'closedAt', 'closeReason', 'closedByUserId']
const ALIGNMENT_KEYS = [
    'id', 'wpMachineId', 'waferLoadId', 'projectName', 'alignmentProject', 'alignDieCol', 'alignDieRow', 'alignedAt', 'alignedByUserId',
]
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

const ALIGNMENT = { projectName: 'MOSAIX_work', alignmentProject: 'MOSAIX_align', alignDieCol: 3, alignDieRow: -2 }

type SessionReply = SvtDbAgentKafkaWpAgent.OpenWpAgentSessionReplyMessageData
type AlignmentReply = SvtDbAgentKafkaWpAgent.AddWpAgentWaferAlignmentReplyMessageData
type OperatingDataReply = SvtDbAgentKafkaWpAgent.GetWpMachineOperatingDataReplyMessageData
type MachineReply = SvtDbAgentKafka.OneEntityReplyMessageData<EpicWpMachine>
type Reply<T> = SvtDbAgentNextReply<T>

type SessionRow = {
    id: number
    machineId: number
    userId: number
    process: string
    open: boolean
    closeReason: string | null
    closedByUserId: number | null
}
type AlignmentRow = {
    id: number
    waferLoadId: number
    machineId: number
    projectName: string
    alignmentProject: string
    alignDieCol: number
    alignDieRow: number
    alignedByUserId: number | null
}
type LoadRow = { id: number; machineId: number; waferId: number; status: string; userId: number | null }

describe('WP agent sessions and wafer alignments (e2e)', () => {

    const setup = new TestSetup()

    /** Users 1 and 2, made in `beforeEach`. */
    let anna: number
    let bruno: number

    beforeAll(() => setup.init())
    afterAll(() => setup.close())

    /** Machines 1 (`WPMIT`) and 2 (`MOCK`), wafers 1 (`W-1`) and 2 (`W-2`), probe card 1, users 1 and 2. */
    beforeEach(async () => {
        await setup.clearDatabase()
        await ok(setup.send(new SvtDbAgentKafkaWpMachines.CreateWpMachineMessage({ create: WP_MACHINE_CREATE })))
        await ok(setup.send(new SvtDbAgentKafkaWpMachines.CreateWpMachineMessage({ create: MOCK_CREATE })))
        await ok(setup.send(new SvtDbAgentKafkaWaferTypes.CreateWaferTypeMessage({
            create: { name: 'Small', engineeringRun: 'ER1', foundry: 'TowerSemiconductor', technology: 'TPSCo65', waferMap: SMALL_MAP },
        })))
        for (const serialNumber of ['W-1', 'W-2']) {
            await ok(setup.send(new SvtDbAgentKafkaWafers.CreateWaferMessage({
                create: {
                    serialNumber, batchNumber: 1, thinningDate: null, dicingDate: null, productionDate: null,
                    waferTypeId: 1, generalLocation: 'CERN',
                },
            })))
        }
        await insertProbeCard(setup, { serialNumber: 'MVP251669H', name: 'NKF7_MPI' })
        anna = await createE2eUser(setup, 'anna', 'Anna Rossi')
        bruno = await createE2eUser(setup, 'bruno', 'Bruno Weber')
    })

    // ── Helpers ─────────────────────────────────────────────────

    async function ok<T>(pending: Promise<Reply<T>>): Promise<T> {
        const reply = await pending
        expect(reply.status, reply.error.message).toBe('Success')
        return reply.data as T
    }

    /** A request with the header `svt_userId` of `userId`, or without the header for `null`. */
    function send<T>(type: string, data: unknown, userId: number | null = null): Promise<Reply<T>> {
        return setup.send<T>({ type, data }, userId === null ? undefined : asE2eUser(userId))
    }

    function openSession(wpMachineId: number, userId: number | null, extra: Record<string, unknown> = {}) {
        return send<SessionReply>('OpenWpAgentSession', { wpMachineId, process: 'Manual', ...extra }, userId)
    }

    function closeSession(wpMachineId: number, sessionId: number, reason = 'Closed', userId: number | null = anna) {
        return send<SessionReply>('CloseWpAgentSession', { wpMachineId, sessionId, reason }, userId)
    }

    /** `waferId: null` unloads. */
    function loadWafer(wpMachineId: number, waferId: number | null, extra: Record<string, unknown> = {}, userId: number | null = null) {
        const data = { wpMachineId, loadedWaferId: waferId, loadedWaferOrientation: waferId === null ? null : 'North', ...extra }
        return send<MachineReply>('UpdateWpMachineLoadedWafer', data, userId)
    }

    function installProbeCard(wpMachineId: number, probeCardId: number | null, extra: Record<string, unknown> = {}) {
        return send<MachineReply>('UpdateWpMachineInstalledProbeCard', {
            wpMachineId, installedProbeCardId: probeCardId, installedProbeCardOrientation: 'West', ...extra,
        })
    }

    function addAlignment(wpMachineId: number, sessionId: number, extra: Record<string, unknown> = {}, userId: number | null = anna) {
        return send<AlignmentReply>('AddWpAgentWaferAlignment', { wpMachineId, sessionId, ...ALIGNMENT, ...extra }, userId)
    }

    function operatingData(wpMachineName: string) {
        return send<OperatingDataReply>('GetWpMachineOperatingData', { wpMachineName })
    }

    async function operatingDataOf(wpMachineName: string) {
        return (await ok(operatingData(wpMachineName))).entity
    }

    function sessionRows(): Promise<SessionRow[]> {
        return setup.query<SessionRow>(
            `select id, "machineId", "userId", process, "closedAt" is null as open, "closeReason", "closedByUserId"
             from main."WpAgentSession" order by id`,
        )
    }

    function alignmentRows(): Promise<AlignmentRow[]> {
        return setup.query<AlignmentRow>(
            `select id, "waferLoadId", "machineId", "projectName", "alignmentProject", "alignDieCol", "alignDieRow", "alignedByUserId"
             from main."WpAgentWaferAlignment" order by id`,
        )
    }

    function loadRows(): Promise<LoadRow[]> {
        return setup.query<LoadRow>('select id, "machineId", "waferId", status, "userId" from main."WaferLoadedInMachine" order by id')
    }

    function installRows(): Promise<{ probeCardId: number }[]> {
        return setup.query('select "probeCardId" from main."ProbeCardInstalledInMachine" order by id')
    }

    async function machineRow(id: number): Promise<Record<string, unknown>> {
        const [row] = await setup.query(
            `select "loadedWaferId", "loadedWaferOrientation", "installedProbeCardId", "installedProbeCardOrientation"
             from main."WaferProbeMachine" where id = ?`,
            [id],
        )
        return row
    }

    /** A time stamp of a table as the reply text (`2026-11-30T10:15:30.123Z`), and whether the database stamped it now, in UTC. */
    async function stamp(table: string, column: string, id: number): Promise<{ text: string; recent: boolean }> {
        const [row] = await setup.query<{ text: string; recent: boolean }>(
            `select to_char("${column}", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as text,
                    "${column}" between (now() at time zone 'utc') - interval '1 minute' and (now() at time zone 'utc') as recent
             from main."${table}" where id = ?`,
            [id],
        )
        return row
    }

    /** Waits until `count` sessions of this database wait for a lock (a table lock, a row lock or an advisory lock). */
    async function waitForLockWaits(count: number): Promise<void> {
        for (let attempt = 0; attempt < 250; attempt++) {
            const [{ n }] = await setup.query<{ n: number }>(
                'select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = \'Lock\'',
            )
            if (n >= count) {
                return
            }
            await new Promise((resolve) => setTimeout(resolve, 20))
        }
        throw new Error(`Fewer than ${count} sessions wait for a lock`)
    }

    /**
     * Runs two requests one after the other into a table lock that lets the agent read `table` but not write it: the
     * first request waits at its write, the second behind it, then the lock goes. `begin` and not `transactional`: the
     * requests must not run inside the transaction of the test.
     */
    async function inOrderBehindLock<A, B>(table: string, first: () => Promise<A>, second: () => Promise<B>): Promise<[A, B]> {
        const lock = setup.em()
        await lock.begin()
        await lock.execute(`lock table main."${table}" in share mode`)
        let pendingFirst: Promise<A> | undefined
        let pendingSecond: Promise<B> | undefined
        try {
            pendingFirst = first()
            await waitForLockWaits(1)
            pendingSecond = second()
            await waitForLockWaits(2)
        }
        finally {
            await lock.commit()
        }
        return Promise.all([pendingFirst, pendingSecond])
    }

    // ── GetWpMachineOperatingData ─────────────────────────────────

    describe('GetWpMachineOperatingData', () => {

        it('finds the machine by its name in another case, after trimming: a machine with nothing', async () => {
            const reply = await operatingData('  wpmit ')

            expect(reply).toMatchObject({ type: 'GetWpMachineOperatingDataReply', status: 'Success' })
            expect(reply.data).toEqual({ entity: { machine: MACHINE_1, loadedWaferLoadId: null, session: null, alignment: null } })
            expect(Object.keys(reply.data!.entity)).toEqual(['machine', 'loadedWaferLoadId', 'session', 'alignment'])
        })

        it('answers NotFound for an unknown name, BadRequest for an empty name, a missing name or an unknown key', async () => {
            const cases: [Record<string, unknown>, string, string][] = [
                [{ wpMachineName: 'NOPE' }, 'NotFound', 'Wafer probe machine \'NOPE\' not found'],
                [{ wpMachineName: '   ' }, 'BadRequest', 'data: wpMachineName must be 1 to 50 characters long'],
                [{}, 'BadRequest', 'wpMachineName'],
                [{ wpMachineName: 'WPMIT', wpMachineId: 1 }, 'BadRequest', 'property wpMachineId should not exist'],
            ]
            for (const [data, status, message] of cases) {
                const reply = await send('GetWpMachineOperatingData', data)
                expect(reply.status, message).toBe(status)
                expect(reply.error.message).toContain(message)
            }
        })

        it('refuses a name that two machines have in different cases', async () => {
            await ok(setup.send(new SvtDbAgentKafkaWpMachines.CreateWpMachineMessage({
                create: { ...MOCK_CREATE, name: 'wpmit', serialNumber: 'MC0001' },
            })))

            const reply = await operatingData('WPMIT')

            expect(reply).toMatchObject({ status: 'BadRequest' })
            expect(reply.error.message).toBe(
                'Wafer probe machine \'WPMIT\' names 2 machines (WPMIT, wpmit): give each machine a name that differs in more than case',
            )
        })

        it('gives the load id of the newest load row of the machine', async () => {
            await ok(loadWafer(1, 1))
            await ok(loadWafer(2, 1))
            await ok(loadWafer(1, 2))

            const first = await operatingDataOf('WPMIT')
            const second = await operatingDataOf('MOCK')

            expect(first.machine).toMatchObject({ id: 1, loadedWaferId: 2, loadedWaferOrientation: 'North' })
            expect(first.loadedWaferLoadId).toBe(3)
            expect(second.loadedWaferLoadId).toBe(2)
        })

        it('gives no load after an unload', async () => {
            await ok(loadWafer(1, 1))
            await ok(loadWafer(1, null))

            expect(await operatingDataOf('WPMIT')).toEqual({ machine: MACHINE_1, loadedWaferLoadId: null, session: null, alignment: null })
        })

        it('gives the open session, as OpenWpAgentSession answered it, and none after the close', async () => {
            const opened = (await ok(openSession(1, anna))).entity

            expect((await operatingDataOf('WPMIT')).session).toEqual(opened)
            expect((await operatingDataOf('MOCK')).session).toBeNull()

            await ok(closeSession(1, opened.id))
            expect((await operatingDataOf('WPMIT')).session).toBeNull()
        })

        it('gives the newest alignment of the current load', async () => {
            await ok(loadWafer(1, 1))
            await ok(openSession(1, anna))
            await ok(addAlignment(1, 1))
            const newest = (await ok(addAlignment(1, 1, { alignDieCol: 4 }))).entity

            const data = await operatingDataOf('WPMIT')

            expect(data.loadedWaferLoadId).toBe(1)
            expect(data.alignment).toEqual(newest)
        })

        it('gives no alignment of an older load', async () => {
            await ok(loadWafer(1, 1))
            await ok(openSession(1, anna))
            await ok(addAlignment(1, 1))
            await ok(loadWafer(1, 2, { sessionId: 1 }))

            const data = await operatingDataOf('WPMIT')

            expect(data.loadedWaferLoadId).toBe(2)
            expect(data.alignment).toBeNull()
        })

        it('gives no load for a wafer on the record without a load row', async () => {
            await setup.query('update main."WaferProbeMachine" set "loadedWaferId" = 1, "loadedWaferOrientation" = \'North\' where id = 1')

            const data = await operatingDataOf('WPMIT')

            expect(data.machine).toMatchObject({ loadedWaferId: 1 })
            expect(data.loadedWaferLoadId).toBeNull()
        })

        it('gives no load when the history does not fit the record', async () => {
            await ok(loadWafer(1, 1))
            // An `Unloaded` row after the `Loaded` one, while the record still has the wafer.
            await setup.query('insert into main."WaferLoadedInMachine" ("machineId", "waferId", status) values (1, 1, \'Unloaded\')')
            expect((await operatingDataOf('WPMIT')).loadedWaferLoadId).toBeNull()

            // A `Loaded` row of another wafer than the one of the record.
            await setup.query('insert into main."WaferLoadedInMachine" ("machineId", "waferId", status) values (1, 2, \'Loaded\')')
            expect((await operatingDataOf('WPMIT')).loadedWaferLoadId).toBeNull()
        })

        it('reads in one read-only transaction at REPEATABLE READ', async () => {
            const begin = vi.spyOn(setup.getOrm().em.getConnection(), 'begin')
            try {
                await ok(operatingData('WPMIT'))

                expect(begin).toHaveBeenCalledTimes(1)
                expect(begin.mock.calls[0][0]).toMatchObject({ isolationLevel: 'repeatable read', readOnly: true })
            }
            finally {
                begin.mockRestore()
            }
        })

    })

    // ── OpenWpAgentSession ────────────────────────────────────────

    describe('OpenWpAgentSession', () => {

        it('opens a session for the user of the header, with the process trimmed', async () => {
            const reply = await openSession(1, anna, { process: '  Manual  ' })

            expect(reply).toMatchObject({ type: 'OpenWpAgentSessionReply', status: 'Success' })
            const session = reply.data!.entity
            expect(Object.keys(session)).toEqual(SESSION_KEYS)
            expect(session).toEqual({
                id: 1, wpMachineId: 1, userId: anna, process: 'Manual',
                openedAt: expect.stringMatching(ISO_DATE_TIME), closedAt: null, closeReason: null, closedByUserId: null,
            })
            expect(await stamp('WpAgentSession', 'openedAt', 1)).toEqual({ text: session.openedAt, recent: true })
            expect(await sessionRows()).toEqual([
                { id: 1, machineId: 1, userId: anna, process: 'Manual', open: true, closeReason: null, closedByUserId: null },
            ])
        })

        it('refuses a request without the header', async () => {
            const reply = await openSession(1, null)

            expect(reply).toMatchObject({
                type: 'OpenWpAgentSessionReply', status: 'BadRequest', data: null,
                error: { message: 'OpenWpAgentSession needs the header svt_userId' },
            })
            expect(await sessionRows()).toEqual([])
        })

        it('refuses a process of no or too many characters, a bad takeOver, an unknown key and an unknown machine', async () => {
            const cases: [Record<string, unknown>, string, string][] = [
                [{ wpMachineId: 1, process: '  ' }, 'BadRequest', 'data: process must be 1 to 50 characters long'],
                [{ wpMachineId: 1, process: 'x'.repeat(51) }, 'BadRequest', 'data: process must be 1 to 50 characters long'],
                [{ wpMachineId: 1 }, 'BadRequest', 'process'],
                [{ wpMachineId: 1, process: 'Manual', takeOver: 'yes' }, 'BadRequest', 'takeOver must be a boolean value'],
                [{ wpMachineId: 1, process: 'Manual', userId: 2 }, 'BadRequest', 'property userId should not exist'],
                [{ wpMachineId: 999, process: 'Manual' }, 'NotFound', 'Wafer probe machine 999 not found'],
                [{ wpMachineId: 99999999999, process: 'Manual' }, 'NotFound', 'Wafer probe machine 99999999999 not found'],
            ]
            for (const [data, status, message] of cases) {
                const reply = await send('OpenWpAgentSession', data, anna)
                expect(reply.status, message).toBe(status)
                expect(reply.error.message).toContain(message)
            }
            expect(await sessionRows()).toEqual([])
        })

        it('refuses a second session of the machine; takeOver false or null is no take-over', async () => {
            await ok(openSession(1, anna))

            for (const takeOver of [undefined, false, null]) {
                const reply = await openSession(1, bruno, { takeOver })
                expect(reply).toMatchObject({ status: 'BadRequest', error: { message: 'Wafer probe machine 1 is held by session 1' } })
            }
            const own = await openSession(1, anna)
            expect(own).toMatchObject({ status: 'BadRequest', error: { message: 'Wafer probe machine 1 is held by session 1' } })
            expect((await sessionRows()).map((row) => [row.id, row.open])).toEqual([[1, true]])
        })

        it('opens a session of another machine while one machine is held', async () => {
            await ok(openSession(1, anna))

            const other = (await ok(openSession(2, anna))).entity

            expect(other).toMatchObject({ id: 2, wpMachineId: 2, userId: anna })
            expect((await sessionRows()).map((row) => [row.machineId, row.open])).toEqual([[1, true], [2, true]])
        })

        it('takes over: closes the open session as TakenOver by the user of the request, and opens a new one', async () => {
            await ok(openSession(1, anna))

            const reply = await openSession(1, bruno, { takeOver: true, process: 'Measurement' })

            expect(reply.status, reply.error.message).toBe('Success')
            expect(reply.data!.entity).toMatchObject({ id: 2, wpMachineId: 1, userId: bruno, process: 'Measurement', closedAt: null })
            expect(await sessionRows()).toEqual([
                { id: 1, machineId: 1, userId: anna, process: 'Manual', open: false, closeReason: 'TakenOver', closedByUserId: bruno },
                { id: 2, machineId: 1, userId: bruno, process: 'Measurement', open: true, closeReason: null, closedByUserId: null },
            ])
            const [closed] = await setup.query<{ ordered: boolean; recent: boolean }>(
                `select "closedAt" >= "openedAt" as ordered,
                        "closedAt" between (now() at time zone 'utc') - interval '1 minute' and (now() at time zone 'utc') as recent
                 from main."WpAgentSession" where id = 1`,
            )
            expect(closed).toEqual({ ordered: true, recent: true })
        })

        it('takes over from the same user, and opens without an open session', async () => {
            await ok(openSession(1, anna))
            await ok(openSession(1, anna, { takeOver: true }))
            await ok(openSession(2, bruno, { takeOver: true }))

            expect((await sessionRows()).map((row) => [row.machineId, row.userId, row.open, row.closeReason, row.closedByUserId])).toEqual([
                [1, anna, false, 'TakenOver', anna],
                [1, anna, true, null, null],
                [2, bruno, true, null, null],
            ])
        })

        it('gives one session for two opens at the same moment; the second gets the text of the held machine', async () => {
            // Without the lock of the machine, both would read "no open session", and the unique index would refuse the
            // second insert with the generic text of a unique violation.
            const [first, second] = await inOrderBehindLock(
                'WpAgentSession',
                () => openSession(1, anna),
                () => openSession(1, bruno),
            )

            expect(first.status, first.error.message).toBe('Success')
            expect(second).toMatchObject({ status: 'BadRequest', error: { message: 'Wafer probe machine 1 is held by session 1' } })
            expect((await sessionRows()).map((row) => [row.userId, row.open])).toEqual([[anna, true]])
        })

    })

    // ── CloseWpAgentSession ───────────────────────────────────────

    describe('CloseWpAgentSession', () => {

        it('closes the open session as Closed by the user of the header', async () => {
            const opened = (await ok(openSession(1, anna))).entity

            const reply = await closeSession(1, 1, 'Closed', bruno)

            expect(reply).toMatchObject({ type: 'CloseWpAgentSessionReply', status: 'Success' })
            const closed = reply.data!.entity
            expect(Object.keys(closed)).toEqual(SESSION_KEYS)
            expect(closed).toEqual({
                ...opened, closedAt: expect.stringMatching(ISO_DATE_TIME), closeReason: 'Closed', closedByUserId: bruno,
            })
            expect(await stamp('WpAgentSession', 'closedAt', 1)).toEqual({ text: closed.closedAt, recent: true })
            expect(await sessionRows()).toEqual([
                { id: 1, machineId: 1, userId: anna, process: 'Manual', open: false, closeReason: 'Closed', closedByUserId: bruno },
            ])
        })

        it('closes as AgentRestart without a header: no user closed it', async () => {
            await ok(openSession(1, anna))

            const closed = (await ok(closeSession(1, 1, 'AgentRestart', null))).entity

            expect(closed).toMatchObject({ closeReason: 'AgentRestart', closedByUserId: null })
            expect(await sessionRows()).toEqual([
                { id: 1, machineId: 1, userId: anna, process: 'Manual', open: false, closeReason: 'AgentRestart', closedByUserId: null },
            ])
        })

        it('closes with the user of the header for AgentRestart too, and lets the machine be opened again', async () => {
            await ok(openSession(1, anna))
            await ok(closeSession(1, 1, 'AgentRestart', anna))

            const again = (await ok(openSession(1, bruno))).entity

            expect(again).toMatchObject({ id: 2, userId: bruno, closedAt: null })
            expect((await sessionRows()).map((row) => [row.open, row.closeReason, row.closedByUserId])).toEqual([
                [false, 'AgentRestart', anna],
                [true, null, null],
            ])
        })

        it('refuses TakenOver and any other reason, a missing sessionId and an unknown machine', async () => {
            await ok(openSession(1, anna))
            const cases: [Record<string, unknown>, string, string][] = [
                [
                    { wpMachineId: 1, sessionId: 1, reason: 'TakenOver' },
                    'BadRequest', 'reason must be one of the following values: Closed, AgentRestart',
                ],
                [{ wpMachineId: 1, sessionId: 1, reason: 'Done' }, 'BadRequest', 'reason must be one of the following values'],
                [{ wpMachineId: 1, reason: 'Closed' }, 'BadRequest', 'sessionId'],
                [{ wpMachineId: 999, sessionId: 1, reason: 'Closed' }, 'NotFound', 'Wafer probe machine 999 not found'],
            ]
            for (const [data, status, message] of cases) {
                const reply = await send('CloseWpAgentSession', data, anna)
                expect(reply.status, message).toBe(status)
                expect(reply.error.message).toContain(message)
            }
            expect((await sessionRows()).map((row) => row.open)).toEqual([true])
        })

        it('refuses a close that comes at the same moment as a take-over, after it', async () => {
            // Without the lock of the machine, the close would read session 1 as open, wait for the row, and then
            // overwrite the `TakenOver` of the take-over (or be overwritten by it), and answer `Success`.
            await ok(openSession(1, anna))

            const [takenOver, closed] = await inOrderBehindLock(
                'WpAgentSession',
                () => openSession(1, bruno, { takeOver: true }),
                () => closeSession(1, 1, 'Closed', anna),
            )

            expect(takenOver.status, takenOver.error.message).toBe('Success')
            expect(closed).toMatchObject({
                status: 'BadRequest', error: { message: 'Session 1 is not the open session of wafer probe machine 1' },
            })
            expect((await sessionRows()).map((row) => [row.id, row.open, row.closeReason, row.closedByUserId])).toEqual([
                [1, false, 'TakenOver', bruno],
                [2, true, null, null],
            ])
        })

        it('refuses a session that is not the open one: unknown, closed, or of another machine', async () => {
            await ok(openSession(1, anna))
            await ok(openSession(1, bruno, { takeOver: true }))
            await ok(openSession(2, anna))

            const cases: [number, number, string][] = [
                [1, 99, 'Session 99 is not the open session of wafer probe machine 1'],
                [1, 1, 'Session 1 is not the open session of wafer probe machine 1'],
                [1, 3, 'Session 3 is not the open session of wafer probe machine 1'],
                [2, 2, 'Session 2 is not the open session of wafer probe machine 2'],
            ]
            for (const [machineId, sessionId, message] of cases) {
                expect(await closeSession(machineId, sessionId)).toMatchObject({ status: 'BadRequest', error: { message } })
            }
            expect((await sessionRows()).map((row) => [row.id, row.open, row.closeReason])).toEqual([
                [1, false, 'TakenOver'],
                [2, true, null],
                [3, true, null],
            ])
        })

        it('refuses a close of a machine without an open session', async () => {
            expect(await closeSession(1, 1)).toMatchObject({
                status: 'BadRequest', error: { message: 'Session 1 is not the open session of wafer probe machine 1' },
            })
        })

    })

    // ── AddWpAgentWaferAlignment ──────────────────────────────────

    describe('AddWpAgentWaferAlignment', () => {

        it('records an alignment of the current load, with the user of the request', async () => {
            await ok(loadWafer(1, 1))
            await ok(openSession(1, anna))

            const reply = await addAlignment(1, 1)

            expect(reply).toMatchObject({ type: 'AddWpAgentWaferAlignmentReply', status: 'Success' })
            const alignment = reply.data!.entity
            expect(Object.keys(alignment)).toEqual(ALIGNMENT_KEYS)
            expect(alignment).toEqual({
                id: 1, wpMachineId: 1, waferLoadId: 1, ...ALIGNMENT, alignedAt: expect.stringMatching(ISO_DATE_TIME), alignedByUserId: anna,
            })
            expect(await stamp('WpAgentWaferAlignment', 'alignedAt', 1)).toEqual({ text: alignment.alignedAt, recent: true })
            expect(await alignmentRows()).toEqual([{ id: 1, waferLoadId: 1, machineId: 1, ...ALIGNMENT, alignedByUserId: anna }])
        })

        it('records no user for a request without the header', async () => {
            await ok(loadWafer(1, 1))
            await ok(openSession(1, anna))

            expect((await ok(addAlignment(1, 1, {}, null))).entity.alignedByUserId).toBeNull()
            expect((await alignmentRows()).map((row) => row.alignedByUserId)).toEqual([null])
        })

        it('refuses a missing sessionId and bad values', async () => {
            await ok(loadWafer(1, 1))
            await ok(openSession(1, anna))
            const cases: [Record<string, unknown>, string][] = [
                [{ sessionId: undefined }, 'sessionId must be an integer number'],
                [{ sessionId: null }, 'sessionId must be an integer number'],
                [{ projectName: '' }, 'data: projectName must be 1 to 255 characters long'],
                [{ alignmentProject: 'x'.repeat(256) }, 'data: alignmentProject must be 1 to 255 characters long'],
                [{ alignDieCol: 1.5 }, 'alignDieCol must be an integer number'],
                [{ alignDieRow: 2147483648 }, 'alignDieRow must not be greater than 2147483647'],
                [{ alignDieRow: undefined }, 'alignDieRow'],
                [{ note: 'x' }, 'property note should not exist'],
            ]
            for (const [extra, message] of cases) {
                const reply = await addAlignment(1, 1, extra)
                expect(reply.status, message).toBe('BadRequest')
                expect(reply.error.message).toContain(message)
            }
            expect(await alignmentRows()).toEqual([])
        })

        it('refuses a machine without a current load: nothing loaded, unloaded, or a wafer without a load row', async () => {
            await ok(openSession(1, anna))
            const noLoad = 'Wafer probe machine 1 has no loaded wafer with a load record: record the wafer again'

            expect(await addAlignment(1, 1)).toMatchObject({ status: 'BadRequest', error: { message: noLoad } })

            await ok(loadWafer(1, 1, { sessionId: 1 }))
            await ok(loadWafer(1, null, { sessionId: 1 }))
            expect(await addAlignment(1, 1)).toMatchObject({ status: 'BadRequest', error: { message: noLoad } })

            await setup.query('update main."WaferProbeMachine" set "loadedWaferId" = 2, "loadedWaferOrientation" = \'North\' where id = 1')
            expect(await addAlignment(1, 1)).toMatchObject({ status: 'BadRequest', error: { message: noLoad } })
            expect(await alignmentRows()).toEqual([])
        })

        it('answers NotFound for an unknown machine', async () => {
            expect(await addAlignment(999, 1)).toMatchObject({
                status: 'NotFound', error: { message: 'Wafer probe machine 999 not found' },
            })
        })

        it('refuses an alignment that comes at the same moment as a take-over, after it', async () => {
            // Without the lock of the machine, the alignment would read session 1 as open and be written for it.
            await ok(loadWafer(1, 1))
            await ok(openSession(1, anna))

            const [takenOver, aligned] = await inOrderBehindLock(
                'WpAgentSession',
                () => openSession(1, bruno, { takeOver: true }),
                () => addAlignment(1, 1),
            )

            expect(takenOver.status, takenOver.error.message).toBe('Success')
            expect(aligned).toMatchObject({
                status: 'BadRequest', error: { message: 'Session 1 is not the open session of wafer probe machine 1' },
            })
            expect(await alignmentRows()).toEqual([])
        })

        it('leaves the alignment behind after a new load of the same wafer, and after a load of another wafer', async () => {
            await ok(loadWafer(1, 1))
            await ok(openSession(1, anna))
            await ok(addAlignment(1, 1))

            await ok(loadWafer(1, 1, { sessionId: 1 }))
            expect(await operatingDataOf('WPMIT')).toMatchObject({ loadedWaferLoadId: 2, alignment: null })

            const second = (await ok(addAlignment(1, 1, { alignDieCol: 7 }))).entity
            expect(second).toMatchObject({ id: 2, waferLoadId: 2 })
            expect((await operatingDataOf('WPMIT')).alignment).toEqual(second)

            await ok(loadWafer(1, 2, { sessionId: 1 }))
            expect(await operatingDataOf('WPMIT')).toMatchObject({ loadedWaferLoadId: 3, alignment: null })
            expect((await alignmentRows()).map((row) => row.waferLoadId)).toEqual([1, 2])
        })

    })

    // ── The guard of the open session ─────────────────────────────

    describe('The guard', () => {

        /** `table` is the history table that the write adds a row to. */
        const SETUP_WRITES = [
            {
                type: 'UpdateWpMachineLoadedWafer',
                data: { wpMachineId: 1, loadedWaferId: 1, loadedWaferOrientation: 'North' },
                table: 'WaferLoadedInMachine',
                written: async () => (await loadRows()).length,
                after: { loadedWaferId: 1, loadedWaferOrientation: 'North' },
            },
            {
                type: 'UpdateWpMachineInstalledProbeCard',
                data: { wpMachineId: 1, installedProbeCardId: 1, installedProbeCardOrientation: 'West' },
                table: 'ProbeCardInstalledInMachine',
                written: async () => (await installRows()).length,
                after: { installedProbeCardId: 1, installedProbeCardOrientation: 'West' },
            },
        ]

        const EMPTY_MACHINE = {
            loadedWaferId: null, loadedWaferOrientation: null, installedProbeCardId: null, installedProbeCardOrientation: null,
        }

        for (const write of SETUP_WRITES) {

            describe(write.type, () => {

                function setupWrite(sessionId?: number | null) {
                    const data = sessionId === undefined ? write.data : { ...write.data, sessionId }
                    return send<MachineReply>(write.type, data, anna)
                }

                it('passes without an open session and without sessionId (null is the same as absent)', async () => {
                    expect((await setupWrite()).status).toBe('Success')
                    expect((await setupWrite(null)).status).toBe('Success')

                    expect(await write.written()).toBe(2)
                    expect(await machineRow(1)).toMatchObject(write.after)
                })

                it('refuses a sessionId without an open session', async () => {
                    expect(await setupWrite(1)).toMatchObject({
                        status: 'BadRequest', error: { message: 'Session 1 is not the open session of wafer probe machine 1' },
                    })
                    expect(await write.written()).toBe(0)
                    expect(await machineRow(1)).toEqual(EMPTY_MACHINE)
                })

                it('refuses a write without sessionId while a session holds the machine', async () => {
                    await ok(openSession(1, anna))

                    expect(await setupWrite()).toMatchObject({
                        status: 'BadRequest',
                        error: { message: 'Wafer probe machine 1 is held by session 1: the change must carry its sessionId' },
                    })
                    expect(await write.written()).toBe(0)
                    expect(await machineRow(1)).toEqual(EMPTY_MACHINE)
                })

                it('refuses the sessionId of another session while a session holds the machine', async () => {
                    await ok(openSession(2, anna))
                    await ok(openSession(1, bruno))

                    expect(await setupWrite(1)).toMatchObject({
                        status: 'BadRequest', error: { message: 'Session 1 is not the open session of wafer probe machine 1' },
                    })
                    expect(await write.written()).toBe(0)
                })

                it('passes with the sessionId of the open session, and records the user of the request', async () => {
                    await ok(openSession(1, bruno))

                    const reply = await setupWrite(1)

                    expect(reply.status, reply.error.message).toBe('Success')
                    expect(reply.data!.entity).toMatchObject({ id: 1, ...write.after })
                    expect(await write.written()).toBe(1)
                    expect(await machineRow(1)).toMatchObject(write.after)
                })

                it('refuses a write without sessionId that comes at the same moment as an open, after the open', async () => {
                    // Without the lock of the machine, the write would read "no open session" and not wait for the open.
                    const [opened, written] = await inOrderBehindLock('WpAgentSession', () => openSession(1, anna), () => setupWrite())

                    expect(opened.status, opened.error.message).toBe('Success')
                    expect(written).toMatchObject({
                        status: 'BadRequest',
                        error: { message: 'Wafer probe machine 1 is held by session 1: the change must carry its sessionId' },
                    })
                    expect(await write.written()).toBe(0)
                    expect(await machineRow(1)).toEqual(EMPTY_MACHINE)
                })

                it('writes a write without sessionId that comes at the same moment as an open, before the open', async () => {
                    const [written, opened] = await inOrderBehindLock(write.table, () => setupWrite(), () => openSession(1, anna))

                    expect(written.status, written.error.message).toBe('Success')
                    expect(opened.status, opened.error.message).toBe('Success')
                    // The row of the earlier transaction has the lower transaction id (`xmin`): the setup row came first.
                    const [order] = await setup.query<{ setupFirst: boolean }>(
                        `select (select xmin::text::bigint from main."${write.table}")
                              < (select xmin::text::bigint from main."WpAgentSession") as "setupFirst"`,
                    )
                    expect(order).toEqual({ setupFirst: true })
                })

            })

        }

        it('applies to AddWpAgentWaferAlignment: another session is refused, its own session passes', async () => {
            await ok(loadWafer(1, 1))
            await ok(openSession(2, anna))
            await ok(openSession(1, bruno))

            expect(await addAlignment(1, 1)).toMatchObject({
                status: 'BadRequest', error: { message: 'Session 1 is not the open session of wafer probe machine 1' },
            })
            expect((await addAlignment(1, 2)).status).toBe('Success')
            expect((await alignmentRows()).length).toBe(1)
        })

        it('applies to AddWpAgentWaferAlignment: a sessionId without an open session is refused', async () => {
            await ok(loadWafer(1, 1))

            expect(await addAlignment(1, 1)).toMatchObject({
                status: 'BadRequest', error: { message: 'Session 1 is not the open session of wafer probe machine 1' },
            })
            expect(await alignmentRows()).toEqual([])
        })

        it('is the last check: the other checks of each message answer first', async () => {
            await ok(openSession(1, anna))
            const cases: [string, Record<string, unknown>, string, string][] = [
                ['UpdateWpMachineLoadedWafer', { wpMachineId: 1, loadedWaferId: 999, loadedWaferOrientation: 'North', sessionId: 7 },
                    'BadRequest', 'Wafer 999 does not exist'],
                ['UpdateWpMachineLoadedWafer', { wpMachineId: 1, loadedWaferId: 1, loadedWaferOrientation: 'Up', sessionId: 7 },
                    'BadRequest', 'Up is not a value of the waferMapOrientation enum'],
                ['UpdateWpMachineLoadedWafer', { wpMachineId: 1, loadedWaferId: 1, sessionId: 7 },
                    'BadRequest', 'data.loadedWaferOrientation is required to load a wafer'],
                ['UpdateWpMachineLoadedWafer', { wpMachineId: 1, loadedWaferId: null, sessionId: 7 },
                    'BadRequest', 'No wafer is loaded in wafer probe machine 1'],
                ['UpdateWpMachineLoadedWafer', { wpMachineId: 999, loadedWaferId: 1, loadedWaferOrientation: 'North', sessionId: 7 },
                    'NotFound', 'Wafer probe machine 999 not found'],
                ['UpdateWpMachineLoadedWafer', { wpMachineId: 1, loadedWaferId: 1, loadedWaferOrientation: 'North', sessionId: 'one' },
                    'BadRequest', 'sessionId must be an integer number'],
                ['UpdateWpMachineInstalledProbeCard', { wpMachineId: 1, installedProbeCardId: 999, sessionId: 7 },
                    'BadRequest', 'Probe card 999 does not exist'],
                [
                    'UpdateWpMachineInstalledProbeCard',
                    { wpMachineId: 1, installedProbeCardId: 1, installedProbeCardOrientation: 'Up', sessionId: 7 },
                    'BadRequest', 'Up is not a value of the waferMapOrientation enum',
                ],
                ['UpdateWpMachineInstalledProbeCard', { wpMachineId: 1, installedProbeCardId: 1, session: 1 },
                    'BadRequest', 'property session should not exist'],
                ['AddWpAgentWaferAlignment', { wpMachineId: 1, sessionId: 7, ...ALIGNMENT },
                    'BadRequest', 'Wafer probe machine 1 has no loaded wafer with a load record: record the wafer again'],
                ['AddWpAgentWaferAlignment', { wpMachineId: 999, sessionId: 7, ...ALIGNMENT },
                    'NotFound', 'Wafer probe machine 999 not found'],
                ['AddWpAgentWaferAlignment', { wpMachineId: 1, sessionId: 7, ...ALIGNMENT, alignDieCol: 1.5 },
                    'BadRequest', 'alignDieCol must be an integer number'],
            ]
            for (const [type, data, status, message] of cases) {
                const reply = await send(type, data, anna)
                expect(reply.status, message).toBe(status)
                expect(reply.error.message).toContain(message)
            }
            expect(await loadRows()).toEqual([])
            expect(await installRows()).toEqual([])
            expect(await alignmentRows()).toEqual([])
        })

    })

    // ── The rules that the database keeps ─────────────────────────

    describe('The schema', () => {

        async function insertSession(values: string): Promise<void> {
            await setup.query(
                `insert into main."WpAgentSession" ("machineId", "userId", process, "closedAt", "closeReason") values ${values}`,
            )
        }

        it('keeps at most one open session per machine, and any number of closed ones', async () => {
            await insertSession('(1, 1, \'Manual\', localtimestamp, \'Closed\'), (1, 1, \'Manual\', localtimestamp, \'Closed\')')
            await insertSession('(1, 1, \'Manual\', null, null), (2, 1, \'Manual\', null, null)')

            await expect(insertSession('(1, 2, \'Manual\', null, null)')).rejects.toThrow('WpAgentSession_machineId_open_idx')
            expect((await sessionRows()).length).toBe(4)
        })

        it('keeps closedAt and closeReason both null or both set', async () => {
            await expect(insertSession('(1, 1, \'Manual\', localtimestamp, null)')).rejects.toThrow('WpAgentSession_closed_check')
            await expect(insertSession('(1, 1, \'Manual\', null, \'Closed\')')).rejects.toThrow('WpAgentSession_closed_check')
            expect(await sessionRows()).toEqual([])
        })

    })

})
