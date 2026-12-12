import { EpicSvtTestType, EpicWpProject } from 'svt-ts-types'
import {
    EpicSvtTestEntity,
    SvtDbAgentKafka,
    SvtDbAgentKafkaSvtTests,
    SvtDbAgentKafkaSvtTestSetups,
    SvtDbAgentKafkaSvtTestTypes,
    SvtDbAgentKafkaWaferTypes,
    SvtDbAgentKafkaWpMachines,
    SvtDbAgentKafkaWpProjects,
} from 'svt-ts-types/kafka'

import { SVT_DB_MIGRATIONS } from '../../src/migrations'
import { SVT_TEST_SETUP_CREATE, SVT_TEST_TYPE_CREATE, TestSetup, WP_MACHINE_CREATE } from '../utils'


const MIGRATION_8 = 'Migration20261211000008_wp_project_alignment'
const MIGRATION_9 = 'Migration20261212000009_svt_test_processing'

/** What each migration from 8 on changed, undone: the SQL that gives back the database from before it. */
const UNDO: Record<string, string[]> = {
    [MIGRATION_8]: ['alter table main."WaferProbeProject" drop column "alignmentProjectName"'],
    [MIGRATION_9]: [
        'alter table main."SvtTestType" drop constraint "SvtTestType_family_check"',
        'alter table main."SvtTestType" drop column family, drop column "familyTestType"',
        'alter table main."SvtTestList" drop column "resultMessage"',
    ],
}

/**
 * Takes the database back to before the migration `name`: the records of `name` and of every later migration are
 * deleted, and with `undo` their changes are undone too, the latest first. Returns the names that the next start
 * applies: `name` and every later one, in the order of the list, so that the records keep that order. A later
 * migration without an entry in `UNDO` fails the test: add it there.
 */
async function forgetFrom(setup: TestSetup, name: string, { undo }: { undo: boolean }): Promise<string[]> {
    const names = SVT_DB_MIGRATIONS.map((migration) => migration.name)
    const forgotten = names.slice(names.indexOf(name))
    for (const migration of [...forgotten].reverse()) {
        if (undo) {
            const steps = UNDO[migration]
            if (!steps) {
                throw new Error(`No undo for ${migration}: add it to UNDO`)
            }
            for (const sql of steps) {
                await setup.query(sql)
            }
        }
        await setup.query('delete from main.mikro_orm_migrations where name = ?', [migration])
    }
    return forgotten
}


describe('Migrations at start (e2e)', () => {

    const setup = new TestSetup()

    beforeAll(() => setup.init())
    afterAll(() => setup.close())

    it('records every migration of the list in the database, in order', async () => {
        const rows = await setup.query<{ name: string }>('select name from main.mikro_orm_migrations order by id')

        expect(rows.map((row) => row.name)).toEqual(SVT_DB_MIGRATIONS.map((migration) => migration.name))
    })

    it('applies nothing at the next start', async () => {
        expect(await setup.migrate()).toEqual([])
    })

})

describe('Migrations at start, on a database that does not exist (e2e)', () => {

    const MISSING_DATABASE = 'svt_sw_db_missing_e2e_test'
    const setup = new TestSetup()
    const missing = new TestSetup({ env: { SVT_DB_AGENT_DB_NAME: MISSING_DATABASE } })

    beforeAll(async () => {
        await setup.init()
        // The precondition: an agent without the check creates the database, and it stays after that run.
        await setup.query(`drop database if exists "${MISSING_DATABASE}"`)
    })

    afterAll(async () => {
        await missing.close()
        await setup.close()
    })

    it('ends the start and does not create the database', async () => {
        await expect(missing.init()).rejects.toThrow(`database "${MISSING_DATABASE}" does not exist`)

        const databases = await setup.query(`select datname from pg_database where datname = '${MISSING_DATABASE}'`)
        expect(databases).toEqual([])
    })

})

