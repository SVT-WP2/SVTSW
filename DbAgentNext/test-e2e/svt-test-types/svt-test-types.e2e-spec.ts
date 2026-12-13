import { EpicSvtTestType, EpicSvtTestTypeCreateRequest } from 'svt-ts-types'
import { SvtDbAgentKafka, SvtDbAgentKafkaSvtTestTypes } from 'svt-ts-types/kafka'

import { expectListPaging, SVT_TEST_CONFIG_BODY, SVT_TEST_CONFIG_BODY_JSON5, SVT_TEST_TYPE_CREATE, TestSetup } from '../utils'


/** A test type that names no tool. */
const NO_TOOL = { family: null, familyTestType: null }
/** The tool of the Dummy test family (`TestTools/Dummy`), as its `describe` names it. */
const DUMMY_SWEEP = { family: 'Dummy', familyTestType: 'VoltageSweep' }

/** DUT types come back in the enum's order (MOSAIX, BABYMOSAIX, AncMPW2_SLDO), not the request's. */
const TYPE_1: EpicSvtTestType = { id: 1, name: 'Impedance Test', dutTypes: ['MOSAIX', 'BABYMOSAIX'], ...NO_TOOL }
const TYPE_2_CREATE: EpicSvtTestTypeCreateRequest = {
    name: 'SLDO_DACScan',
    dutTypes: ['AncMPW2_SLDO'],
    testTypeConfig: { name: 'DACSCAN__cap_1uF__m1__dac0', configBody: '{}', note: null },
}
const TYPE_2: EpicSvtTestType = { id: 2, name: 'SLDO_DACScan', dutTypes: ['AncMPW2_SLDO'], ...NO_TOOL }

type ListReply = SvtDbAgentKafka.PageReplyMessageData<EpicSvtTestType>
type EntityReply = SvtDbAgentKafka.OneEntityReplyMessageData<EpicSvtTestType>
type DutRow = { dutType: string; testTypeId: number }
type ToolRow = { id: number; family: string | null; familyTestType: string | null }

