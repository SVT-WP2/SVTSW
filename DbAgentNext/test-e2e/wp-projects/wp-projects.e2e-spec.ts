import { EpicWpProject, EpicWpProjectCreateRequest, EpicWpProjectUpdateRequest } from 'svt-ts-types'
import {
    SvtDbAgentKafka,
    SvtDbAgentKafkaWafers,
    SvtDbAgentKafkaWaferTypes,
    SvtDbAgentKafkaWpMachines,
    SvtDbAgentKafkaWpProjects,
} from 'svt-ts-types/kafka'

import { asE2eUser, createE2eUser, expectListPaging, TestSetup, WP_MACHINE_CREATE } from '../utils'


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

/** The dev database's first project, map shortened. */
const LOCAL_2_GLOBAL = [
    { chip_name: 'NKF7 (cut)', global_coordinates: { column: 6, row: 0 } },
    { chip_name: 'NKF7', global_coordinates: { column: 6, row: 1 } },
]

const CREATE: EpicWpProjectCreateRequest = {
    wpMachineId: 1,
    waferTypeId: 1,
    name: 'NKF7_Test_2025_E',
    asicFamilyType: 'NKF7',
    orientation: 'East',
    alignmentDie: '2,2',
    homeDie: '5,2',
    local2GlobalMap: JSON.stringify(LOCAL_2_GLOBAL, null, 4),
}

/** The reply carries the map byte for byte as it was sent (R-7): the stored text of the `json` column. */
const PROJECT_1: EpicWpProject = { id: 1, ...CREATE, alignmentProjectName: null }

const PROJECT_KEYS = [
    'id', 'wpMachineId', 'waferTypeId', 'name', 'asicFamilyType', 'orientation', 'alignmentDie', 'homeDie', 'alignmentProjectName',
    'local2GlobalMap',
]

/** Every key of `data.update`, each with a value that differs from `CREATE`. */
const UPDATE: EpicWpProjectUpdateRequest = {
    name: 'NKF7_Test_2026_W',
    asicFamilyType: 'MOSAIX',
    orientation: 'West',
    alignmentDie: '-1,1',
    homeDie: '4,1',
    alignmentProjectName: 'Align_Project_A',
    local2GlobalMap: JSON.stringify([{ chip_name: 'NKF7', global_coordinates: { column: 1, row: 1 } }]),
}

/** The texts of a die that is no die, and the one refusal of each (`docs/messages.md` §3.8). */
const NOT_DIES = ['1.1', '1;1', '1,', 'a,b', '', ' ', '1,2,3', '1234567890,1']
const DIE_REFUSAL = (path: string) => `${path}.alignmentDie must be two integers "col,row", for example "-1,1"`

type ProjectRow = { alignmentDie: string | null; alignmentProjectName: string | null }

type ListReply = SvtDbAgentKafka.PageReplyMessageData<EpicWpProject>
type EntityReply = SvtDbAgentKafka.OneEntityReplyMessageData<EpicWpProject>

