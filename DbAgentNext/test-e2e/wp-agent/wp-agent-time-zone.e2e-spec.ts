import {
    SvtDbAgentKafkaWafers,
    SvtDbAgentKafkaWaferTypes,
    SvtDbAgentKafkaWpAgent,
    SvtDbAgentKafkaWpMachines,
} from 'svt-ts-types/kafka'

import { SvtDbAgentNextReply } from '../../src/modules/dispatch'
import { asE2eUser, createE2eUser, TestSetup, WP_MACHINE_CREATE } from '../utils'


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

/** A zone that is never UTC: one hour ahead in winter, two in summer. */
const ZONE = 'Europe/Zurich'

/**
 * How far a stamp may be from the test's own clock. A stamp in the wall time of `ZONE` would be an hour or more away;
 * the margin only covers the clock of a database in a container or a virtual machine.
 */
const CLOCK_MARGIN_MS = 30_000

type SessionReply = SvtDbAgentKafkaWpAgent.OpenWpAgentSessionReplyMessageData
type AlignmentReply = SvtDbAgentKafkaWpAgent.AddWpAgentWaferAlignmentReplyMessageData

/**
 * The time stamps of the WP agent (`openedAt`, `closedAt`, `alignedAt`) are UTC whatever the `TimeZone` of the
 * database session (`docs/database-schema.md` §1). Here every connection of the agent runs in `ZONE`: `pg` reads
 * `PGOPTIONS` for each new connection, and `TestSetup` sets it before the application boots and restores it at the
 * end. In such a session `CURRENT_TIMESTAMP` written into a `timestamp` column stores the wall time of `ZONE`.
 */
describe('WP agent time stamps in a database session that is not UTC (e2e)', () => {

    const setup = new TestSetup({ env: { PGOPTIONS: `-c TimeZone=${ZONE}` } })

    let anna: number
    let bruno: number

    beforeAll(() => setup.init())
    afterAll(() => setup.close())

    /** Machine 1, wafer 1 loaded in it, users 1 and 2. */
    beforeEach(async () => {
        await setup.clearDatabase()
        await ok(setup.send(new SvtDbAgentKafkaWpMachines.CreateWpMachineMessage({ create: WP_MACHINE_CREATE })))
        await ok(setup.send(new SvtDbAgentKafkaWaferTypes.CreateWaferTypeMessage({
            create: { name: 'Small', engineeringRun: 'ER1', foundry: 'TowerSemiconductor', technology: 'TPSCo65', waferMap: SMALL_MAP },
        })))
        await ok(setup.send(new SvtDbAgentKafkaWafers.CreateWaferMessage({
            create: {
                serialNumber: 'W-1', batchNumber: 1, thinningDate: null, dicingDate: null, productionDate: null,
                waferTypeId: 1, generalLocation: 'CERN',
            },
        })))
        await ok(send('UpdateWpMachineLoadedWafer', { wpMachineId: 1, loadedWaferId: 1, loadedWaferOrientation: 'North' }))
        anna = await createE2eUser(setup, 'anna', 'Anna Rossi')
        bruno = await createE2eUser(setup, 'bruno', 'Bruno Weber')
    })

    async function ok<T>(pending: Promise<SvtDbAgentNextReply<T>>): Promise<T> {
        const reply = await pending
        expect(reply.status, reply.error.message).toBe('Success')
        return reply.data as T
    }

    function send<T>(type: string, data: unknown, userId?: number): Promise<SvtDbAgentNextReply<T>> {
        return setup.send<T>({ type, data }, userId === undefined ? undefined : asE2eUser(userId))
    }

    /** The stamp as the database holds it, in the text of a reply. */
    async function storedStamp(table: string, column: string, id: number): Promise<string> {
        const [row] = await setup.query<{ text: string }>(
            `select to_char("${column}", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as text from main."${table}" where id = ?`,
            [id],
        )
        return row.text
    }

    function expectNow(stamp: string | null, before: number): void {
        expect(stamp).not.toBeNull()
        const time = Date.parse(stamp!)
        expect(time).toBeGreaterThanOrEqual(before - CLOCK_MARGIN_MS)
        expect(time).toBeLessThanOrEqual(Date.now() + CLOCK_MARGIN_MS)
    }

    it('runs the connections of the agent in a zone where CURRENT_TIMESTAMP is not the time in UTC', async () => {
        const [row] = await setup.query<{ zone: string; aheadSeconds: number }>(
            `select current_setting('TimeZone') as zone,
                    extract(epoch from (current_timestamp::timestamp - (now() at time zone 'utc')))::int as "aheadSeconds"`,
        )

        expect(row.zone).toBe(ZONE)
        expect(row.aheadSeconds).toBeGreaterThanOrEqual(3600)
    })

    it('stamps openedAt, closedAt (a take-over and a close) and alignedAt in UTC', async () => {
        const before = Date.now()

        const first = (await ok(send<SessionReply>('OpenWpAgentSession', { wpMachineId: 1, process: 'Manual' }, anna))).entity
        const alignment = (await ok(send<AlignmentReply>('AddWpAgentWaferAlignment', {
            wpMachineId: 1, sessionId: first.id, projectName: 'MOSAIX_work', alignmentProject: 'MOSAIX_align',
            alignDieCol: 3, alignDieRow: 2,
        }, anna))).entity
        const second = (await ok(send<SessionReply>('OpenWpAgentSession', {
            wpMachineId: 1, process: 'Manual', takeOver: true,
        }, bruno))).entity
        const closed = (await ok(send<SessionReply>('CloseWpAgentSession', {
            wpMachineId: 1, sessionId: second.id, reason: 'Closed',
        }, bruno))).entity
        // The take-over closed the first session: its `closedAt` is in no reply, so it is read from the row.
        const takenOverAt = await storedStamp('WpAgentSession', 'closedAt', first.id)

        for (const stamp of [first.openedAt, alignment.alignedAt, second.openedAt, takenOverAt, closed.closedAt]) {
            expectNow(stamp, before)
        }
        expect(await storedStamp('WpAgentSession', 'openedAt', first.id)).toBe(first.openedAt)
        expect(await storedStamp('WpAgentSession', 'closedAt', second.id)).toBe(closed.closedAt)
        expect(await storedStamp('WpAgentWaferAlignment', 'alignedAt', alignment.id)).toBe(alignment.alignedAt)
    })

})
