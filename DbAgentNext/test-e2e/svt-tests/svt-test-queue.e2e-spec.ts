import {
    EpicSvtDutEntityName,
    EpicSvtTestCreateRequest,
    EpicSvtTestQueueResult,
    EpicSvtTestResultStatus,
    EpicSvtTestSetupCreateRequest,
} from 'svt-ts-types'
import {
    EpicSvtTestEntity,
    SvtDbAgentKafka,
    SvtDbAgentKafkaSvtTests,
    SvtDbAgentKafkaSvtTestSetups,
    SvtDbAgentKafkaSvtTestTypes,
    SvtDbAgentKafkaWafers,
    SvtDbAgentKafkaWaferTypes,
} from 'svt-ts-types/kafka'

import {
    asE2eUser,
    createE2eUser,
    E2eRequest,
    expectListPaging,
    SVT_TEST_KEYS,
    SVT_TEST_SETUP_CREATE,
    SVT_TEST_TYPE_CREATE,
    switchOffE2eUser,
    TestSetup,
} from '../utils'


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

/** The second test setup, with its configuration 2. */
const SETUP_2_CREATE: EpicSvtTestSetupCreateRequest = {
    name: 'ts_two',
    generalLocation: 'CERN_186_R_E10',
    defaultConfig: { name: 'ts_two_config_v0', configBody: '{}', note: null },
}

/** A test of the ASIC on test setup 1 (configuration 1), and one on test setup 2 (configuration 2). */
const ON_SETUP_1: EpicSvtTestCreateRequest = {
    dutEntityName: EpicSvtDutEntityName.Asic, dutId: 1, testTypeConfigId: 1, testSetupConfigId: 1,
}
const ON_SETUP_2: EpicSvtTestCreateRequest = { ...ON_SETUP_1, testSetupConfigId: 2 }

const IDS_MESSAGE = 'data: ids must be a list of 1 to 100 different test ids'

type QueueReply = SvtDbAgentKafkaSvtTests.QueueSvtTestsReplyMessageData
type QueueListReply = SvtDbAgentKafkaSvtTests.GetSvtTestQueueReplyMessageData
type ListReply = SvtDbAgentKafka.PageReplyMessageData<EpicSvtTestEntity>

/** The columns of the tests that the writes of the queue and of a run change, as text. */
type TestRow = {
    id: number
    queuedAt: string | null
    queuedByUserId: number | null
    startedAt: string | null
    finishedAt: string | null
    pathToResult: string | null
    testResultStatus: string | null
    resultMessage: string | null
}