describe('Wafer probe projects (e2e)', () => {

    const setup = new TestSetup()

    beforeAll(() => setup.init())
    afterAll(() => setup.close())

    beforeEach(async () => {
        await setup.clearDatabase()
        await send(new SvtDbAgentKafkaWpMachines.CreateWpMachineMessage({ create: WP_MACHINE_CREATE }))
        await send(new SvtDbAgentKafkaWaferTypes.CreateWaferTypeMessage({
            create: { name: 'NKF7', engineeringRun: 'ER1', foundry: 'TowerSemiconductor', technology: 'TPSCo65', waferMap: SMALL_MAP },
        }))
    })

    async function send(message: { type: string; data?: unknown }): Promise<void> {
        const reply = await setup.send(message)
        if (reply.status !== 'Success') {
            throw new Error(`${message.type} failed: ${reply.error.message}`)
        }
    }

    async function createProject(create: EpicWpProjectCreateRequest): Promise<EpicWpProject> {
        const reply = await setup.send<EntityReply>(new SvtDbAgentKafkaWpProjects.CreateWpProjectMessage({ create }))
        expect(reply.status, reply.error.message).toBe('Success')
        return reply.data.entity
    }

    async function getAll(data: SvtDbAgentKafkaWpProjects.GetAllWpProjectsData = {}): Promise<ListReply> {
        const reply = await setup.send<ListReply>(new SvtDbAgentKafkaWpProjects.GetAllWpProjectsMessage(data))
        expect(reply.status, reply.error.message).toBe('Success')
        return reply.data
    }

    function updateProject(id: unknown, update: unknown) {
        return setup.send<EntityReply>({ type: 'UpdateWaferProbeProject', data: { id, update } })
    }

    function projectRows(): Promise<ProjectRow[]> {
        return setup.query<ProjectRow>('select "alignmentDie", "alignmentProjectName" from main."WaferProbeProject" order by id')
    }

    /** A project as the release before #461 wrote it: no `alignmentProjectName` in the insert, the die as free text. */
    async function insertOldProject(name: string, alignmentDie: string | null): Promise<void> {
        await setup.query(
            `insert into main."WaferProbeProject"
                ("wpMachineId", "waferTypeId", "asicFamilyType", orientation, name, "alignmentDie", "homeDie", "local2GlobalMap")
             values (1, 1, 'NKF7', 'North', ?, ?, '3.3', '{"field": "value"}')`,
            [name, alignmentDie],
        )
    }

    // ── GetAllWaferProbeProjects ──────────────────────────────────

    describe('GetAllWaferProbeProjects', () => {

        it('lists the projects in id order with the map as a JSON string', async () => {
            await createProject(CREATE)
            await createProject({ ...CREATE, name: 'NKF7_Test_2025_W', orientation: 'West' })

            const reply = await setup.send<ListReply>(new SvtDbAgentKafkaWpProjects.GetAllWpProjectsMessage({}))

            expect(reply).toMatchObject({ type: 'GetAllWaferProbeProjectsReply', status: 'Success' })
            await expectListPaging(setup, 'GetAllWaferProbeProjects', reply.data.items)
            expect(reply.data).toEqual({
                items: [PROJECT_1, { ...PROJECT_1, id: 2, name: 'NKF7_Test_2025_W', orientation: 'West' }],
                totalCount: 2,
            })
            expect(Object.keys(reply.data.items[0])).toEqual(PROJECT_KEYS)
        })

        it('gives alignmentProjectName of each item: the name, or null when not set', async () => {
            await createProject(CREATE)
            await createProject({ ...CREATE, name: 'NKF7_Test_2025_W', alignmentProjectName: 'Align_Project_A' })

            const { items } = await getAll()

            expect(items.map((item) => item.alignmentProjectName)).toEqual([null, 'Align_Project_A'])
        })

        it('returns a row written before the rule of the die as it is stored, with no check of the old value', async () => {
            await insertOldProject('Old_Project_1', '1.1')
            await insertOldProject('Old_Project_2', null)

            const { items } = await getAll()

            expect(items.map(({ name, alignmentDie, homeDie, alignmentProjectName }) => (
                { name, alignmentDie, homeDie, alignmentProjectName }
            )))
                .toEqual([
                    { name: 'Old_Project_1', alignmentDie: '1.1', homeDie: '3.3', alignmentProjectName: null },
                    { name: 'Old_Project_2', alignmentDie: null, homeDie: '3.3', alignmentProjectName: null },
                ])
        })

        it('filters by ids (an empty list means all) and rejects an unknown filter key', async () => {
            await createProject(CREATE)

            expect(await getAll({ filter: { ids: [1] } })).toEqual({ items: [PROJECT_1], totalCount: 1 })
            expect(await getAll({ filter: { ids: [] } })).toEqual({ items: [PROJECT_1], totalCount: 1 })
            expect(await getAll({ filter: { ids: [999] } })).toEqual({ items: [], totalCount: 0 })

            const unknown = await setup.send({ type: 'GetAllWaferProbeProjects', data: { filter: { wpMachineId: 1 } } })
            expect(unknown).toMatchObject({ status: 'BadRequest', error: { message: 'Error: wpMachineId is not an allowed filter.' } })
        })

    })

    // ── CreateWaferProbeProject ───────────────────────────────────

    describe('CreateWaferProbeProject', () => {

        it('creates the project and stores the map as JSON', async () => {
            const reply = await setup.send<EntityReply>(new SvtDbAgentKafkaWpProjects.CreateWpProjectMessage({ create: CREATE }))

            expect(reply).toMatchObject({ type: 'CreateWaferProbeProjectReply', status: 'Success' })
            expect(reply.data).toEqual({ entity: PROJECT_1 })
            const rows = await setup.query<{ wpMachineId: number; waferTypeId: number; name: string; map: string }>(
                'select "wpMachineId", "waferTypeId", name, "local2GlobalMap"::text as map from main."WaferProbeProject"',
            )
            expect(rows).toEqual([{ wpMachineId: 1, waferTypeId: 1, name: CREATE.name, map: CREATE.local2GlobalMap }])
        })

        it('stores the die in its written form and replies with it', async () => {
            const project = await createProject({ ...CREATE, alignmentDie: ' 12 , -3 ' })

            expect(project.alignmentDie).toBe('12,-3')
            expect(await projectRows()).toEqual([{ alignmentDie: '12,-3', alignmentProjectName: null }])
        })

        it('rejects a die that is not "col,row" with the one text, and writes nothing', async () => {
            for (const alignmentDie of NOT_DIES) {
                const reply = await setup.send({ type: 'CreateWaferProbeProject', data: { create: { ...CREATE, alignmentDie } } })
                expect(reply, JSON.stringify(alignmentDie)).toMatchObject({
                    type: 'CreateWaferProbeProjectReply', status: 'BadRequest', data: null, error: { message: DIE_REFUSAL('data.create') },
                })
            }
            expect(await projectRows()).toEqual([])
        })

        it('stores alignmentProjectName trimmed; absent, null, empty or blank as NULL', async () => {
            await createProject({ ...CREATE, name: 'P1', alignmentProjectName: '  Align_Project_A  ' })
            await createProject({ ...CREATE, name: 'P2' })
            await createProject({ ...CREATE, name: 'P3', alignmentProjectName: null })
            await createProject({ ...CREATE, name: 'P4', alignmentProjectName: '' })
            await createProject({ ...CREATE, name: 'P5', alignmentProjectName: '   ' })
            const sameName = await createProject({ ...CREATE, name: 'P6', alignmentProjectName: 'P6' })

            expect((await projectRows()).map((row) => row.alignmentProjectName)).toEqual(['Align_Project_A', null, null, null, null, 'P6'])
            expect(sameName.alignmentProjectName).toBe('P6')
        })

        it('rejects an alignmentProjectName that is longer than 100 characters or no text', async () => {
            const tooLong = await setup.send({
                type: 'CreateWaferProbeProject', data: { create: { ...CREATE, alignmentProjectName: 'x'.repeat(101) } },
            })
            const number = await setup.send({ type: 'CreateWaferProbeProject', data: { create: { ...CREATE, alignmentProjectName: 7 } } })

            expect(tooLong).toMatchObject({
                status: 'BadRequest', error: { message: 'data.create: alignmentProjectName must be 1 to 100 characters long' },
            })
            expect(number).toMatchObject({ status: 'BadRequest' })
            expect(number.error.message).toContain('alignmentProjectName must be a string')
            expect(await createProject({ ...CREATE, alignmentProjectName: 'x'.repeat(100) })).toMatchObject({ id: 1 })
        })

        it('rejects an unknown machine, wafer type, enum value or key, a map that is no JSON string and a duplicate name', async () => {
            await createProject(CREATE)
            const fresh = { ...CREATE, name: 'Other' }
            const cases: [Record<string, unknown>, string][] = [
                [{ ...fresh, wpMachineId: 999 }, 'Wafer probe machine 999 does not exist'],
                [{ ...fresh, waferTypeId: 999 }, 'Wafer type 999 does not exist'],
                [{ ...fresh, asicFamilyType: 'NOT_A_TYPE' }, 'NOT_A_TYPE is not a value of the asicFamilyType enum'],
                [{ ...fresh, orientation: 'Up' }, 'Up is not a value of the waferMapOrientation enum'],
                [{ ...fresh, local2GlobalMap: LOCAL_2_GLOBAL }, 'local2GlobalMap'],
                [{ ...fresh, local2GlobalMap: '{not json' }, 'data.create.local2GlobalMap must be a string holding valid JSON'],
                [{ ...fresh, name: CREATE.name }, 'already exists'],
                [{ ...fresh, colour: 'blue' }, 'colour'],
            ]
            for (const [create, message] of cases) {
                const reply = await setup.send({ type: 'CreateWaferProbeProject', data: { create } })
                expect(reply.status, message).toBe('BadRequest')
                expect(reply.error.message).toContain(message)
            }
            expect(await setup.query('select count(*)::int as n from main."WaferProbeProject"')).toEqual([{ n: 1 }])
        })

    })

    // ── UpdateWaferProbeProject ───────────────────────────────────

    describe('UpdateWaferProbeProject', () => {

        beforeEach(() => createProject(CREATE))

        it('changes every key of data.update and replies with the project as it is stored now', async () => {
            const reply = await updateProject(1, UPDATE)

            expect(reply).toMatchObject({ type: 'UpdateWaferProbeProjectReply', status: 'Success' })
            expect(reply.data).toEqual({ entity: { id: 1, wpMachineId: 1, waferTypeId: 1, ...UPDATE } })
            expect(Object.keys(reply.data.entity)).toEqual(PROJECT_KEYS)
            expect(await getAll()).toEqual({ items: [reply.data.entity], totalCount: 1 })
            expect(await setup.query('select "local2GlobalMap"::text as map from main."WaferProbeProject"'))
                .toEqual([{ map: UPDATE.local2GlobalMap }])
        })

        it('stores the die in its written form, alignmentProjectName trimmed, and null as not set', async () => {
            const set = await updateProject(1, { ...UPDATE, alignmentDie: '12, -3', alignmentProjectName: '  Align_Project_B ' })
            expect(set.data.entity).toMatchObject({ alignmentDie: '12,-3', alignmentProjectName: 'Align_Project_B' })

            const cleared = await updateProject(1, { ...UPDATE, alignmentProjectName: null })
            expect(cleared.data.entity.alignmentProjectName).toBeNull()
            expect(await projectRows()).toEqual([{ alignmentDie: '-1,1', alignmentProjectName: null }])
        })

        it('lets a project align on itself: its own name as alignmentProjectName', async () => {
            const reply = await updateProject(1, { ...UPDATE, alignmentProjectName: UPDATE.name })

            expect(reply.data.entity).toMatchObject({ name: UPDATE.name, alignmentProjectName: UPDATE.name })
        })

        it('corrects a row written before the rule of the die', async () => {
            await insertOldProject('Old_Project_1', '1.1')

            const reply = await updateProject(2, { ...UPDATE, name: 'Old_Project_1', alignmentDie: '1,1' })

            expect(reply.data.entity).toMatchObject({ id: 2, alignmentDie: '1,1', alignmentProjectName: 'Align_Project_A' })
        })

        it('checks every rule of data.update, and changes nothing on a refusal', async () => {
            const lengthRefusal = 'data.update: alignmentProjectName must be 1 to 100 characters long'
            const cases: [unknown, unknown, string][] = [
                ['one', UPDATE, 'data.id must be an integer'],
                [1, null, 'data.update must be an object'],
                [1, 'x', 'data.update must be an object'],
                [1, { ...UPDATE, name: 7 }, 'data.update: name must be a string'],
                [1, { ...UPDATE, asicFamilyType: 'NOT_A_TYPE' }, 'NOT_A_TYPE is not a value of the asicFamilyType enum'],
                [1, { ...UPDATE, orientation: 'Up' }, 'Up is not a value of the waferMapOrientation enum'],
                [1, { ...UPDATE, homeDie: null }, 'data.update: homeDie must be a string'],
                [1, { ...UPDATE, alignmentProjectName: '' }, lengthRefusal],
                [1, { ...UPDATE, alignmentProjectName: '   ' }, lengthRefusal],
                [1, { ...UPDATE, alignmentProjectName: 'x'.repeat(101) }, lengthRefusal],
                [1, { ...UPDATE, local2GlobalMap: '{not json' }, 'data.update.local2GlobalMap must be a string holding valid JSON'],
                [1, { ...UPDATE, local2GlobalMap: [] }, 'data.update: local2GlobalMap must be a string'],
                ...NOT_DIES.map((alignmentDie): [unknown, unknown, string] => [1, { ...UPDATE, alignmentDie }, DIE_REFUSAL('data.update')]),
            ]
            for (const [id, update, message] of cases) {
                const reply = await updateProject(id, update)
                expect(reply, message).toMatchObject({ type: 'UpdateWaferProbeProjectReply', status: 'BadRequest', data: null })
                expect(reply.error.message).toBe(message)
            }
            expect(await getAll()).toEqual({ items: [PROJECT_1], totalCount: 1 })
        })

        it('requires every key of data.update', async () => {
            for (const key of Object.keys(UPDATE)) {
                const update: Record<string, unknown> = { ...UPDATE }
                delete update[key]
                const reply = await updateProject(1, update)
                expect(reply.status, key).toBe('BadRequest')
                expect(reply.error.message, key).toContain(`data.update: ${key} must be`)
            }
            expect(await getAll()).toEqual({ items: [PROJECT_1], totalCount: 1 })
        })

        it('refuses wpMachineId, waferTypeId and any other key: the machine and the wafer type cannot change', async () => {
            await send(new SvtDbAgentKafkaWpMachines.CreateWpMachineMessage({
                create: { ...WP_MACHINE_CREATE, name: 'MOCK', serialNumber: 'MC0000', hostName: '192.0.2.10' },
            }))
            for (const key of ['wpMachineId', 'waferTypeId', 'colour']) {
                const reply = await updateProject(1, { ...UPDATE, [key]: 2 })
                expect(reply).toMatchObject({ status: 'BadRequest', error: { message: `data.update: property ${key} should not exist` } })
            }
            expect(await getAll()).toEqual({ items: [PROJECT_1], totalCount: 1 })
        })

        it('answers NotFound for an unknown project', async () => {
            const reply = await updateProject(999, UPDATE)

            expect(reply).toMatchObject({
                type: 'UpdateWaferProbeProjectReply',
                status: 'NotFound',
                data: null,
                error: { message: 'Wafer probe project 999 not found' },
            })
        })

        it('keeps the name unique: the name of another project is a BadRequest; its own name is not', async () => {
            await createProject({ ...CREATE, name: 'Other' })

            const duplicate = await updateProject(1, { ...UPDATE, name: 'Other' })
            const own = await updateProject(1, { ...UPDATE, name: CREATE.name })

            expect(duplicate).toMatchObject({ status: 'BadRequest' })
            expect(duplicate.error.message).toContain('already exists')
            expect(own.status, own.error.message).toBe('Success')
            expect((await getAll()).items.map((item) => item.name)).toEqual([CREATE.name, 'Other'])
        })

        it('changes nothing but the row: an alignment of the WP agent keeps its own copy of the names and the die', async () => {
            const userId = await createE2eUser(setup, 'anna', 'Anna Example')
            await send(new SvtDbAgentKafkaWafers.CreateWaferMessage({
                create: {
                    serialNumber: 'W-1', batchNumber: 1, thinningDate: null, dicingDate: null, productionDate: null,
                    waferTypeId: 1, generalLocation: 'CERN',
                },
            }))
            await send({ type: 'UpdateWpMachineLoadedWafer', data: { wpMachineId: 1, loadedWaferId: 1, loadedWaferOrientation: 'North' } })
            const session = await setup.send<{ entity: { id: number } }>(
                { type: 'OpenWpAgentSession', data: { wpMachineId: 1, process: 'Manual' } }, asE2eUser(userId),
            )
            const alignment = { projectName: CREATE.name, alignmentProject: CREATE.name, alignDieCol: 2, alignDieRow: 2 }
            const added = await setup.send(
                { type: 'AddWpAgentWaferAlignment', data: { wpMachineId: 1, sessionId: session.data.entity.id, ...alignment } },
                asE2eUser(userId),
            )
            expect(added.status, added.error.message).toBe('Success')

            expect((await updateProject(1, UPDATE)).status).toBe('Success')

            const rows = await setup.query(
                'select "projectName", "alignmentProject", "alignDieCol", "alignDieRow" from main."WpAgentWaferAlignment"',
            )
            expect(rows).toEqual([alignment])
        })

    })

})
