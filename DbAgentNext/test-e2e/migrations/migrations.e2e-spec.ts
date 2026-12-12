import { EpicWpProject } from 'svt-ts-types'
import { SvtDbAgentKafka, SvtDbAgentKafkaWaferTypes, SvtDbAgentKafkaWpMachines, SvtDbAgentKafkaWpProjects } from 'svt-ts-types/kafka'

import { SVT_DB_MIGRATIONS } from '../../src/migrations'
import { TestSetup, WP_MACHINE_CREATE } from '../utils'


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

    const MIGRATION_8 = 'Migration20261211000008_wp_project_alignment'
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
        // The database before migration 8: no column, and no record of the migration.
        await setup.query('delete from main.mikro_orm_migrations where name = ?', [MIGRATION_8])
        await setup.query('alter table main."WaferProbeProject" drop column "alignmentProjectName"')
        await insertOldProject('Old_Project_1', '1.1')
        await insertOldProject('Old_Project_2', null)
        await insertOldProject('Old_Project_3', '-1,1')

        expect(await setup.migrate()).toEqual([MIGRATION_8])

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
        await setup.query('delete from main.mikro_orm_migrations where name = ?', [MIGRATION_8])

        expect(await setup.migrate()).toEqual([MIGRATION_8])
        expect(before).toHaveLength(4)
        expect(await allRows()).toEqual(before)
    })

})