describe('SVT test types (e2e)', () => {

    const setup = new TestSetup()

    beforeAll(() => setup.init())
    afterAll(() => setup.close())

    beforeEach(() => setup.clearDatabase())

    async function createType(create: EpicSvtTestTypeCreateRequest): Promise<EpicSvtTestType> {
        const reply = await setup.send<EntityReply>(new SvtDbAgentKafkaSvtTestTypes.CreateSvtTestTypeMessage({ create }))
        expect(reply.status, reply.error.message).toBe('Success')
        return reply.data.entity
    }

    async function getAll(data: SvtDbAgentKafkaSvtTestTypes.GetAllSvtTestTypesData = {}): Promise<ListReply> {
        const reply = await setup.send<ListReply>(new SvtDbAgentKafkaSvtTestTypes.GetAllSvtTestTypesMessage(data))
        expect(reply.status, reply.error.message).toBe('Success')
        return reply.data
    }

    function dutRows(): Promise<DutRow[]> {
        return setup.query<DutRow>('select "dutType", "testTypeId" from main."SvtTestTypeDUTTypeList" order by "testTypeId", "dutType"')
    }

    function toolRows(): Promise<ToolRow[]> {
        return setup.query<ToolRow>('select id, family, "familyTestType" from main."SvtTestType" order by id')
    }

    async function count(table: string): Promise<number> {
        const [row] = await setup.query<{ n: number }>(`select count(*)::int as n from main."${table}"`)
        return row.n
    }

    async function update(id: number, update: Record<string, unknown>): Promise<EpicSvtTestType> {
        const reply = await setup.send<EntityReply>({ type: 'UpdateSvtTestType', data: { id, update } })
        expect(reply.status, reply.error.message).toBe('Success')
        return reply.data.entity
    }

    // ── GetAllSvtTestTypes ────────────────────────────────────────

    describe('GetAllSvtTestTypes', () => {

        it('lists the types in id order with their DUT types in the enum order', async () => {
            await createType(SVT_TEST_TYPE_CREATE)
            await createType(TYPE_2_CREATE)

            const reply = await setup.send<ListReply>(new SvtDbAgentKafkaSvtTestTypes.GetAllSvtTestTypesMessage({}))

            expect(reply).toMatchObject({ type: 'GetAllSvtTestTypesReply', status: 'Success' })
            await expectListPaging(setup, 'GetAllSvtTestTypes', reply.data.items)
            expect(reply.data).toEqual({ items: [TYPE_1, TYPE_2], totalCount: 2 })
            expect(Object.keys(reply.data.items[0])).toEqual(['id', 'name', 'dutTypes', 'family', 'familyTestType'])
        })

        it('lists a type without DUT types with dutTypes: [] (R-4)', async () => {
            await setup.query('insert into main."SvtTestType" (name) values (?)', ['bare'])

            expect(await getAll()).toEqual({ items: [{ id: 1, name: 'bare', dutTypes: [], ...NO_TOOL }], totalCount: 1 })
        })

        it('lists the family and the family test type of each type, null for a type without them', async () => {
            await createType({ ...SVT_TEST_TYPE_CREATE, ...DUMMY_SWEEP })
            await createType(TYPE_2_CREATE)

            expect((await getAll()).items).toEqual([{ ...TYPE_1, ...DUMMY_SWEEP }, TYPE_2])
            expect((await getAll({ filter: { dutTypes: ['MOSAIX'] } })).items).toEqual([{ ...TYPE_1, ...DUMMY_SWEEP }])
        })

        it('filters by ids and by dutTypes (a type matches when it has any of them, D-4) and rejects an unknown key', async () => {
            await createType(SVT_TEST_TYPE_CREATE)
            await createType(TYPE_2_CREATE)

            expect((await getAll({ filter: { dutTypes: ['AncMPW2_SLDO'] } })).items).toEqual([TYPE_2])
            expect((await getAll({ filter: { dutTypes: ['BABYMOSAIX', 'AncMPW2_SLDO'] } })).items).toEqual([TYPE_1, TYPE_2])
            expect((await getAll({ filter: { dutTypes: ['BABYMOSAIX'], ids: [2] } })).items).toEqual([])
            expect((await getAll({ filter: { dutTypes: [], ids: [] } })).totalCount).toBe(2)
            expect((await getAll({ filter: { ids: [1] } })).items).toEqual([TYPE_1])
            const unknown = await setup.send({ type: 'GetAllSvtTestTypes', data: { filter: { dutType: 'MOSAIX' } } })
            expect(unknown).toMatchObject({ status: 'BadRequest', error: { message: 'Error: dutType is not an allowed filter.' } })
        })

    })

    // ── CreateSvtTestType ─────────────────────────────────────────

    describe('CreateSvtTestType', () => {

        it('creates the type, its DUT types (deduplicated) and its first config in one go', async () => {
            const reply = await setup.send<EntityReply>(new SvtDbAgentKafkaSvtTestTypes.CreateSvtTestTypeMessage({
                create: { ...SVT_TEST_TYPE_CREATE, dutTypes: ['BABYMOSAIX', 'MOSAIX', 'BABYMOSAIX'] },
            }))

            expect(reply).toMatchObject({ type: 'CreateSvtTestTypeReply', status: 'Success' })
            expect(reply.data).toEqual({ entity: TYPE_1 })
            expect(await setup.query('select id, name from main."SvtTestType"')).toEqual([{ id: 1, name: 'Impedance Test' }])
            expect(await dutRows()).toEqual([{ dutType: 'MOSAIX', testTypeId: 1 }, { dutType: 'BABYMOSAIX', testTypeId: 1 }])
            expect(await setup.query(
                `select id, "testTypeId", name, note, "configBody"::text as body, "createdAt" = current_date as today
                 from main."SvtTestTypeConfig"`,
            )).toEqual([{
                id: 1, testTypeId: 1, name: 'Impedance Test common', note: 'Impedance measurement common config',
                body: SVT_TEST_CONFIG_BODY, today: true,
            }])
        })

        it('stores the family and the family test type, trimmed, and replies with them', async () => {
            const reply = await setup.send<EntityReply>(new SvtDbAgentKafkaSvtTestTypes.CreateSvtTestTypeMessage({
                create: { ...SVT_TEST_TYPE_CREATE, family: '  Dummy ', familyTestType: '\tVoltageSweep\n' },
            }))

            expect(reply.status, reply.error.message).toBe('Success')
            expect(reply.data).toEqual({ entity: { ...TYPE_1, ...DUMMY_SWEEP } })
            expect(await toolRows()).toEqual([{ id: 1, ...DUMMY_SWEEP }])
        })

        it('stores NULL in both without the two keys, and with two nulls (the request of the release before)', async () => {
            expect(await createType(SVT_TEST_TYPE_CREATE)).toEqual(TYPE_1)
            expect(await createType({ ...TYPE_2_CREATE, family: null, familyTestType: null })).toEqual(TYPE_2)

            expect(await toolRows()).toEqual([{ id: 1, ...NO_TOOL }, { id: 2, ...NO_TOOL }])
        })

        it('lets two test types name the same test type of a tool', async () => {
            await createType({ ...SVT_TEST_TYPE_CREATE, ...DUMMY_SWEEP })
            await createType({ ...TYPE_2_CREATE, ...DUMMY_SWEEP })

            expect(await toolRows()).toEqual([{ id: 1, ...DUMMY_SWEEP }, { id: 2, ...DUMMY_SWEEP }])
        })

        it('refuses the family without the family test type, the other way round, and a bad length or type', async () => {
            const together = 'data.create.family and data.create.familyTestType are given together'
            const cases: [Record<string, unknown>, string][] = [
                [{ family: 'Dummy' }, together],
                [{ familyTestType: 'VoltageSweep' }, together],
                [{ family: 'Dummy', familyTestType: null }, together],
                [{ family: null, familyTestType: 'VoltageSweep' }, together],
                [{ family: '   ', familyTestType: 'VoltageSweep' }, 'data.create: family must be 1 to 100 characters long'],
                [{ family: 'Dummy', familyTestType: 'x'.repeat(101) }, 'data.create: familyTestType must be 1 to 100 characters long'],
                [
                    { family: 7, familyTestType: 'VoltageSweep' },
                    'data.create: family must be 1 to 100 characters long; family must be a string',
                ],
            ]
            for (const [tool, message] of cases) {
                const reply = await setup.send({ type: 'CreateSvtTestType', data: { create: { ...TYPE_2_CREATE, ...tool } } })
                expect(reply.status, message).toBe('BadRequest')
                expect(reply.error.message).toBe(message)
            }
            expect(await createType({ ...TYPE_2_CREATE, family: 'x'.repeat(100), familyTestType: 'y'.repeat(100) }))
                .toMatchObject({ family: 'x'.repeat(100), familyTestType: 'y'.repeat(100) })
            expect(await count('SvtTestType')).toBe(1)
            expect(await count('SvtTestTypeConfig')).toBe(1)
        })

        it('accepts a JSON5 first config and keeps it verbatim', async () => {
            const testTypeConfig = { ...TYPE_2_CREATE.testTypeConfig, configBody: SVT_TEST_CONFIG_BODY_JSON5 }
            await createType({ ...TYPE_2_CREATE, testTypeConfig })

            expect(await setup.query('select "configBody"::text as body from main."SvtTestTypeConfig"'))
                .toEqual([{ body: SVT_TEST_CONFIG_BODY_JSON5 }])
        })

        it('rejects a bad DUT type, a body that is not JSON5, a duplicate name, a missing config and an unknown key', async () => {
            await createType(SVT_TEST_TYPE_CREATE)
            const fresh = TYPE_2_CREATE
            const cases: [Record<string, unknown>, string][] = [
                [{ ...fresh, dutTypes: ['MOSAIX', 'Moon'] }, 'Moon is not a value of the dutType enum'],
                [
                    { ...fresh, testTypeConfig: { ...fresh.testTypeConfig, configBody: '{oops' } },
                    'data.create.testTypeConfig.configBody must be a string holding valid JSON or JSON5',
                ],
                [{ ...fresh, name: SVT_TEST_TYPE_CREATE.name }, 'already exists'],
                [{ name: fresh.name, dutTypes: fresh.dutTypes }, 'testTypeConfig'],
                [{ ...fresh, dutTypes: 'AncMPW2_SLDO' }, 'dutTypes'],
                [{ ...fresh, colour: 'blue' }, 'colour'],
            ]
            for (const [create, message] of cases) {
                const reply = await setup.send({ type: 'CreateSvtTestType', data: { create } })
                expect(reply.status, message).toBe('BadRequest')
                expect(reply.error.message).toContain(message)
            }
            expect(await count('SvtTestType')).toBe(1)
            expect(await count('SvtTestTypeDUTTypeList')).toBe(2)
            expect(await count('SvtTestTypeConfig')).toBe(1)
        })

    })

    // ── UpdateSvtTestType ─────────────────────────────────────────

    describe('UpdateSvtTestType', () => {

        it('sets the family alone: the DUT types stay', async () => {
            await createType(SVT_TEST_TYPE_CREATE)

            const reply = await setup.send<EntityReply>(new SvtDbAgentKafkaSvtTestTypes.UpdateSvtTestTypeMessage({
                id: 1, update: { family: ' Dummy ', familyTestType: 'VoltageSweep ' },
            }))

            expect(reply).toMatchObject({ type: 'UpdateSvtTestTypeReply', status: 'Success' })
            expect(reply.data).toEqual({ entity: { ...TYPE_1, ...DUMMY_SWEEP } })
            expect(await toolRows()).toEqual([{ id: 1, ...DUMMY_SWEEP }])
            expect(await dutRows()).toEqual([{ dutType: 'MOSAIX', testTypeId: 1 }, { dutType: 'BABYMOSAIX', testTypeId: 1 }])
        })

        it('replaces the DUT types alone: the family stays', async () => {
            await createType({ ...SVT_TEST_TYPE_CREATE, ...DUMMY_SWEEP })

            expect(await update(1, { dutTypes: ['AncMPW2_SLDO'] })).toEqual({ ...TYPE_1, dutTypes: ['AncMPW2_SLDO'], ...DUMMY_SWEEP })
            expect(await toolRows()).toEqual([{ id: 1, ...DUMMY_SWEEP }])
        })

        it('changes both in one request', async () => {
            await createType(SVT_TEST_TYPE_CREATE)

            expect(await update(1, { dutTypes: ['MOSAIX'], family: 'Dummy', familyTestType: 'SelfCheck' }))
                .toEqual({ ...TYPE_1, dutTypes: ['MOSAIX'], family: 'Dummy', familyTestType: 'SelfCheck' })
            expect(await dutRows()).toEqual([{ dutType: 'MOSAIX', testTypeId: 1 }])
            expect(await toolRows()).toEqual([{ id: 1, family: 'Dummy', familyTestType: 'SelfCheck' }])
        })

        it('clears the family with two nulls, and leaves the other test types as they are', async () => {
            await createType({ ...SVT_TEST_TYPE_CREATE, ...DUMMY_SWEEP })
            await createType({ ...TYPE_2_CREATE, ...DUMMY_SWEEP })

            expect(await update(1, { family: null, familyTestType: null })).toEqual(TYPE_1)
            expect(await toolRows()).toEqual([{ id: 1, ...NO_TOOL }, { id: 2, ...DUMMY_SWEEP }])
        })

        it('serves a request of the release before ({ dutTypes } only) as before, and keeps the family', async () => {
            await createType({ ...SVT_TEST_TYPE_CREATE, ...DUMMY_SWEEP })

            const oldForm = { id: 1, update: { dutTypes: ['BABYMOSAIX'] } }
            const reply = await setup.send<EntityReply>({ type: 'UpdateSvtTestType', data: oldForm })
            const cleared = await setup.send<EntityReply>({ type: 'UpdateSvtTestType', data: { id: 1, update: { dutTypes: [] } } })

            expect(reply).toEqual({
                type: 'UpdateSvtTestTypeReply',
                status: 'Success',
                data: { entity: { ...TYPE_1, dutTypes: ['BABYMOSAIX'], ...DUMMY_SWEEP } },
                error: { code: 0, message: '' },
            })
            expect(cleared.data).toEqual({ entity: { ...TYPE_1, dutTypes: [], ...DUMMY_SWEEP } })
            expect(await toolRows()).toEqual([{ id: 1, ...DUMMY_SWEEP }])
        })

        it('refuses one of the two without the other, one null and one text, a bad length, and an update without a key', async () => {
            await createType({ ...SVT_TEST_TYPE_CREATE, ...DUMMY_SWEEP })
            const together = 'data.update.family and data.update.familyTestType are given together: two texts, or two nulls to clear them'
            const cases: [Record<string, unknown>, string][] = [
                [{ family: 'Other' }, together],
                [{ familyTestType: 'Other' }, together],
                [{ family: null }, together],
                [{ dutTypes: ['MOSAIX'], familyTestType: null }, together],
                [{ family: 'Other', familyTestType: null }, together],
                [{ family: null, familyTestType: 'Other' }, together],
                [{ family: '', familyTestType: 'Other' }, 'data.update: family must be 1 to 100 characters long'],
                [{ family: 'Other', familyTestType: 'x'.repeat(101) }, 'data.update: familyTestType must be 1 to 100 characters long'],
                [{}, 'data.update must hold dutTypes, or family and familyTestType'],
                [{ dutTypes: null }, 'data.update must hold dutTypes, or family and familyTestType'],
            ]
            for (const [data, message] of cases) {
                const reply = await setup.send({ type: 'UpdateSvtTestType', data: { id: 1, update: data } })
                expect(reply.status, message).toBe('BadRequest')
                expect(reply.error.message).toBe(message)
            }
            expect(await toolRows()).toEqual([{ id: 1, ...DUMMY_SWEEP }])
            expect(await dutRows()).toEqual([{ dutType: 'MOSAIX', testTypeId: 1 }, { dutType: 'BABYMOSAIX', testTypeId: 1 }])
        })

        it('answers NotFound for an unknown type that the request names with a family', async () => {
            const reply = await setup.send({ type: 'UpdateSvtTestType', data: { id: 9, update: DUMMY_SWEEP } })

            expect(reply).toMatchObject({ status: 'NotFound', error: { message: 'Test type 9 not found' } })
        })

        it('replaces the DUT types with the list sent (contract shape, D-1)', async () => {
            await createType(SVT_TEST_TYPE_CREATE)

            const reply = await setup.send<EntityReply>(
                new SvtDbAgentKafkaSvtTestTypes.UpdateSvtTestTypeMessage({ id: 1, update: { dutTypes: ['AncMPW2_SLDO', 'MOSAIX'] } }),
            )
            const cleared = await setup.send<EntityReply>(
                new SvtDbAgentKafkaSvtTestTypes.UpdateSvtTestTypeMessage({ id: 1, update: { dutTypes: [] } }),
            )

            expect(reply).toMatchObject({ type: 'UpdateSvtTestTypeReply', status: 'Success' })
            expect(reply.data).toEqual({ entity: { ...TYPE_1, dutTypes: ['MOSAIX', 'AncMPW2_SLDO'] } })
            expect(cleared.data).toEqual({ entity: { ...TYPE_1, dutTypes: [] } })
            expect(await dutRows()).toEqual([])
        })

        it('answers NotFound for an unknown type and BadRequest for a bad DUT type or the C++ payload shape', async () => {
            await createType(SVT_TEST_TYPE_CREATE)
            const cases: [Record<string, unknown>, string, string][] = [
                [{ id: 999, update: { dutTypes: ['MOSAIX'] } }, 'NotFound', 'Test type 999 not found'],
                [{ id: 1, update: { dutTypes: ['Moon'] } }, 'BadRequest', 'Moon is not a value of the dutType enum'],
                [{ testTypeId: 1, dutTypes: ['MOSAIX'] }, 'BadRequest', 'data.id must be an integer'],
                [{ id: 1, update: { dutTypes: ['MOSAIX'], name: 'renamed' } }, 'BadRequest', 'name'],
            ]
            for (const [data, status, message] of cases) {
                const reply = await setup.send({ type: 'UpdateSvtTestType', data })
                expect(reply.status, message).toBe(status)
                expect(reply.error.message).toContain(message)
            }
            expect(await dutRows()).toEqual([{ dutType: 'MOSAIX', testTypeId: 1 }, { dutType: 'BABYMOSAIX', testTypeId: 1 }])
        })

    })

    // ── The rule that the database keeps ──────────────────────────

    describe('The schema', () => {

        it('keeps family and familyTestType both null or both set, also for a row written by hand', async () => {
            const insert = (family: string | null, familyTestType: string | null) => setup.query(
                'insert into main."SvtTestType" (name, family, "familyTestType") values (?, ?, ?)',
                [`by hand ${family} ${familyTestType}`, family, familyTestType],
            )

            await insert('Dummy', 'VoltageSweep')
            await insert(null, null)
            await expect(insert('Dummy', null)).rejects.toThrow('SvtTestType_family_check')
            await expect(insert(null, 'VoltageSweep')).rejects.toThrow('SvtTestType_family_check')
            await expect(setup.query('update main."SvtTestType" set family = null where id = 1'))
                .rejects.toThrow('SvtTestType_family_check')
            expect(await toolRows()).toEqual([{ id: 1, ...DUMMY_SWEEP }, { id: 2, ...NO_TOOL }])
        })

    })

})
