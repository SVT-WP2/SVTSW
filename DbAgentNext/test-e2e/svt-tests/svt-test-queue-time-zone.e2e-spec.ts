import { EpicSvtDutEntityName, EpicSvtTestResultStatus } from 'svt-ts-types'
import {
    EpicSvtTestEntity,
    SvtDbAgentKafka,
    SvtDbAgentKafkaSvtTests,
    SvtDbAgentKafkaSvtTestSetups,
    SvtDbAgentKafkaSvtTestTypes,
    SvtDbAgentKafkaWafers,
    SvtDbAgentKafkaWaferTypes,
} from 'svt-ts-types/kafka'

import { asE2eUser, createE2eUser, E2eRequest, SVT_TEST_SETUP_CREATE, SVT_TEST_TYPE_CREATE, TestSetup } from '../utils'


/** One die: ASIC 1 `W-1_0_0` (MOSAIX). */
const ONE_DIE_MAP = JSON.stringify({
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

type ListReply = SvtDbAgentKafka.PageReplyMessageData<EpicSvtTestEntity>

/**
 * The two time stamps of the queue of the tests (`queuedAt` of `QueueSvtTests`, and the `finishedAt` of a test that
 * `FinishQueuedSvtTests` ends) are UTC whatever the `TimeZone` of the database session (`docs/database-schema.md` §1), as
 * the time stamps of the WP agent (`test-e2e/wp-agent/wp-agent-time-zone.e2e-spec.ts`). Here every connection of the
 * agent runs in `ZONE`: `pg` reads `PGOPTIONS` for each new connection, and `TestSetup` sets it before the application
 * boots and restores it at the end. In such a session `CURRENT_TIMESTAMP` or `LOCALTIMESTAMP` written into a `timestamp`
 * column stores the wall time of `ZONE`.
 */
describe('The time stamps of the queue in a database session that is not UTC (e2e)', () => {

    const setup = new TestSetup({ env: { PGOPTIONS: `-c TimeZone=${ZONE}` } })

    let anna: number

    beforeAll(() => setup.init())
    afterAll(() => setup.close())

    /** ASIC 1, test type 1 with configuration 1, test setup 1 with configuration 1, user Anna. */
    beforeEach(async () => {
        await setup.clearDatabase()
        for (const message of [
            new SvtDbAgentKafkaWaferTypes.CreateWaferTypeMessage({
                create: { name: 'One', engineeringRun: 'ER1', foundry: 'TowerSemiconductor', technology: 'TPSCo65', waferMap: ONE_DIE_MAP },
            }),
            new SvtDbAgentKafkaWafers.CreateWaferMessage({
                create: {
                    serialNumber: 'W-1', batchNumber: 1, thinningDate: null, dicingDate: null, productionDate: null,
                    waferTypeId: 1, generalLocation: 'CERN',
                },
            }),
            new SvtDbAgentKafkaSvtTestTypes.CreateSvtTestTypeMessage({ create: SVT_TEST_TYPE_CREATE }),
            new SvtDbAgentKafkaSvtTestSetups.CreateSvtTestSetupMessage({ create: SVT_TEST_SETUP_CREATE }),
        ]) {
            await ok(message)
        }
        anna = await createE2eUser(setup, 'anna', 'Anna Rossi')
    })

    async function ok<T = Record<string, any>>(message: E2eRequest, userId?: number): Promise<T> {
        const reply = await setup.send<T>(message, userId === undefined ? undefined : asE2eUser(userId))
        expect(reply.status, `${message.type}: ${reply.error.message}`).toBe('Success')
        return reply.data
    }

    async function listed(id: number): Promise<EpicSvtTestEntity> {
        return (await ok<ListReply>(new SvtDbAgentKafkaSvtTests.GetAllSvtTestsMessage({ filter: { ids: [id] } }))).items[0]
    }

    /** The stamp as the database holds it, in the text of a reply. */
    async function storedStamp(column: string, id: number): Promise<string> {
        const [row] = await setup.query<{ text: string }>(
            `select to_char("${column}", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as text from main."SvtTestList" where id = ?`,
            [id],
        )
        return row.text
    }

    function expectNow(stamp: string | null, before: number): void {
        expect(stamp).not.toBeNull()
        const time = Date.parse(stamp)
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

    it('stamps queuedAt and the finishedAt of a test that is ended in the queue in UTC', async () => {
        const create = { dutEntityName: EpicSvtDutEntityName.Asic, dutId: 1, testTypeConfigId: 1, testSetupConfigId: 1 }
        await ok(new SvtDbAgentKafkaSvtTests.CreateSvtTestMessage({ create }))
        await ok(new SvtDbAgentKafkaSvtTests.CreateSvtTestMessage({ create }))
        const before = Date.now()

        await ok(new SvtDbAgentKafkaSvtTests.QueueSvtTestsMessage({ ids: [1, 2] }), anna)
        await ok(new SvtDbAgentKafkaSvtTests.FinishQueuedSvtTestsMessage({
            ids: [2], testResultStatus: EpicSvtTestResultStatus.Cancelled, resultMessage: 'Cancelled in the queue',
        }))

        const queued = await listed(1)
        const ended = await listed(2)
        for (const stamp of [queued.queuedAt, ended.queuedAt, ended.finishedAt]) {
            expectNow(stamp, before)
        }
        expect(ended).toMatchObject({ testResultStatus: 'CANCELLED', startedAt: null })
        expect(await storedStamp('queuedAt', 1)).toBe(queued.queuedAt)
        expect(await storedStamp('queuedAt', 2)).toBe(ended.queuedAt)
        expect(await storedStamp('finishedAt', 2)).toBe(ended.finishedAt)
    })

})
