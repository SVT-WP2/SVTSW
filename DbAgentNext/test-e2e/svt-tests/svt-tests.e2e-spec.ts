import {
    EpicSvtDutEntityName,
    EpicSvtTestCreateRequest,
    EpicSvtTestProcessingData,
    EpicSvtTestResultStatus,
    EpicSvtTestState,
} from 'svt-ts-types'
import {
    EpicSvtTestEntity,
    SvtDbAgentKafka,
    SvtDbAgentKafkaChips,
    SvtDbAgentKafkaSvtTests,
    SvtDbAgentKafkaSvtTestSetups,
    SvtDbAgentKafkaSvtTestTypeConfigs,
    SvtDbAgentKafkaSvtTestTypes,
    SvtDbAgentKafkaWafers,
    SvtDbAgentKafkaWaferTypes,
} from 'svt-ts-types/kafka'

import {
    asE2eUser,
    countE2eQueries,
    createE2eUser,
    expectListPaging,
    SVT_TEST_CONFIG_BODY,
    SVT_TEST_CONFIG_BODY_JSON5,
    SVT_TEST_KEYS,
    SVT_TEST_SETUP_CREATE,
    SVT_TEST_TYPE_CREATE,
    switchOffE2eUser,
    TestSetup,
} from '../utils'


/** Two dies, one row: ASIC 1 `W-1_0_0` (MOSAIX) and ASIC 2 `W-1_0_1` (BABYMOSAIX). */
const SMALL_MAP = JSON.stringify({
    Groups: { Group_0: [{ PosInGroup: 0, FamilyType: 'MOSAIX' }, { PosInGroup: 1, FamilyType: 'BABYMOSAIX' }] },
    MapGroups: {
        MapGroupsRow0: {
            MapGroupsColumns: [{
                GroupName: 'Group_0',
                ExistingAsics: ['All'],
                MechanicallyDamagedASICs: [],
                ASICsCoveredByGreenLayer: [],
                MechanicallyIntegerASICs: [0, 1],
            }],
        },
    },
})

const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

const CREATE: EpicSvtTestCreateRequest = {
    dutEntityName: EpicSvtDutEntityName.Asic, dutId: 1, testTypeConfigId: 1, testSetupConfigId: 1,
}
const CHIP_TEST_CREATE: EpicSvtTestCreateRequest = {
    dutEntityName: EpicSvtDutEntityName.Chip, dutId: 1, testTypeConfigId: 2, testSetupConfigId: 1,
}

/** A freshly created test: nothing started, nothing finished, no result, never queued. */
const FRESH = {
    startedAt: null, finishedAt: null, pathToResult: null, testResultStatus: null, resultMessage: null,
    queuedAt: null, queuedByUserId: null, queuedByUserName: null,
}

/** The keys of a test in a reply, in their order. */
const TEST_KEYS = SVT_TEST_KEYS

/** A test created by a request without the header `svt_userId`. */
const NO_CREATOR = { createdByUserId: null, createdByUserName: null }

type ListReply = SvtDbAgentKafka.PageReplyMessageData<EpicSvtTestEntity>
type EntityReply = SvtDbAgentKafka.OneEntityReplyMessageData<EpicSvtTestEntity>
type ProcessingDataReply = SvtDbAgentKafkaSvtTests.GetSvtTestProcessingDataReplyMessageData