describe('The queue of the SVT tests (e2e)', () => {

    const setup = new TestSetup()
    let anna: number
    let bruno: number

    beforeAll(() => setup.init())
    afterAll(() => setup.close())

    /** ASIC 1, test type 1 with configuration 1, test setups 1 and 2 with configurations 1 and 2, users Anna and Bruno. */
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
            new SvtDbAgentKafkaSvtTestSetups.CreateSvtTestSetupMessage({ create: SETUP_2_CREATE }),
        ]) {
            await ok(message)
        }
        anna = await createE2eUser(setup, 'anna', 'Anna Rossi')
        bruno = await createE2eUser(setup, 'bruno', 'Bruno Weber')
    })

    /** Sends a request and expects a `Success`; returns its `data`. */
    async function ok<T = Record<string, any>>(message: E2eRequest, userId?: number): Promise<T> {
        const reply = await setup.send<T>(message, userId === undefined ? undefined : asE2eUser(userId))
        expect(reply.status, `${message.type}: ${reply.error.message}`).toBe('Success')
        return reply.data
    }

    /** Creates the tests, one per item, and returns their ids. */
    async function createTests(...creates: EpicSvtTestCreateRequest[]): Promise<number[]> {
        const ids: number[] = []
        for (const create of creates) {
            ids.push((await ok(new SvtDbAgentKafkaSvtTests.CreateSvtTestMessage({ create }))).entity.id)
        }
        return ids
    }

    async function queue(ids: number[], userId = anna): Promise<EpicSvtTestQueueResult[]> {
        return (await ok<QueueReply>(new SvtDbAgentKafkaSvtTests.QueueSvtTestsMessage({ ids }), userId)).items
    }

    async function finishQueued(
        ids: number[],
        testResultStatus: SvtDbAgentKafkaSvtTests.FinishQueuedSvtTestsStatus,
        resultMessage: string,
    ): Promise<EpicSvtTestQueueResult[]> {
        const message = new SvtDbAgentKafkaSvtTests.FinishQueuedSvtTestsMessage({ ids, testResultStatus, resultMessage })
        return (await ok<SvtDbAgentKafkaSvtTests.FinishQueuedSvtTestsReplyMessageData>(message)).items
    }

    async function getQueue(data: SvtDbAgentKafkaSvtTests.GetSvtTestQueueData = {}): Promise<QueueListReply> {
        return ok<QueueListReply>(new SvtDbAgentKafkaSvtTests.GetSvtTestQueueMessage(data))
    }

    /** The ids of the queue, in its order. */
    async function queueIds(data: SvtDbAgentKafkaSvtTests.GetSvtTestQueueData = {}): Promise<number[]> {
        return (await getQueue(data)).items.map((item) => item.test.id)
    }

    function start(id: number, startedAt = '2026-03-01T10:00:00Z') {
        return setup.send({ type: 'UpdateSvtTestStart', data: { id, update: { startedAt } } })
    }

    function recordFinish(id: number, testResultStatus: string) {
        return ok({
            type: 'UpdateSvtTestFinish',
            data: { id, update: { finishedAt: '2026-03-01T12:00:00Z', pathToResult: `/results/test-${id}`, testResultStatus } },
        })
    }

    /** A test as `GetAllSvtTests` gives it. */
    async function listed(id: number): Promise<EpicSvtTestEntity> {
        return (await ok<ListReply>(new SvtDbAgentKafkaSvtTests.GetAllSvtTestsMessage({ filter: { ids: [id] } }))).items[0]
    }

    function rows(ids?: number[]): Promise<TestRow[]> {
        return setup.query<TestRow>(
            `select id, "queuedAt"::text as "queuedAt", "queuedByUserId", "startedAt"::text as "startedAt",
             "finishedAt"::text as "finishedAt", "pathToResult", "testResultStatus", "resultMessage"
             from main."SvtTestList" ${ids ? `where id in (${ids.join(', ')})` : ''} order by id`,
        )
    }

    /** `true` when `iso` is between `before` and `after`, give or take a second (the clocks of Node and of the database). */
    function isBetween(iso: string | null, before: number, after: number): boolean {
        const time = iso === null ? NaN : Date.parse(iso)
        return time >= before - 1000 && time <= after + 1000
    }

    /** Waits until `count` sessions of this database wait for a lock (a table lock or a row lock). */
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
     * Runs two requests one after the other into a table lock that lets the agent read and lock the rows of `SvtTestList`
     * but not write them: the first request locks its row and waits at its write, the second waits for the row lock of
     * the first, then the table lock goes. `begin` and not `transactional`: the requests must not run inside the
     * transaction of the test.
     */
    async function inOrderBehindLock<A, B>(first: () => Promise<A>, second: () => Promise<B>): Promise<[A, B]> {
        const lock = setup.em()
        await lock.begin()
        await lock.execute('lock table main."SvtTestList" in share mode')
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

    // ── QueueSvtTests ─────────────────────────────────────────────

    describe('QueueSvtTests', () => {

        it('queues a pending test: queuedAt from the database in UTC and the user of the header, in the replies of the test', async () => {
            await createTests(ON_SETUP_1)
            const before = Date.now()

            const reply = await setup.send<QueueReply>(new SvtDbAgentKafkaSvtTests.QueueSvtTestsMessage({ ids: [1] }), asE2eUser(anna))

            const after = Date.now()
            expect(reply).toEqual({
                type: 'QueueSvtTestsReply',
                status: 'Success',
                data: { items: [{ id: 1, outcome: 'queued', state: 'QUEUED', testSetupId: 1 }] },
                error: { code: 0, message: '' },
            })
            expect(Object.keys(reply.data.items[0])).toEqual(['id', 'outcome', 'state', 'testSetupId'])
            const [row] = await rows()
            expect(row).toMatchObject({
                queuedByUserId: anna, startedAt: null, finishedAt: null, pathToResult: null, testResultStatus: null, resultMessage: null,
            })
            const test = await listed(1)
            expect(Object.keys(test)).toEqual(SVT_TEST_KEYS)
            expect(test).toMatchObject({ queuedByUserId: anna, queuedByUserName: 'Anna Rossi', startedAt: null })
            expect(isBetween(test.queuedAt, before, after), `${test.queuedAt} between ${before} and ${after}`).toBe(true)
        })

        it('gives the tests of one request one queuedAt and the user of the header; the items in the order of the request', async () => {
            await createTests(ON_SETUP_1, ON_SETUP_1, ON_SETUP_1)

            const items = await queue([3, 1, 2], bruno)

            expect(items.map(({ id, outcome }) => [id, outcome])).toEqual([[3, 'queued'], [1, 'queued'], [2, 'queued']])
            const queued = await rows()
            expect(new Set(queued.map((row) => row.queuedAt)).size).toBe(1)
            expect(queued.map((row) => row.queuedByUserId)).toEqual([bruno, bruno, bruno])
        })

        it('needs the header svt_userId: its first check, and nothing is written', async () => {
            await createTests(ON_SETUP_1)
            const message = 'QueueSvtTests needs the header svt_userId'

            for (const data of [{ ids: [1] }, { ids: [] }, null]) {
                const reply = await setup.send({ type: 'QueueSvtTests', data })
                expect(reply, JSON.stringify(data))
                    .toEqual({ type: 'QueueSvtTestsReply', status: 'BadRequest', data: null, error: { code: -1, message } })
            }
            expect(await rows()).toMatchObject([{ queuedAt: null, queuedByUserId: null }])
        })

        it('queues only the pending test of a request with a pending, a queued, a running, an ended and an unknown test', async () => {
            await createTests(ON_SETUP_1, ON_SETUP_1, ON_SETUP_2, ON_SETUP_1)
            await queue([2])
            expect((await start(3)).status).toBe('Success')
            await recordFinish(4, 'SUCCESS')
            const others = await rows([2, 3, 4])

            const items = await queue([1, 2, 3, 4, 99], bruno)

            expect(items).toEqual([
                { id: 1, outcome: 'queued', state: 'QUEUED', testSetupId: 1 },
                { id: 2, outcome: 'notPending', state: 'QUEUED', testSetupId: 1 },
                { id: 3, outcome: 'notPending', state: 'RUNNING', testSetupId: 2 },
                { id: 4, outcome: 'notPending', state: 'SUCCESS', testSetupId: 1 },
                { id: 99, outcome: 'notFound', state: null, testSetupId: null },
            ])
            expect(await rows([2, 3, 4])).toEqual(others)
            expect(others.map((row) => row.queuedByUserId)).toEqual([anna, null, null])
            expect(await rows([1])).toMatchObject([{ queuedByUserId: bruno }])
            expect((await rows([1]))[0].queuedAt).not.toBeNull()
        })

        it('answers Success when it queues nothing: the items say why', async () => {
            await createTests(ON_SETUP_1)
            await recordFinish(1, 'CANCELLED')

            expect(await queue([1, 2])).toEqual([
                { id: 1, outcome: 'notPending', state: 'CANCELLED', testSetupId: 1 },
                { id: 2, outcome: 'notFound', state: null, testSetupId: null },
            ])
            expect(await rows()).toMatchObject([{ queuedAt: null, queuedByUserId: null }])
        })

        it('takes 100 ids, and refuses 0 ids, 101 ids, the same id twice, an id that is not a test id, and another key', async () => {
            await createTests(ON_SETUP_1)
            const cases: [unknown, string][] = [
                [{ ids: [] }, IDS_MESSAGE],
                [{ ids: Array.from({ length: 101 }, (_, index) => index + 1) }, IDS_MESSAGE],
                [{ ids: [1, 1] }, IDS_MESSAGE],
                [{ ids: ['1'] }, IDS_MESSAGE],
                [{ ids: [1.5] }, IDS_MESSAGE],
                [{ ids: [0] }, IDS_MESSAGE],
                [{ ids: [2147483648] }, IDS_MESSAGE],
                [{ ids: 1 }, IDS_MESSAGE],
                [{}, IDS_MESSAGE],
                [{ ids: [1], testSetupId: 1 }, 'data: property testSetupId should not exist'],
                [[1], 'data must be an object'],
            ]
            for (const [data, message] of cases) {
                const reply = await setup.send({ type: 'QueueSvtTests', data }, asE2eUser(anna))
                expect(reply, JSON.stringify(data)).toMatchObject({ status: 'BadRequest', data: null, error: { message } })
            }
            expect(await rows()).toMatchObject([{ queuedAt: null }])

            const hundred = await queue(Array.from({ length: 100 }, (_, index) => 2147483647 - index))
            expect(hundred.every((item) => item.outcome === 'notFound')).toBe(true)
            expect(hundred).toHaveLength(100)
        })

        it('names the setup of each test: the setup of its setup configuration', async () => {
            await createTests(ON_SETUP_2, ON_SETUP_1)

            expect((await queue([1, 2])).map(({ id, testSetupId }) => ({ id, testSetupId }))).toEqual([
                { id: 1, testSetupId: 2 },
                { id: 2, testSetupId: 1 },
            ])
            const queued = await rows()
            expect(queued).toMatchObject([{ id: 1, queuedByUserId: anna }, { id: 2, queuedByUserId: anna }])
            expect(queued.map((row) => row.queuedAt)).toEqual([expect.any(String), queued[0].queuedAt])
        })

        it('gives the name of a user who was switched off after the request', async () => {
            await createTests(ON_SETUP_1)
            await queue([1], bruno)
            await switchOffE2eUser(setup, bruno)

            expect(await listed(1)).toMatchObject({ queuedByUserId: bruno, queuedByUserName: 'Bruno Weber' })
        })

    })

    // ── FinishQueuedSvtTests ──────────────────────────────────────

    describe('FinishQueuedSvtTests', () => {

        it('ends a queued test with CANCELLED or ERROR: finishedAt from the database, no start, no path, the message stored', async () => {
            await createTests(ON_SETUP_1, ON_SETUP_2)
            await queue([1, 2])
            const queuedBefore = await rows()
            const before = Date.now()

            const reply = await setup.send(new SvtDbAgentKafkaSvtTests.FinishQueuedSvtTestsMessage({
                ids: [1], testResultStatus: EpicSvtTestResultStatus.Cancelled,
                resultMessage: 'Cancelled in the queue by user 1',
            }))
            const refused = await finishQueued([2], EpicSvtTestResultStatus.Error,
                'The agent of test setup 2 refused the test: the tool has no test type "Run"')

            const after = Date.now()
            expect(reply).toEqual({
                type: 'FinishQueuedSvtTestsReply',
                status: 'Success',
                data: { items: [{ id: 1, outcome: 'finished', state: 'CANCELLED', testSetupId: 1 }] },
                error: { code: 0, message: '' },
            })
            expect(refused).toEqual([{ id: 2, outcome: 'finished', state: 'ERROR', testSetupId: 2 }])
            expect(await rows()).toEqual([
                {
                    ...queuedBefore[0], startedAt: null, finishedAt: expect.any(String), pathToResult: null,
                    testResultStatus: 'CANCELLED', resultMessage: 'Cancelled in the queue by user 1',
                },
                {
                    ...queuedBefore[1], startedAt: null, finishedAt: expect.any(String), pathToResult: null,
                    testResultStatus: 'ERROR', resultMessage: 'The agent of test setup 2 refused the test: the tool has no test type "Run"',
                },
            ])
            const test = await listed(1)
            expect(test).toMatchObject({ queuedByUserId: anna, queuedByUserName: 'Anna Rossi', testResultStatus: 'CANCELLED' })
            expect(test.queuedAt).not.toBeNull()
            expect(isBetween(test.finishedAt, before, after), `${test.finishedAt} between ${before} and ${after}`).toBe(true)
            expect(await queueIds()).toEqual([])
        })

        it('leaves a pending, a running and an ended test alone (notQueued), and answers notFound for an unknown id', async () => {
            await createTests(ON_SETUP_1, ON_SETUP_1, ON_SETUP_1, ON_SETUP_1, ON_SETUP_2)
            await queue([2, 3, 5])
            expect((await start(2)).status).toBe('Success')
            await finishQueued([3], EpicSvtTestResultStatus.Cancelled, 'Cancelled first')
            await recordFinish(4, 'SUCCESS')
            const before = await rows([1, 2, 3, 4, 5])

            const items = await finishQueued([1, 2, 3, 4, 5, 99], EpicSvtTestResultStatus.Cancelled,
                'Cancelled again')

            expect(items).toEqual([
                { id: 1, outcome: 'notQueued', state: 'PENDING', testSetupId: 1 },
                { id: 2, outcome: 'notQueued', state: 'RUNNING', testSetupId: 1 },
                { id: 3, outcome: 'notQueued', state: 'CANCELLED', testSetupId: 1 },
                { id: 4, outcome: 'notQueued', state: 'SUCCESS', testSetupId: 1 },
                { id: 5, outcome: 'finished', state: 'CANCELLED', testSetupId: 2 },
                { id: 99, outcome: 'notFound', state: null, testSetupId: null },
            ])
            expect(await rows([1, 2, 3, 4, 5])).toEqual([
                ...before.slice(0, 4),
                { ...before[4], finishedAt: expect.any(String), testResultStatus: 'CANCELLED', resultMessage: 'Cancelled again' },
            ])
            expect(before[2]).toMatchObject({ testResultStatus: 'CANCELLED', resultMessage: 'Cancelled first' })
            expect(before[4]).toMatchObject({ queuedByUserId: anna, startedAt: null, finishedAt: null, pathToResult: null })
        })

        it('takes a message of 2000 characters; refuses another status, a message of 0 or 2001 characters, a NUL, bad ids', async () => {
            await createTests(ON_SETUP_1)
            await queue([1])
            const valid = { ids: [1], testResultStatus: 'ERROR', resultMessage: 'Refused' }
            const statusMessage = 'data: testResultStatus must be CANCELLED or ERROR: a test that waits did not run'
            const lengthMessage = 'data: resultMessage must be 1 to 2000 characters long'
            const cases: [unknown, string][] = [
                [{ ...valid, testResultStatus: 'SUCCESS' }, statusMessage],
                [{ ...valid, testResultStatus: 'FAILURE' }, statusMessage],
                [{ ...valid, testResultStatus: 'Completed' }, statusMessage],
                [{ ids: [1], resultMessage: 'Refused' }, statusMessage],
                [{ ...valid, resultMessage: '' }, lengthMessage],
                [{ ...valid, resultMessage: 'x'.repeat(2001) }, lengthMessage],
                [{ ...valid, resultMessage: '🙂'.repeat(2001) }, lengthMessage],
                [{ ...valid, resultMessage: 'Refused: \u0000' }, 'data: resultMessage must not contain the character NUL (U+0000)'],
                [{ ...valid, resultMessage: null }, 'resultMessage must be a string'],
                [{ ...valid, ids: [] }, IDS_MESSAGE],
                [{ ...valid, ids: [1, 1] }, IDS_MESSAGE],
                [{ ...valid, finishedAt: '2026-03-01T12:00:00Z' }, 'data: property finishedAt should not exist'],
            ]
            for (const [data, message] of cases) {
                const reply = await setup.send({ type: 'FinishQueuedSvtTests', data })
                expect(reply, JSON.stringify(data).slice(0, 80)).toMatchObject({ status: 'BadRequest', data: null })
                expect(reply.error.message, JSON.stringify(data).slice(0, 80)).toContain(message)
            }
            expect(await rows()).toMatchObject([{ finishedAt: null, testResultStatus: null, resultMessage: null }])

            const long = '🙂'.repeat(2000)
            expect(await finishQueued([1], EpicSvtTestResultStatus.Error, long)).toMatchObject([
                { outcome: 'finished' },
            ])
            expect(await rows()).toMatchObject([{ resultMessage: long }])
        })

    })

    // ── GetSvtTestQueue ───────────────────────────────────────────

    describe('GetSvtTestQueue', () => {

        it('gives the queued tests in their order: by queuedAt across two requests, by id inside one, each with its setup', async () => {
            await createTests(ON_SETUP_1, ON_SETUP_1, ON_SETUP_1, ON_SETUP_2, ON_SETUP_2)
            await queue([5, 3])
            await queue([4, 1], bruno)
            // The rows of 3 and 1 are written again (no value changes): each now lies behind the row of the other test of
            // its request in the table, so a read in the order of the table gives 5 before 3 and 4 before 1. Only the key
            // `id` of the order gives 3 before 5 and 1 before 4.
            await setup.query('update main."SvtTestList" set "pathToResult" = null where id in (3, 1)')
            const heap = (await setup.query<{ id: number }>(
                'select id from main."SvtTestList" where "queuedAt" is not null order by ctid',
            )).map((row) => row.id)
            expect(heap.indexOf(5), heap.join()).toBeLessThan(heap.indexOf(3))
            expect(heap.indexOf(4), heap.join()).toBeLessThan(heap.indexOf(1))

            const reply = await setup.send<QueueListReply>(new SvtDbAgentKafkaSvtTests.GetSvtTestQueueMessage({}))

            expect(reply).toMatchObject({ type: 'GetSvtTestQueueReply', status: 'Success' })
            expect(reply.data.totalCount).toBe(4)
            expect(reply.data.items.map((item) => [item.testSetupId, item.test.id])).toEqual([[1, 3], [2, 5], [1, 1], [2, 4]])
            expect(Object.keys(reply.data.items[0])).toEqual(['testSetupId', 'test'])
            expect(Object.keys(reply.data.items[0].test)).toEqual(SVT_TEST_KEYS)
            for (const item of reply.data.items) {
                expect(item.test).toEqual(await listed(item.test.id))
            }
            expect(reply.data.items.map((item) => item.test.queuedByUserName))
                .toEqual(['Anna Rossi', 'Anna Rossi', 'Bruno Weber', 'Bruno Weber'])
        })

        it('leaves out a test that was started, finished or ended in the queue, and a test that was never queued', async () => {
            await createTests(ON_SETUP_1, ON_SETUP_1, ON_SETUP_1, ON_SETUP_1, ON_SETUP_1)
            await queue([1, 2, 3, 4])
            expect((await start(1)).status).toBe('Success')
            await recordFinish(2, 'SUCCESS')
            await finishQueued([3], EpicSvtTestResultStatus.Cancelled, 'Cancelled')

            expect(await getQueue()).toMatchObject({ items: [{ testSetupId: 1, test: { id: 4 } }], totalCount: 1 })
        })

        it('filters by testSetupIds: one setup, two setups, an empty list, a setup without tests', async () => {
            await createTests(ON_SETUP_1, ON_SETUP_2, ON_SETUP_1, ON_SETUP_2)
            await queue([1, 2, 3, 4])

            expect(await queueIds({ filter: { testSetupIds: [1] } })).toEqual([1, 3])
            expect(await queueIds({ filter: { testSetupIds: [2] } })).toEqual([2, 4])
            expect(await queueIds({ filter: { testSetupIds: [2, 1] } })).toEqual([1, 2, 3, 4])
            expect(await queueIds({ filter: { testSetupIds: [] } })).toEqual([1, 2, 3, 4])
            expect(await queueIds({ filter: { testSetupIds: null } }))
                .toEqual([1, 2, 3, 4])
            expect(await getQueue({ filter: { testSetupIds: [3] } })).toEqual({ items: [], totalCount: 0 })
            expect(await getQueue({ filter: { testSetupIds: [2] }, pager: { limit: 1, offset: 1 } }))
                .toMatchObject({ items: [{ test: { id: 4 } }], totalCount: 2 })
        })

        it('pages in the database, with totalCount', async () => {
            await createTests(ON_SETUP_1, ON_SETUP_2, ON_SETUP_1)
            await queue([3, 2, 1])
            const all = (await getQueue()).items

            expect(all.map((item) => item.test.id)).toEqual([1, 2, 3])
            await expectListPaging(setup, 'GetSvtTestQueue', all)
        })

        it('refuses an unknown filter key and a value of the wrong type, and needs no header', async () => {
            const cases: [unknown, string][] = [
                [{ filter: { setupIds: [1] } }, 'Error: setupIds is not an allowed filter.'],
                [{ filter: { testSetupIds: [1], ids: [1] } }, 'Error: ids is not an allowed filter.'],
                [{ filter: { testSetupIds: '1' } }, 'data.filter.testSetupIds must be a list of integers'],
                [{ filter: [1] }, 'data.filter must be an object'],
            ]
            for (const [data, message] of cases) {
                const reply = await setup.send({ type: 'GetSvtTestQueue', data })
                expect(reply, message)
                    .toEqual({ type: 'GetSvtTestQueueReply', status: 'BadRequest', data: null, error: { code: -1, message } })
            }
            expect(await setup.send({ type: 'GetSvtTestQueue' })).toMatchObject({ status: 'Success', data: { items: [], totalCount: 0 } })
        })

    })

    // ── One write after the other (D13 of #471) ───────────────────

    describe('A start and an end in the queue at the same time', () => {

        it('a start recorded first: FinishQueuedSvtTests then reads the test after its lock, and leaves it alone', async () => {
            await createTests(ON_SETUP_1)
            await queue([1])

            const [started, finished] = await inOrderBehindLock(
                () => start(1, '2026-03-01T10:00:00Z'),
                () => setup.send<SvtDbAgentKafkaSvtTests.FinishQueuedSvtTestsReplyMessageData>({
                    type: 'FinishQueuedSvtTests', data: { ids: [1], testResultStatus: 'CANCELLED', resultMessage: 'Cancelled' },
                }),
            )

            expect(started.status, started.error.message).toBe('Success')
            expect(finished.data.items).toEqual([{ id: 1, outcome: 'notQueued', state: 'RUNNING', testSetupId: 1 }])
            expect(await rows()).toMatchObject([{ startedAt: '2026-03-01 10:00:00', finishedAt: null, testResultStatus: null }])
        })

        it('an end in the queue recorded first: UpdateSvtTestStart then reads the test after its lock, and refuses it', async () => {
            await createTests(ON_SETUP_1)
            await queue([1])

            const [finished, started] = await inOrderBehindLock(
                () => setup.send<SvtDbAgentKafkaSvtTests.FinishQueuedSvtTestsReplyMessageData>({
                    type: 'FinishQueuedSvtTests', data: { ids: [1], testResultStatus: 'CANCELLED', resultMessage: 'Cancelled' },
                }),
                () => start(1, '2026-03-01T10:00:00Z'),
            )

            expect(finished.data.items).toEqual([{ id: 1, outcome: 'finished', state: 'CANCELLED', testSetupId: 1 }])
            expect(started).toMatchObject({
                status: 'BadRequest', error: { message: 'Test 1 has a result already (CANCELLED): it cannot be started' },
            })
            expect(await rows()).toMatchObject([{ startedAt: null, testResultStatus: 'CANCELLED' }])
        })

        it('two requests that queue the same test: the second finds it QUEUED and leaves it alone', async () => {
            await createTests(ON_SETUP_1, ON_SETUP_1)

            const [first, second] = await inOrderBehindLock(
                () => setup.send<QueueReply>({ type: 'QueueSvtTests', data: { ids: [1, 2] } }, asE2eUser(anna)),
                () => setup.send<QueueReply>({ type: 'QueueSvtTests', data: { ids: [2] } }, asE2eUser(bruno)),
            )

            expect(first.data.items.map((item) => item.outcome)).toEqual(['queued', 'queued'])
            expect(second.data.items).toEqual([{ id: 2, outcome: 'notPending', state: 'QUEUED', testSetupId: 1 }])
            expect((await rows()).map((row) => row.queuedByUserId)).toEqual([anna, anna])
        })

    })

})