describe('Migration 8 on a database with projects from before it (e2e)', () => {

    const SMALL_MAP = JSON.stringify({
        Groups: { Group_0: [{ PosInGroup: 0, FamilyType: 'NKF7' }] },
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
    const setup = new TestSetup()

    beforeAll(() => setup.init())
    afterAll(async () => {
        // Whatever happened, the next spec finds the latest schema.
        await setup.migrate()
        await setup.close()
    })

    /** A project as the release before migration 8 writes it: it does not name `alignmentProjectName`. */
    async function insertOldProject(name: string, alignmentDie: string | null): Promise<void> {
        await setup.query(
            `insert into main."WaferProbeProject"
                ("wpMachineId", "waferTypeId", "asicFamilyType", orientation, name, "alignmentDie", "homeDie", "local2GlobalMap")
             values (1, 1, 'NKF7', 'North', ?, ?, '3.3', '{"field": "value"}')`,
            [name, alignmentDie],
        )
    }

    it('adds alignmentProjectName as NULL to every row, changes no die, and the list returns the rows as they are', async () => {
        await setup.clearDatabase()
        for (const message of [
            new SvtDbAgentKafkaWpMachines.CreateWpMachineMessage({ create: WP_MACHINE_CREATE }),
            new SvtDbAgentKafkaWaferTypes.CreateWaferTypeMessage({
                create: { name: 'NKF7', engineeringRun: 'ER1', foundry: 'TowerSemiconductor', technology: 'TPSCo65', waferMap: SMALL_MAP },
            }),
        ]) {
            const reply = await setup.send(message)
            expect(reply.status, reply.error.message).toBe('Success')
        }
        // The database before migration 8: no column, and no record of the migration (nor of the later ones).
        const pending = await forgetFrom(setup, MIGRATION_8, { undo: true })
        await insertOldProject('Old_Project_1', '1.1')
        await insertOldProject('Old_Project_2', null)
        await insertOldProject('Old_Project_3', '-1,1')

        expect(pending[0]).toBe(MIGRATION_8)
        expect(await setup.migrate()).toEqual(pending)

        const column = await setup.query(
            `select data_type, character_maximum_length as length, is_nullable, column_default from information_schema.columns
             where table_schema = 'main' and table_name = 'WaferProbeProject' and column_name = 'alignmentProjectName'`,
        )
        expect(column).toEqual([{ data_type: 'character varying', length: 100, is_nullable: 'YES', column_default: null }])
        const reply = await setup.send<SvtDbAgentKafka.PageReplyMessageData<EpicWpProject>>(
            new SvtDbAgentKafkaWpProjects.GetAllWpProjectsMessage({}),
        )
        expect(reply.status, reply.error.message).toBe('Success')
        const map = '{"field": "value"}'
        expect(reply.data.items.map(({ name, alignmentDie, homeDie, alignmentProjectName, local2GlobalMap }) => (
            { name, alignmentDie, homeDie, alignmentProjectName, local2GlobalMap }
        ))).toEqual([
            { name: 'Old_Project_1', alignmentDie: '1.1', homeDie: '3.3', alignmentProjectName: null, local2GlobalMap: map },
            { name: 'Old_Project_2', alignmentDie: null, homeDie: '3.3', alignmentProjectName: null, local2GlobalMap: map },
            { name: 'Old_Project_3', alignmentDie: '-1,1', homeDie: '3.3', alignmentProjectName: null, local2GlobalMap: map },
        ])
    })

    it('keeps the release before working: its insert, which does not name the column, stores NULL there', async () => {
        await insertOldProject('Old_Project_4', '2.2')

        const rows = await setup.query('select "alignmentDie", "alignmentProjectName" from main."WaferProbeProject" where name = ?', [
            'Old_Project_4',
        ])
        expect(rows).toEqual([{ alignmentDie: '2.2', alignmentProjectName: null }])
    })

    it('is a no-op where the column is already there: every row and every value stays as it was', async () => {
        const allRows = () => setup.query('select * from main."WaferProbeProject" order by id')
        await setup.query('update main."WaferProbeProject" set "alignmentProjectName" = ? where name = ?', [
            'Align_Project_A', 'Old_Project_1',
        ])
        const before = await allRows()
        const pending = await forgetFrom(setup, MIGRATION_8, { undo: false })

        expect(await setup.migrate()).toEqual(pending)
        expect(before).toHaveLength(4)
        expect(await allRows()).toEqual(before)
    })

})

describe('Migration 9 on a database with test types and tests from before it (e2e)', () => {

    const setup = new TestSetup()

    beforeAll(() => setup.init())
    afterAll(async () => {
        // Whatever happened, the next spec finds the latest schema.
        await setup.migrate()
        await setup.close()
    })

    /** A test type as the release before migration 9 writes it: it names neither `family` nor `familyTestType`. */
    async function insertOldTestType(name: string): Promise<void> {
        await setup.query('insert into main."SvtTestType" (name) values (?)', [name])
    }

    /** A test as the release before migration 9 creates and finishes it: it does not name `resultMessage`. */
    async function insertOldTest(finished: boolean): Promise<void> {
        await setup.query(
            `insert into main."SvtTestList"
                ("testTypeConfigId", "testSetupConfigId", "startedAt", "finishedAt", "pathToResult", "testResultStatus")
             values (1, 1, ?, ?, ?, ?)`,
            finished ? ['2026-03-01 10:00:00', '2026-03-01 11:00:00', '/results/old', 'SUCCESS'] : [null, null, null, null],
        )
    }

    const testTypeRows = () => setup.query('select id, name, family, "familyTestType" from main."SvtTestType" order by id')
    const testRows = () => setup.query('select id, "testResultStatus", "resultMessage" from main."SvtTestList" order by id')

    it('adds the three columns and the check, with NULL in every row, and the lists return the rows with null', async () => {
        await setup.clearDatabase()
        for (const message of [
            new SvtDbAgentKafkaSvtTestTypes.CreateSvtTestTypeMessage({ create: SVT_TEST_TYPE_CREATE }),
            new SvtDbAgentKafkaSvtTestSetups.CreateSvtTestSetupMessage({ create: SVT_TEST_SETUP_CREATE }),
        ]) {
            const reply = await setup.send(message)
            expect(reply.status, reply.error.message).toBe('Success')
        }
        // The database at migration 8: no column, no check, and no record of the migration.
        expect(await forgetFrom(setup, MIGRATION_9, { undo: true })).toEqual([MIGRATION_9])
        expect(await setup.query(
            `select column_name from information_schema.columns where table_schema = 'main'
             and column_name in ('family', 'familyTestType', 'resultMessage')`,
        )).toEqual([])
        await insertOldTestType('Old type')
        await insertOldTest(true)
        await insertOldTest(false)

        expect(await setup.migrate()).toEqual([MIGRATION_9])

        const nullable = { is_nullable: 'YES', column_default: null }
        expect(await setup.query(
            `select table_name, column_name, data_type, character_maximum_length as length, is_nullable, column_default
             from information_schema.columns where table_schema = 'main' and column_name in ('family', 'familyTestType', 'resultMessage')
             order by table_name, ordinal_position`,
        )).toEqual([
            { table_name: 'SvtTestList', column_name: 'resultMessage', data_type: 'text', length: null, ...nullable },
            { table_name: 'SvtTestType', column_name: 'family', data_type: 'character varying', length: 100, ...nullable },
            { table_name: 'SvtTestType', column_name: 'familyTestType', data_type: 'character varying', length: 100, ...nullable },
        ])
        expect(await setup.query(
            `select conname, pg_get_constraintdef(oid) as definition from pg_constraint
             where conrelid = 'main."SvtTestType"'::regclass and contype = 'c'`,
        )).toEqual([{ conname: 'SvtTestType_family_check', definition: 'CHECK (((family IS NULL) = ("familyTestType" IS NULL)))' }])
        expect(await testTypeRows()).toEqual([
            { id: 1, name: 'Impedance Test', family: null, familyTestType: null },
            { id: 2, name: 'Old type', family: null, familyTestType: null },
        ])
        expect(await testRows()).toEqual([
            { id: 1, testResultStatus: 'SUCCESS', resultMessage: null },
            { id: 2, testResultStatus: null, resultMessage: null },
        ])
        const types = await setup.send<SvtDbAgentKafka.PageReplyMessageData<EpicSvtTestType>>(
            new SvtDbAgentKafkaSvtTestTypes.GetAllSvtTestTypesMessage({}),
        )
        expect(types.data.items.map(({ name, family, familyTestType }) => ({ name, family, familyTestType }))).toEqual([
            { name: 'Impedance Test', family: null, familyTestType: null },
            { name: 'Old type', family: null, familyTestType: null },
        ])
        const tests = await setup.send<SvtDbAgentKafka.PageReplyMessageData<EpicSvtTestEntity>>(
            new SvtDbAgentKafkaSvtTests.GetAllSvtTestsMessage({}),
        )
        expect(tests.data.items.map(({ id, testResultStatus, resultMessage }) => ({ id, testResultStatus, resultMessage }))).toEqual([
            { id: 2, testResultStatus: null, resultMessage: null },
            { id: 1, testResultStatus: 'SUCCESS', resultMessage: null },
        ])
    })

    it('keeps the release before working: its inserts, which do not name the columns, store NULL there', async () => {
        await insertOldTestType('Old type 2')
        await insertOldTest(true)

        expect(await setup.query('select family, "familyTestType" from main."SvtTestType" where name = ?', ['Old type 2']))
            .toEqual([{ family: null, familyTestType: null }])
        expect(await setup.query('select "resultMessage" from main."SvtTestList" where id = 3')).toEqual([{ resultMessage: null }])
    })

    it('refuses a test type with one of the two columns and not the other', async () => {
        await expect(setup.query('update main."SvtTestType" set family = ? where id = 2', ['Dummy']))
            .rejects.toThrow('SvtTestType_family_check')
        await expect(setup.query('update main."SvtTestType" set "familyTestType" = ? where id = 2', ['VoltageSweep']))
            .rejects.toThrow('SvtTestType_family_check')
        await setup.query('update main."SvtTestType" set family = ?, "familyTestType" = ? where id = 2', ['Dummy', 'VoltageSweep'])

        expect(await setup.query('select family, "familyTestType" from main."SvtTestType" where id = 2'))
            .toEqual([{ family: 'Dummy', familyTestType: 'VoltageSweep' }])
    })

    it('is a no-op where the columns and the check are already there: every row and every value stays as it was', async () => {
        await setup.query('update main."SvtTestList" set "resultMessage" = ? where id = 1', ['SelfCheck SUCCESS: Both instruments answer'])
        const typesBefore = await testTypeRows()
        const testsBefore = await testRows()

        expect(await forgetFrom(setup, MIGRATION_9, { undo: false })).toEqual([MIGRATION_9])
        expect(await setup.migrate()).toEqual([MIGRATION_9])

        expect(typesBefore).toHaveLength(3)
        expect(await testTypeRows()).toEqual(typesBefore)
        expect(await testRows()).toEqual(testsBefore)
        expect(testsBefore[0]).toMatchObject({ resultMessage: 'SelfCheck SUCCESS: Both instruments answer' })
    })

})