describe('SVT tests (e2e)', () => {

    const setup = new TestSetup()

    beforeAll(() => setup.init())
    afterAll(() => setup.close())

    /** ASICs 1 and 2, chip 1 (of ASIC 1), test type 1 with configs 1 and 2, test setup 1 with config 1. */
    beforeEach(async () => {
        await setup.clearDatabase()
        await send(new SvtDbAgentKafkaWaferTypes.CreateWaferTypeMessage({
            create: { name: 'Small', engineeringRun: 'ER1', foundry: 'TowerSemiconductor', technology: 'TPSCo65', waferMap: SMALL_MAP },
        }))
        await send(new SvtDbAgentKafkaWafers.CreateWaferMessage({
            create: {
                serialNumber: 'W-1', batchNumber: 1, thinningDate: null, dicingDate: null, productionDate: null,
                waferTypeId: 1, generalLocation: 'CERN',
            },
        }))
        await send(new SvtDbAgentKafkaChips.CreateChipMessage({ create: { serialNumber: 'C-1', asicId: 1, generalLocation: 'CERN' } }))
        await send(new SvtDbAgentKafkaSvtTestTypes.CreateSvtTestTypeMessage({ create: SVT_TEST_TYPE_CREATE }))
        await send(new SvtDbAgentKafkaSvtTestTypeConfigs.CreateSvtTestTypeConfigMessage({
            create: { testTypeId: 1, name: 'Impedance Test float', configBody: '{}', note: null },
        }))
        await send(new SvtDbAgentKafkaSvtTestSetups.CreateSvtTestSetupMessage({ create: SVT_TEST_SETUP_CREATE }))
    })

    /** Seeding through the agent, with the header of the user `userId` when it is given; throws on a failed reply. */
    async function send(message: { type: string; data?: unknown }, userId?: number): Promise<void> {
        const reply = await setup.send(message, userId === undefined ? undefined : asE2eUser(userId))
        if (reply.status !== 'Success') {
            throw new Error(`${message.type} failed: ${reply.error.message}`)
        }
    }

    async function createTest(create: EpicSvtTestCreateRequest): Promise<EpicSvtTestEntity> {
        const reply = await setup.send<EntityReply>(new SvtDbAgentKafkaSvtTests.CreateSvtTestMessage({ create }))
        expect(reply.status, reply.error.message).toBe('Success')
        return reply.data.entity
    }

    async function getAll(data: SvtDbAgentKafkaSvtTests.GetAllSvtTestsData = {}): Promise<ListReply> {
        const reply = await setup.send<ListReply>(new SvtDbAgentKafkaSvtTests.GetAllSvtTestsMessage(data))
        expect(reply.status, reply.error.message).toBe('Success')
        return reply.data
    }

    async function ids(data: SvtDbAgentKafkaSvtTests.GetAllSvtTestsData): Promise<number[]> {
        return (await getAll(data)).items.map((item) => item.id)
    }

    async function start(id: number, startedAt: string): Promise<EntityReply> {
        const reply = await setup.send<EntityReply>({ type: 'UpdateSvtTestStart', data: { id, update: { startedAt } } })
        expect(reply.status, reply.error.message).toBe('Success')
        return reply.data
    }

    async function recordFinish(id: number, testResultStatus: string, extra: Record<string, unknown> = {}): Promise<EntityReply> {
        const reply = await setup.send<EntityReply>({
            type: 'UpdateSvtTestFinish',
            data: { id, update: { finishedAt: '2026-03-01T12:00:00Z', pathToResult: `/results/test-${id}`, testResultStatus, ...extra } },
        })
        expect(reply.status, reply.error.message).toBe('Success')
        return reply.data
    }

    async function count(table: string): Promise<number> {
        const [row] = await setup.query<{ n: number }>(`select count(*)::int as n from main."${table}"`)
        return row.n
    }

    // ── GetAllSvtTests ────────────────────────────────────────────

    describe('GetAllSvtTests', () => {

        it('lists the tests newest first with their device and ISO 8601 timestamps', async () => {
            const first = await createTest(CREATE)
            const second = await createTest(CHIP_TEST_CREATE)

            const reply = await setup.send<ListReply>(new SvtDbAgentKafkaSvtTests.GetAllSvtTestsMessage({}))

            expect(reply).toMatchObject({ type: 'GetAllSvtTestsReply', status: 'Success' })
            expect(reply.data).toEqual({ items: [second, first], totalCount: 2 })
            expect(reply.data.items[0]).toMatchObject({
                id: 2, dutEntityName: 'Chip', dutId: 1, testTypeConfigId: 2, testSetupConfigId: 1, ...FRESH, ...NO_CREATOR,
            })
            expect(reply.data.items[0].createdAt).toMatch(ISO_DATE_TIME)
            expect(Object.keys(reply.data.items[0])).toEqual(TEST_KEYS)
        })

        it('filters by ids, device, config ids and result statuses (empty lists mean all)', async () => {
            await createTest(CREATE)
            await createTest(CHIP_TEST_CREATE)
            await createTest({ ...CREATE, dutId: 2 })
            await setup.send({
                type: 'UpdateSvtTestFinish',
                data: { id: 3, update: { finishedAt: '2026-03-01T12:00:00Z', pathToResult: '/results/3', testResultStatus: 'SUCCESS' } },
            })
            const cancelled = await setup.send({
                type: 'UpdateSvtTestFinish',
                data: { id: 2, update: { finishedAt: '2026-03-01T12:00:00Z', pathToResult: '', testResultStatus: 'CANCELLED' } },
            })
            expect(cancelled.status, cancelled.error.message).toBe('Success')

            expect(await ids({ filter: { ids: [1, 3] } })).toEqual([3, 1])
            expect(await ids({ filter: { dutEntityNames: ['Asic'] } })).toEqual([3, 1])
            expect(await ids({ filter: { dutEntityNames: ['Chip', 'ChipBlock'] } })).toEqual([2])
            expect(await ids({ filter: { dutId: 1 } })).toEqual([2, 1])
            expect(await ids({ filter: { dutEntityNames: ['Asic'], dutId: 1 } })).toEqual([1])
            expect(await ids({ filter: { dutEntityNames: ['ChipBlock'], dutId: 1 } })).toEqual([])
            expect(await ids({ filter: { testTypeConfigIds: [2] } })).toEqual([2])
            expect(await ids({ filter: { testSetupConfigIds: [1] } })).toEqual([3, 2, 1])
            expect(await ids({ filter: { testSetupConfigIds: [999] } })).toEqual([])
            expect(await ids({ filter: { testResultStatuses: [EpicSvtTestResultStatus.Success, EpicSvtTestResultStatus.Failure] } }))
                .toEqual([3])
            expect(await ids({ filter: { testResultStatuses: [EpicSvtTestResultStatus.Cancelled] } })).toEqual([2])
            expect(await ids({ filter: { testResultStatuses: [null] } })).toEqual([1])
            expect(await ids({ filter: { testResultStatuses: [null, EpicSvtTestResultStatus.Success] } }))
                .toEqual([3, 1])
            expect(await ids({ filter: { testResultStatuses: [EpicSvtTestResultStatus.Error] } })).toEqual([])
            expect(await ids({ filter: { ids: [], dutEntityNames: [], testResultStatuses: [] } })).toEqual([3, 2, 1])
        })

        it('filters by timestamp ranges: From inclusive, To exclusive, NULL never matches', async () => {
            await createTest(CREATE)
            await createTest(CHIP_TEST_CREATE)
            await start(1, '2026-03-01T10:00:00Z')
            await start(2, '2026-03-02T10:00:00Z')

            expect(await ids({ filter: { startedAtFrom: '2026-03-02T10:00:00Z' } })).toEqual([2])
            expect(await ids({ filter: { startedAtTo: '2026-03-02T10:00:00Z' } })).toEqual([1])
            expect(await ids({ filter: { startedAtFrom: '2026-03-01T10:00:00Z', startedAtTo: '2026-03-02T10:00:00Z' } }))
                .toEqual([1])
            expect(await ids({ filter: { createdAtFrom: '2000-01-01T00:00:00Z' } })).toEqual([2, 1])
            expect(await ids({ filter: { createdAtTo: '2000-01-01T00:00:00Z' } })).toEqual([])
            expect(await ids({ filter: { finishedAtFrom: '2000-01-01T00:00:00Z' } })).toEqual([])
        })

        describe('testStates', () => {

            /**
             * Tests 1 to 9, one or more in each state: 1 PENDING, 2 RUNNING, 3 SUCCESS (started), 4 PARTIAL_SUCCESS (finished
             * without a start), 5 FAILURE, 6 ERROR (chip), 7 CANCELLED (chip), 8 PENDING (chip), 9 QUEUED.
             */
            beforeEach(async () => {
                const chip = CHIP_TEST_CREATE
                for (const create of [CREATE, CREATE, CREATE, CREATE, CREATE, chip, chip, chip, CREATE]) {
                    await createTest(create)
                }
                for (const id of [2, 3, 5, 6, 7]) {
                    await start(id, `2026-03-0${id}T10:00:00Z`)
                }
                await recordFinish(3, 'SUCCESS')
                await recordFinish(4, 'PARTIAL_SUCCESS')
                await recordFinish(5, 'FAILURE')
                await recordFinish(6, 'ERROR')
                await recordFinish(7, 'CANCELLED')
                const queued = await setup.send(
                    new SvtDbAgentKafkaSvtTests.QueueSvtTestsMessage({ ids: [9] }),
                    asE2eUser(await createE2eUser(setup, 'anna', 'Anna Rossi')),
                )
                expect(queued.status, queued.error.message).toBe('Success')
            })

            it('matches each state alone: a queued test is QUEUED, not PENDING', async () => {
                const expected: [EpicSvtTestState, number[]][] = [
                    [EpicSvtTestState.Pending, [8, 1]],
                    [EpicSvtTestState.Queued, [9]],
                    [EpicSvtTestState.Running, [2]],
                    [EpicSvtTestState.Success, [3]],
                    [EpicSvtTestState.PartialSuccess, [4]],
                    [EpicSvtTestState.Failure, [5]],
                    [EpicSvtTestState.Error, [6]],
                    [EpicSvtTestState.Cancelled, [7]],
                ]
                for (const [state, testIds] of expected) {
                    expect(await ids({ filter: { testStates: [state] } }), state).toEqual(testIds)
                }
            })

            it('matches any state of the list: the waiting and the completed tests, all eight, none', async () => {
                const all = [9, 8, 7, 6, 5, 4, 3, 2, 1]
                expect(await ids({ filter: { testStates: [EpicSvtTestState.Pending, EpicSvtTestState.Success] } })).toEqual([8, 3, 1])
                expect(await ids({ filter: { testStates: [EpicSvtTestState.Running, EpicSvtTestState.Pending] } })).toEqual([8, 2, 1])
                expect(await ids({ filter: { testStates: [EpicSvtTestState.Pending, EpicSvtTestState.Queued] } })).toEqual([9, 8, 1])
                expect(await ids({ filter: { testStates: [EpicSvtTestState.Queued, EpicSvtTestState.Running] } })).toEqual([9, 2])
                expect(await ids({ filter: { testStates: Object.values(EpicSvtTestState) } })).toEqual(all)
                expect(await ids({ filter: { testStates: [] } })).toEqual(all)
                expect(await ids({ filter: { testStates: null } })).toEqual(all)
            })

            it('combines with the other filters by AND, also with testResultStatuses, which takes the $or of the query', async () => {
                const running = EpicSvtTestState.Running
                expect(await ids({ filter: { testStates: [EpicSvtTestState.Pending], dutEntityNames: ['Chip'] } })).toEqual([8])
                expect(await ids({ filter: { testStates: [running, EpicSvtTestState.Error], startedAtFrom: '2026-03-03T00:00:00Z' } }))
                    .toEqual([6])
                expect(await ids({ filter: { testStates: [running, EpicSvtTestState.Success], testResultStatuses: [null] } })).toEqual([2])
                const pendingOrSuccess = [EpicSvtTestState.Pending, EpicSvtTestState.Success]
                expect(await ids({ filter: { testStates: pendingOrSuccess, testResultStatuses: [null, EpicSvtTestResultStatus.Success] } }))
                    .toEqual([8, 3, 1])
                expect(await ids({ filter: { testStates: [running], ids: [1, 3] } })).toEqual([])
                expect(await getAll({ filter: { testStates: [EpicSvtTestState.Pending] }, pager: { limit: 1, offset: 1 } }))
                    .toMatchObject({ items: [{ id: 1 }], totalCount: 2 })
            })

            it('reads the state from the two columns: a finish time without a result status does not make a test finished', async () => {
                await setup.query('update main."SvtTestList" set "finishedAt" = localtimestamp where id in (1, 2, 9)')

                expect(await ids({ filter: { testStates: [EpicSvtTestState.Pending] } })).toEqual([8, 1])
                expect(await ids({ filter: { testStates: [EpicSvtTestState.Queued] } })).toEqual([9])
                expect(await ids({ filter: { testStates: [EpicSvtTestState.Running] } })).toEqual([2])
            })

            it('reads QUEUED after the start and the result: a queued test that starts is RUNNING, one that ends its result', async () => {
                await createTest(CREATE)
                await send({ type: 'QueueSvtTests', data: { ids: [10] } }, 1)
                await start(9, '2026-03-09T10:00:00Z')
                await recordFinish(10, 'ERROR')

                expect(await ids({ filter: { testStates: [EpicSvtTestState.Queued] } })).toEqual([])
                expect(await ids({ filter: { testStates: [EpicSvtTestState.Running] } })).toEqual([9, 2])
                expect(await ids({ filter: { testStates: [EpicSvtTestState.Error] } })).toEqual([10, 6])
                expect(await setup.query('select id, "queuedByUserId" from main."SvtTestList" where id in (9, 10) order by id'))
                    .toEqual([{ id: 9, queuedByUserId: 1 }, { id: 10, queuedByUserId: 1 }])
            })

            it('refuses a value that is not a state, a value in another case, and a value that is not a list of strings', async () => {
                const states = 'PENDING, QUEUED, RUNNING, SUCCESS, PARTIAL_SUCCESS, FAILURE, ERROR, CANCELLED'
                const cases: [unknown, string][] = [
                    [['PENDING', 'Completed'], `Error: "Completed" is not a test state: ${states}`],
                    [['pending'], `Error: "pending" is not a test state: ${states}`],
                    ['PENDING', 'data.filter.testStates must be a list of strings'],
                    [[null], 'data.filter.testStates must be a list of strings'],
                ]
                for (const [testStates, message] of cases) {
                    const reply = await setup.send({ type: 'GetAllSvtTests', data: { filter: { testStates } } })
                    expect(reply, message).toMatchObject({ status: 'BadRequest', data: null, error: { message } })
                }
            })

        })

        it('pages database-side and rejects an unknown filter key or a bad date', async () => {
            await createTest(CREATE)
            await createTest(CHIP_TEST_CREATE)

            expect(await getAll({ pager: { limit: 1, offset: 1 } })).toMatchObject({ items: [{ id: 1 }], totalCount: 2 })
            const unknown = await setup.send({ type: 'GetAllSvtTests', data: { filter: { status: 'Pending' } } })
            const badDate = await setup.send({ type: 'GetAllSvtTests', data: { filter: { createdAtFrom: 'yesterday' } } })
            expect(unknown).toMatchObject({ status: 'BadRequest', error: { message: 'Error: status is not an allowed filter.' } })
            expect(badDate).toMatchObject({
                status: 'BadRequest', error: { message: 'data.filter.createdAtFrom must be an ISO 8601 date-time' },
            })
        })

    })

    // ── CreateSvtTest ─────────────────────────────────────────────

    describe('CreateSvtTest', () => {

        it('creates the test with its two device link rows, createdAt stamped by the database', async () => {
            const reply = await setup.send<EntityReply>(new SvtDbAgentKafkaSvtTests.CreateSvtTestMessage({ create: CREATE }))

            expect(reply).toMatchObject({ type: 'CreateSvtTestReply', status: 'Success' })
            expect(reply.data.entity).toMatchObject({ id: 1, ...CREATE, ...FRESH, ...NO_CREATOR })
            expect(Object.keys(reply.data.entity)).toEqual(TEST_KEYS)
            expect(reply.data.entity.createdAt).toMatch(ISO_DATE_TIME)
            expect(await setup.query(
                `select id, "testTypeConfigId", "testSetupConfigId", "createdAt" is not null as stamped, "startedAt", "testResultStatus"
                 from main."SvtTestList"`,
            )).toEqual([{ id: 1, testTypeConfigId: 1, testSetupConfigId: 1, stamped: true, startedAt: null, testResultStatus: null }])
            expect(await setup.query('select "testId", "dutEntityName" from main."SvtTestListToEntityName"'))
                .toEqual([{ testId: 1, dutEntityName: 'Asic' }])
            expect(await setup.query('select "testId", "dutId" from main."SvtTestListToEntityId"')).toEqual([{ testId: 1, dutId: 1 }])
        })

        it('accepts a chip and a chip block as the device', async () => {
            await setup.query(
                'insert into main."ChipBlock" ("chipId", "blockType", "serialNumber") values (1, ?, ?)',
                ['AncMPW2_SLDO', 'B-1'],
            )

            const chip = await createTest(CHIP_TEST_CREATE)
            const block = await createTest({ ...CREATE, dutEntityName: EpicSvtDutEntityName.ChipBlock, dutId: 1 })

            expect(chip).toMatchObject({ dutEntityName: 'Chip', dutId: 1 })
            expect(block).toMatchObject({ dutEntityName: 'ChipBlock', dutId: 1 })
        })

        it('rejects a bad device name, a missing device, unknown configs and an unknown key, writing nothing', async () => {
            const cases: [Record<string, unknown>, string][] = [
                [{ ...CREATE, dutEntityName: 'Wafer' }, 'Wafer is not a value of the dutEntityName enum'],
                [{ ...CREATE, dutId: 999 }, 'Asic 999 does not exist'],
                [{ ...CREATE, dutEntityName: 'Chip', dutId: 2 }, 'Chip 2 does not exist'],
                [{ ...CREATE, dutEntityName: 'ChipBlock', dutId: 1 }, 'ChipBlock 1 does not exist'],
                [{ ...CREATE, testTypeConfigId: 999 }, 'Test type config 999 does not exist'],
                [{ ...CREATE, testSetupConfigId: 999 }, 'Test setup config 999 does not exist'],
                [{ ...CREATE, dutId: '1' }, 'dutId'],
                [{ ...CREATE, colour: 'blue' }, 'colour'],
            ]
            for (const [create, message] of cases) {
                const reply = await setup.send({ type: 'CreateSvtTest', data: { create } })
                expect(reply.status, message).toBe('BadRequest')
                expect(reply.error.message).toContain(message)
            }
            expect(await count('SvtTestList')).toBe(0)
            expect(await count('SvtTestListToEntityName')).toBe(0)
            expect(await count('SvtTestListToEntityId')).toBe(0)
        })

    })

    // ── The user of the request (#397) ────────────────────────────

    describe('The user of the request', () => {

        async function createAs(userId: number, create: EpicSvtTestCreateRequest = CREATE): Promise<EpicSvtTestEntity> {
            const reply = await setup.send<EntityReply>(new SvtDbAgentKafkaSvtTests.CreateSvtTestMessage({ create }), asE2eUser(userId))
            expect(reply.status, reply.error.message).toBe('Success')
            return reply.data.entity
        }

        function creators(): Promise<{ id: number; createdByUserId: number | null }[]> {
            return setup.query('select id, "createdByUserId" from main."SvtTestList" order by id')
        }

        it('stores the user of CreateSvtTest as the creator, and every reply that returns the test names it', async () => {
            const anna = await createE2eUser(setup, 'anna', 'Anna Rossi')
            const creator = { createdByUserId: anna, createdByUserName: 'Anna Rossi' }

            const created = await createAs(anna)
            const listed = await getAll()
            const started = await start(created.id, '2026-03-01T10:15:30Z')
            const finished = await setup.send<EntityReply>({
                type: 'UpdateSvtTestFinish',
                data: { id: created.id, update: { finishedAt: '2026-03-01T11:00:00Z', pathToResult: '/r', testResultStatus: 'SUCCESS' } },
            })

            expect(await creators()).toEqual([{ id: created.id, createdByUserId: anna }])
            expect(created).toMatchObject(creator)
            expect(listed.items).toEqual([created])
            expect(started.entity).toMatchObject(creator)
            expect(finished.data.entity).toMatchObject(creator)
        })

        it('leaves createdByUserId NULL for a request without the header, and the replies have no creator', async () => {
            const created = await createTest(CREATE)

            expect(await creators()).toEqual([{ id: created.id, createdByUserId: null }])
            expect(created).toMatchObject(NO_CREATOR)
            expect((await getAll()).items[0]).toMatchObject(NO_CREATOR)
        })

        it('gives two users two ids, and the name of a user who was switched off after the create', async () => {
            const anna = await createE2eUser(setup, 'anna', 'Anna Rossi')
            const bruno = await createE2eUser(setup, 'bruno', 'Bruno Weber')
            await createAs(anna)
            await createAs(bruno, CHIP_TEST_CREATE)
            await switchOffE2eUser(setup, anna)

            const listed = await getAll()

            expect(listed.items.map(({ createdByUserId, createdByUserName }) => ({ createdByUserId, createdByUserName }))).toEqual([
                { createdByUserId: bruno, createdByUserName: 'Bruno Weber' },
                { createdByUserId: anna, createdByUserName: 'Anna Rossi' },
            ])
        })

        it('pages with the creators and reads them with the page, not with one query per test', async () => {
            await createAs(await createE2eUser(setup, 'anna', 'Anna Rossi'))
            const one = await countE2eQueries(setup, () => getAll())

            for (const login of ['bruno', 'carla', 'dario']) {
                await createAs(await createE2eUser(setup, login, login))
            }
            const four = await countE2eQueries(setup, () => getAll())
            const all = (await getAll()).items

            expect(all.map((test) => test.createdByUserName)).toEqual(['dario', 'carla', 'bruno', 'Anna Rossi'])
            expect(four).toBe(one)
            await expectListPaging(setup, 'GetAllSvtTests', all)
        })

    })

    // ── UpdateSvtTestStart ────────────────────────────────────────

    describe('UpdateSvtTestStart', () => {

        it('records the start time: ISO 8601 in and out, stored as UTC', async () => {
            await createTest(CREATE)

            const reply = await setup.send<EntityReply>({
                type: 'UpdateSvtTestStart', data: { id: 1, update: { startedAt: '2026-03-01T10:15:30Z' } },
            })

            expect(reply).toMatchObject({ type: 'UpdateSvtTestStartReply', status: 'Success' })
            expect(reply.data.entity).toMatchObject({ id: 1, ...CREATE, startedAt: '2026-03-01T10:15:30.000Z', finishedAt: null })
            expect(Object.keys(reply.data.entity)).toEqual(TEST_KEYS)
            expect(await setup.query('select "startedAt"::text as "startedAt" from main."SvtTestList"'))
                .toEqual([{ startedAt: '2026-03-01 10:15:30' }])
        })

        it('refuses a test that has a result, from a run or from the queue, and changes nothing (D13 of #471)', async () => {
            const anna = await createE2eUser(setup, 'anna', 'Anna Rossi')
            await createTest(CREATE)
            await createTest(CREATE)
            await createTest(CREATE)
            await start(1, '2026-03-01T10:00:00Z')
            await recordFinish(1, 'FAILURE')
            await recordFinish(2, 'SUCCESS')
            await send({ type: 'QueueSvtTests', data: { ids: [3] } }, anna)
            await send({ type: 'FinishQueuedSvtTests', data: { ids: [3], testResultStatus: 'CANCELLED', resultMessage: 'Cancelled' } })
            const rows = () => setup.query('select * from main."SvtTestList" order by id')
            const before = await rows()

            const cases: [number, string][] = [[1, 'FAILURE'], [2, 'SUCCESS'], [3, 'CANCELLED']]
            for (const [id, status] of cases) {
                const reply = await setup.send({ type: 'UpdateSvtTestStart', data: { id, update: { startedAt: '2026-03-02T10:00:00Z' } } })
                expect(reply, String(id)).toEqual({
                    type: 'UpdateSvtTestStartReply',
                    status: 'BadRequest',
                    data: null,
                    error: { code: -1, message: `Test ${id} has a result already (${status}): it cannot be started` },
                })
            }
            expect(await rows()).toEqual(before)
            expect(await setup.query('select id, "startedAt"::text as "startedAt" from main."SvtTestList" order by id')).toEqual([
                { id: 1, startedAt: '2026-03-01 10:00:00' },
                { id: 2, startedAt: null },
                { id: 3, startedAt: null },
            ])
        })

        it('starts a queued test: it is RUNNING, it keeps queuedAt and its user, and it leaves the queue', async () => {
            const anna = await createE2eUser(setup, 'anna', 'Anna Rossi')
            await createTest(CREATE)
            await createTest(CREATE)
            await send({ type: 'QueueSvtTests', data: { ids: [1, 2] } }, anna)
            const queuedAt = (await getAll()).items[0].queuedAt

            const started = await start(1, '2026-03-01T10:15:30Z')

            expect(started.entity).toMatchObject({
                id: 1, startedAt: '2026-03-01T10:15:30.000Z', queuedAt, queuedByUserId: anna, queuedByUserName: 'Anna Rossi',
            })
            expect(queuedAt).toMatch(ISO_DATE_TIME)
            expect(await ids({ filter: { testStates: [EpicSvtTestState.Running] } })).toEqual([1])
            const queue = await setup.send<SvtDbAgentKafkaSvtTests.GetSvtTestQueueReplyMessageData>({ type: 'GetSvtTestQueue' })
            expect(queue.data.items.map((item) => item.test.id)).toEqual([2])
        })

        it('replaces the start of a test without a result: a second start still overwrites the first', async () => {
            await createTest(CREATE)
            await start(1, '2026-03-01T10:00:00Z')

            const second = await start(1, '2026-03-01T11:00:00Z')

            expect(second.entity).toMatchObject({ startedAt: '2026-03-01T11:00:00.000Z', testResultStatus: null })
            expect(await setup.query('select "startedAt"::text as "startedAt" from main."SvtTestList"'))
                .toEqual([{ startedAt: '2026-03-01 11:00:00' }])
        })

        it('answers NotFound for an unknown test and BadRequest for a malformed update', async () => {
            await createTest(CREATE)
            const cases: [Record<string, unknown>, string, string][] = [
                [{ id: 999, update: { startedAt: '2026-03-01T10:15:30Z' } }, 'NotFound', 'Test 999 not found'],
                [{ id: 1, update: { startedAt: 'yesterday' } }, 'BadRequest', 'startedAt'],
                [{ id: 1, update: {} }, 'BadRequest', 'startedAt'],
                [{ id: 1, update: { startedAt: '2026-03-01T10:15:30Z', pathToResult: '/x' } }, 'BadRequest', 'pathToResult'],
                [{ update: { startedAt: '2026-03-01T10:15:30Z' } }, 'BadRequest', 'data.id must be an integer'],
            ]
            for (const [data, status, message] of cases) {
                const reply = await setup.send({ type: 'UpdateSvtTestStart', data })
                expect(reply.status, message).toBe(status)
                expect(reply.error.message).toContain(message)
            }
            expect(await setup.query('select "startedAt" from main."SvtTestList"')).toEqual([{ startedAt: null }])
        })

    })

    // ── UpdateSvtTestFinish ───────────────────────────────────────

    describe('UpdateSvtTestFinish', () => {

        const finish = {
            finishedAt: '2026-03-01T11:00:00.500Z',
            pathToResult: '/results/test-1',
            testResultStatus: EpicSvtTestResultStatus.PartialSuccess,
        }

        it('records the finish time, the result path and the result status', async () => {
            await createTest(CREATE)
            await start(1, '2026-03-01T10:15:30Z')

            const reply = await setup.send<EntityReply>({ type: 'UpdateSvtTestFinish', data: { id: 1, update: finish } })

            expect(reply).toMatchObject({ type: 'UpdateSvtTestFinishReply', status: 'Success' })
            expect(reply.data.entity).toMatchObject({ id: 1, startedAt: '2026-03-01T10:15:30.000Z', ...finish })
            expect(await setup.query(
                'select "finishedAt"::text as "finishedAt", "pathToResult", "testResultStatus" from main."SvtTestList"',
            )).toEqual([{ finishedAt: '2026-03-01 11:00:00.5', pathToResult: '/results/test-1', testResultStatus: 'PARTIAL_SUCCESS' }])
            expect(await ids({ filter: { testResultStatuses: ['PARTIAL_SUCCESS'] } })).toEqual([1])
        })

        it('rejects a status outside the contract enum, a missing field and an unknown test', async () => {
            await createTest(CREATE)
            const cases: [Record<string, unknown>, string, string][] = [
                [{ id: 1, update: { ...finish, testResultStatus: 'Completed' } }, 'BadRequest', 'testResultStatus'],
                [{ id: 1, update: { finishedAt: finish.finishedAt, testResultStatus: 'SUCCESS' } }, 'BadRequest', 'pathToResult'],
                [{ id: 1, update: { ...finish, finishedAt: 'later' } }, 'BadRequest', 'finishedAt'],
                [{ id: 999, update: finish }, 'NotFound', 'Test 999 not found'],
            ]
            for (const [data, status, message] of cases) {
                const reply = await setup.send({ type: 'UpdateSvtTestFinish', data })
                expect(reply.status, message).toBe(status)
                expect(reply.error.message).toContain(message)
            }
            expect(await setup.query('select "finishedAt", "testResultStatus" from main."SvtTestList"'))
                .toEqual([{ finishedAt: null, testResultStatus: null }])
        })

        it('records the result message as it is sent, and every reply that carries the test returns it', async () => {
            await createTest(CREATE)
            const resultMessage = '  VoltageSweep FAILURE: \'15 V\' is over the limit of step 3; see "log.txt"\t'

            const finished = await recordFinish(1, 'FAILURE', { resultMessage })

            expect(finished.entity).toMatchObject({ id: 1, testResultStatus: 'FAILURE', resultMessage })
            expect(Object.keys(finished.entity)).toEqual(TEST_KEYS)
            expect(await setup.query('select "resultMessage" from main."SvtTestList"')).toEqual([{ resultMessage }])
            expect((await getAll()).items[0]).toMatchObject({ resultMessage })
            const processingData = await setup.send<ProcessingDataReply>({ type: 'GetSvtTestProcessingData', data: { id: 1 } })
            expect(processingData.data.entity.test).toMatchObject({ resultMessage })
        })

        it('records no result message for a finish without the key or with null; a second finish replaces the message', async () => {
            await createTest(CREATE)
            await createTest(CREATE)
            await createTest(CREATE)

            expect((await recordFinish(1, 'SUCCESS')).entity.resultMessage).toBeNull()
            expect((await recordFinish(2, 'ERROR', { resultMessage: null })).entity.resultMessage).toBeNull()
            expect((await recordFinish(3, 'ERROR', { resultMessage: '' })).entity.resultMessage).toBe('')
            await recordFinish(1, 'ERROR', { resultMessage: 'Tool did not answer' })
            expect((await recordFinish(1, 'SUCCESS')).entity).toMatchObject({ testResultStatus: 'SUCCESS', resultMessage: null })
            expect(await setup.query('select id, "resultMessage" from main."SvtTestList" order by id')).toEqual([
                { id: 1, resultMessage: null },
                { id: 2, resultMessage: null },
                { id: 3, resultMessage: '' },
            ])
        })

        it('takes a result message of 2000 characters, and refuses 2001 characters, a NUL and a value that is not a text', async () => {
            await createTest(CREATE)
            const cases: [unknown, string][] = [
                ['x'.repeat(2001), 'data.update: resultMessage must be at most 2000 characters long'],
                ['🙂'.repeat(2001), 'data.update: resultMessage must be at most 2000 characters long'],
                // PostgreSQL cannot store NUL in a text (22021): a BadRequest, not an UnexpectedError.
                ['Run ERROR: \u0000 in the log', 'data.update: resultMessage must not contain the character NUL (U+0000)'],
                [42, 'data.update: resultMessage must be at most 2000 characters long; resultMessage must be a string'],
            ]
            for (const [resultMessage, message] of cases) {
                const update = { finishedAt: '2026-03-01T12:00:00Z', pathToResult: '/r', testResultStatus: 'ERROR', resultMessage }
                const reply = await setup.send({ type: 'UpdateSvtTestFinish', data: { id: 1, update } })
                expect(reply, message).toMatchObject({ status: 'BadRequest', error: { message } })
            }
            expect(await setup.query('select "finishedAt", "resultMessage" from main."SvtTestList"'))
                .toEqual([{ finishedAt: null, resultMessage: null }])

            expect((await recordFinish(1, 'ERROR', { resultMessage: '🙂'.repeat(2000) })).entity.resultMessage).toBe('🙂'.repeat(2000))
        })

    })

    // ── GetSvtTestProcessingData ──────────────────────────────────

    describe('GetSvtTestProcessingData', () => {

        const DUMMY_SWEEP = { family: 'Dummy', familyTestType: 'VoltageSweep' }

        function processingData(data: unknown) {
            return setup.send<ProcessingDataReply>({ type: 'GetSvtTestProcessingData', data })
        }

        async function processingDataOf(id: number) {
            const reply = await processingData({ id })
            expect(reply.status, reply.error.message).toBe('Success')
            return reply.data.entity
        }

        /** The first item of a list message. */
        async function listItem(type: string, id: number): Promise<Record<string, unknown>> {
            const reply = await setup.send<SvtDbAgentKafka.PageReplyMessageData<Record<string, unknown>>>(
                { type, data: { filter: { ids: [id] } } },
            )
            expect(reply.status, reply.error.message).toBe('Success')
            return reply.data.items[0]
        }

        it('reads a test on an ASIC: every part in the form of its list message, the bodies, and the device', async () => {
            await send({ type: 'UpdateSvtTestType', data: { id: 1, update: DUMMY_SWEEP } })
            const anna = await createE2eUser(setup, 'anna', 'Anna Rossi')
            await setup.send(new SvtDbAgentKafkaSvtTests.CreateSvtTestMessage({ create: CREATE }), asE2eUser(anna))
            await start(1, '2026-03-01T10:15:30Z')

            const reply = await setup.send<ProcessingDataReply>(new SvtDbAgentKafkaSvtTests.GetSvtTestProcessingDataMessage({ id: 1 }))

            expect(reply).toMatchObject({ type: 'GetSvtTestProcessingDataReply', status: 'Success', error: { code: 0, message: '' } })
            const entity = reply.data.entity
            expect(Object.keys(entity)).toEqual(['test', 'testTypeConfig', 'testType', 'testSetupConfig', 'testSetup', 'dut'])
            expect(entity.test).toEqual((await getAll()).items[0])
            expect(entity.test).toMatchObject({
                id: 1, ...CREATE, startedAt: '2026-03-01T10:15:30.000Z', createdByUserId: anna, createdByUserName: 'Anna Rossi',
            })
            expect(Object.keys(entity.test)).toEqual(TEST_KEYS)
            expect(entity.testTypeConfig).toEqual({ ...await listItem('GetAllSvtTestTypeConfigs', 1), configBody: SVT_TEST_CONFIG_BODY })
            expect(Object.keys(entity.testTypeConfig)).toEqual(['id', 'testTypeId', 'name', 'note', 'createdAt', 'configBody'])
            expect(entity.testType).toEqual(await listItem('GetAllSvtTestTypes', 1))
            expect(entity.testType).toEqual({ id: 1, name: 'Impedance Test', dutTypes: ['MOSAIX', 'BABYMOSAIX'], ...DUMMY_SWEEP })
            expect(entity.testSetupConfig).toEqual({ ...await listItem('GetAllSvtTestSetupConfigs', 1), configBody: SVT_TEST_CONFIG_BODY })
            expect(Object.keys(entity.testSetupConfig)).toEqual(['id', 'setupId', 'name', 'note', 'createdAt', 'configBody'])
            expect(entity.testSetup).toEqual(await listItem('GetAllSvtTestSetups', 1))
            expect(entity.testSetup).toEqual({ id: 1, name: 'ts_mit', defaultConfigId: 1, generalLocation: 'CERN_186_R_E10' })
            expect(entity.dut).toEqual({ entityName: 'Asic', id: 1, serialNumber: 'W-1_0_0', type: 'MOSAIX' })
        })

        it('gives the serial number and the DUT type of an ASIC, a chip (the family type of its ASIC) and a chip block', async () => {
            await setup.query(
                'insert into main."ChipBlock" ("chipId", "blockType", "serialNumber") values (1, ?, ?)',
                ['AncMPW2_SLDO', 'AncMPW2_SLDO_C-1'],
            )
            await createTest({ ...CREATE, dutId: 2 })
            await createTest(CHIP_TEST_CREATE)
            await createTest({ ...CREATE, dutEntityName: EpicSvtDutEntityName.ChipBlock, dutId: 1 })

            expect((await processingDataOf(1)).dut).toEqual({ entityName: 'Asic', id: 2, serialNumber: 'W-1_0_1', type: 'BABYMOSAIX' })
            expect((await processingDataOf(2)).dut).toEqual({ entityName: 'Chip', id: 1, serialNumber: 'C-1', type: 'MOSAIX' })
            expect((await processingDataOf(3)).dut)
                .toEqual({ entityName: 'ChipBlock', id: 1, serialNumber: 'AncMPW2_SLDO_C-1', type: 'AncMPW2_SLDO' })
            expect(Object.keys((await processingDataOf(3)).dut)).toEqual(['entityName', 'id', 'serialNumber', 'type'])
        })

        it('returns JSON5 bodies byte for byte, and the configurations of the test, not the defaults', async () => {
            await send({
                type: 'CreateSvtTestTypeConfig',
                data: { create: { testTypeId: 1, name: 'Impedance Test JSON5', configBody: SVT_TEST_CONFIG_BODY_JSON5, note: 'json5' } },
            })
            await send({
                type: 'CreateSvtTestSetupConfig',
                data: { create: { setupId: 1, name: 'ts_mit_config_json5', configBody: SVT_TEST_CONFIG_BODY_JSON5, note: null } },
            })
            await createTest({ ...CREATE, testTypeConfigId: 3, testSetupConfigId: 2 })

            const entity = await processingDataOf(1)

            expect(entity.testTypeConfig).toMatchObject({ id: 3, name: 'Impedance Test JSON5', configBody: SVT_TEST_CONFIG_BODY_JSON5 })
            expect(entity.testSetupConfig).toMatchObject({ id: 2, note: null, configBody: SVT_TEST_CONFIG_BODY_JSON5 })
            expect(entity.testSetup.defaultConfigId).toBe(1)
            expect(entity.testType).toEqual(await listItem('GetAllSvtTestTypes', 1))
            expect(entity.testType).toMatchObject({ id: 1, family: null, familyTestType: null })
        })

        it('gives the queue of a queued test: queuedAt and the user who queued it', async () => {
            const bruno = await createE2eUser(setup, 'bruno', 'Bruno Weber')
            await createTest(CREATE)
            await send({ type: 'QueueSvtTests', data: { ids: [1] } }, bruno)

            const test = (await processingDataOf(1)).test

            expect(test).toEqual((await getAll()).items[0])
            expect(test).toMatchObject({ queuedByUserId: bruno, queuedByUserName: 'Bruno Weber', startedAt: null })
            expect(test.queuedAt).toMatch(ISO_DATE_TIME)
        })

        it('gives the finish of a finished test, with its result message', async () => {
            await createTest(CREATE)
            await recordFinish(1, 'FAILURE', { resultMessage: 'VoltageSweep FAILURE: step 3' })

            expect((await processingDataOf(1)).test).toMatchObject({
                testResultStatus: 'FAILURE', resultMessage: 'VoltageSweep FAILURE: step 3', pathToResult: '/results/test-1',
            })
        })

        it('answers Success with a device of null serial number and type when the device is not found', async () => {
            await createTest(CREATE)
            await createTest(CREATE)
            await setup.query('update main."SvtTestListToEntityId" set "dutId" = 999 where "testId" = 1')
            await setup.query('delete from main."SvtTestListToEntityId" where "testId" = 2')
            await setup.query('delete from main."SvtTestListToEntityName" where "testId" = 2')

            expect((await processingDataOf(1)).dut).toEqual({ entityName: 'Asic', id: 999, serialNumber: null, type: null })
            const withoutDevice = await processingDataOf(2)
            expect(withoutDevice.dut).toEqual({ entityName: null, id: null, serialNumber: null, type: null })
            expect(withoutDevice.test).toMatchObject({ dutEntityName: null, dutId: null })
        })

        it('answers NotFound for an unknown test and BadRequest for an id that is not an integer', async () => {
            await createTest(CREATE)
            const cases: [unknown, string, string][] = [
                [{ id: 999 }, 'NotFound', 'Test 999 not found'],
                [{ id: '1' }, 'BadRequest', 'data.id must be an integer'],
                [{ id: 1.5 }, 'BadRequest', 'data.id must be an integer'],
                [{ testId: 1 }, 'BadRequest', 'data.id must be an integer'],
                [null, 'BadRequest', 'data.id must be an integer'],
                [[1], 'BadRequest', 'data must be an object'],
            ]
            for (const [data, status, message] of cases) {
                const reply = await processingData(data)
                expect(reply, message).toEqual({ type: 'GetSvtTestProcessingDataReply', status, data: null, error: { code: -1, message } })
            }
        })

        it('reads in one read-only transaction at REPEATABLE READ: every statement runs in it, and it writes nothing', async () => {
            await createTest(CREATE)
            const before = await setup.query('select * from main."SvtTestList"')
            const connection = setup.getOrm().em.getConnection()
            const begin = vi.spyOn(connection, 'begin')
            // `execute(query, params, method, ctx, loggerContext)`: `ctx` is the transaction a statement runs in, none outside
            const execute = vi.spyOn(connection, 'execute')
            try {
                await processingDataOf(1)

                expect(begin).toHaveBeenCalledTimes(1)
                expect(begin.mock.calls[0][0]).toMatchObject({ isolationLevel: 'repeatable read', readOnly: true })
                const transaction: unknown = await begin.mock.results[0].value
                const statements = execute.mock.calls.map(([query, , , ctx]) => ({
                    query: String(query).slice(0, 80),
                    inTheTransaction: ctx !== undefined && ctx === transaction,
                }))
                // the test, its two device rows, both configurations, the test type and its DUT types, the setup and its
                // default, the device
                expect(statements.length).toBeGreaterThanOrEqual(10)
                expect(statements).toEqual(statements.map((statement) => ({ ...statement, inTheTransaction: true })))
            }
            finally {
                execute.mockRestore()
                begin.mockRestore()
            }
            expect(await setup.query('select * from main."SvtTestList"')).toEqual(before)
        })

        it('reads one snapshot: a write committed by another client after the first statement shows only in the next read', async () => {
            await send({ type: 'UpdateSvtTestType', data: { id: 1, update: DUMMY_SWEEP } })
            await createTest(CHIP_TEST_CREATE)
            const connection = setup.getOrm().em.getConnection()
            const executeOutside = connection.execute.bind(connection)
            let written = false
            const execute = vi.spyOn(connection, 'execute').mockImplementation(async (...args) => {
                const result = await executeOutside(...args)
                if (!written && args[3] !== undefined) {
                    written = true
                    // Without a transaction, each statement runs on a connection of the pool and is committed at once.
                    await executeOutside('update main."SvtTestType" set family = \'Other\', "familyTestType" = \'OtherType\' where id = 1')
                    await executeOutside('update main."SvtTestTypeConfig" set "configBody" = \'{"changed": true}\' where id = 2')
                    await executeOutside('update main."SvtTestSetup" set name = \'renamed\' where id = 1')
                    await executeOutside('update main."Chip" set "serialNumber" = \'C-1-new\' where id = 1')
                }
                return result
            })
            let during: EpicSvtTestProcessingData
            try {
                during = await processingDataOf(1)
            }
            finally {
                execute.mockRestore()
            }
            const after = await processingDataOf(1)
            const impedanceTest = { id: 1, name: 'Impedance Test', dutTypes: ['MOSAIX', 'BABYMOSAIX'] }

            expect(written).toBe(true)
            expect({
                testType: during.testType, configBody: during.testTypeConfig.configBody, setupName: during.testSetup.name, dut: during.dut,
            }).toEqual({
                testType: { ...impedanceTest, ...DUMMY_SWEEP },
                configBody: '{}',
                setupName: 'ts_mit',
                dut: { entityName: 'Chip', id: 1, serialNumber: 'C-1', type: 'MOSAIX' },
            })
            expect({
                testType: after.testType, configBody: after.testTypeConfig.configBody, setupName: after.testSetup.name, dut: after.dut,
            }).toEqual({
                testType: { ...impedanceTest, family: 'Other', familyTestType: 'OtherType' },
                configBody: '{"changed": true}',
                setupName: 'renamed',
                dut: { entityName: 'Chip', id: 1, serialNumber: 'C-1-new', type: 'MOSAIX' },
            })
        })

    })

})
