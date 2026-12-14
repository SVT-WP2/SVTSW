import { ClientKafka } from '@nestjs/microservices'
import { firstValueFrom } from 'rxjs'
import {
    EpicApiPageResponse,
    EpicSvtDutEntityName,
    EpicSvtTest,
    EpicSvtTestCreateRequest,
    EpicSvtTestQueuePage,
    SvtUserRole,
} from 'svt-ts-types'
import { SvtDbAgentKafkaSvtTests } from 'svt-ts-types/kafka'

import { EpicRequestContext, sendEpicDbAgentRequest } from '../../src/common'
import { EpicSvtTestSvc } from '../../src/modules/svt-test/models'
import {
    createWafer,
    createWaferType,
    E2E_ADMIN,
    expectError,
    expectPageQueryParams,
    expectStatus,
    ISO_DATE_TIME,
    repeatedQuery,
    SVT_TEST_SETUP_CREATE,
    SVT_TEST_TYPE_CREATE,
    TestSetup,
} from '../utils'


const ASIC_TEST: EpicSvtTestCreateRequest = {
    dutEntityName: EpicSvtDutEntityName.Asic,
    dutId: 1,
    testTypeConfigId: 1,
    testSetupConfigId: 1,
}
const CHIP_TEST: EpicSvtTestCreateRequest = {
    dutEntityName: EpicSvtDutEntityName.Chip,
    dutId: 1,
    testTypeConfigId: 2,
    testSetupConfigId: 1,
}

/** A test for which no run was requested (#484). */
const NOT_QUEUED = { queuedAt: null, queuedByUserId: null, queuedByUserName: null }

/** A fresh test: nothing started or finished, no result, never queued, so the synthetic status is Pending. */
const FRESH = {
    startedAt: null, finishedAt: null, pathToResult: null, testResultStatus: null, resultMessage: null, status: 'Pending', ...NOT_QUEUED,
}

/** A test created over HTTP by the Admin that the suite runs as. */
const BY_ADMIN = { createdByUserId: E2E_ADMIN.id, createdByUserName: E2E_ADMIN.name }

type SvtTestPage = EpicApiPageResponse<EpicSvtTest>

describe('SVT tests (e2e)', () => {

    const setup = new TestSetup()

    beforeAll(() => setup.init())
    afterAll(() => setup.close())

    /** ASICs 1 and 2, chip 1 (of ASIC 1), test type 1 with configs 1 and 2, test setup 1 with config 1. */
    beforeEach(async () => {
        await setup.clearDatabase()
        await createWaferType(setup)
        await createWafer(setup)
        expectStatus(await setup.post('/api/chips', { serialNumber: 'C-1', asicId: 1, generalLocation: 'CERN' }), 201)
        expectStatus(await setup.post('/api/svt-test-types', SVT_TEST_TYPE_CREATE), 201)
        expectStatus(await setup.post('/api/svt-test-type-configs', {
            testTypeId: 1,
            name: 'Impedance Test float',
            configBody: '{}',
            note: null,
        }), 201)
        expectStatus(await setup.post('/api/svt-test-setups', SVT_TEST_SETUP_CREATE), 201)
    })

    async function createTest(create: EpicSvtTestCreateRequest): Promise<EpicSvtTest> {
        return expectStatus(await setup.post<EpicSvtTest>('/api/svt-tests', create), 201)
    }

    async function ids(query = ''): Promise<number[]> {
        const body = expectStatus(await setup.get<SvtTestPage>(`/api/svt-tests${query}`), 200)
        expect(body.totalCount).toBe(body.items.length)
        return body.items.map((item) => item.id)
    }

    /**
     * The BFF has no start/finish endpoints (the agents of the test setups report those): the timestamps, the results and
     * their messages go in with SQL.
     */
    async function setRun(
        id: number,
        run: { startedAt?: string; finishedAt?: string; testResultStatus?: string; resultMessage?: string },
    ): Promise<void> {
        await setup.query(
            `update main."SvtTestList" set "startedAt" = coalesce($2, "startedAt"), "finishedAt" = coalesce($3, "finishedAt"),
             "testResultStatus" = coalesce($4, "testResultStatus"), "pathToResult" = coalesce($5, "pathToResult"),
             "resultMessage" = coalesce($6, "resultMessage") where id = $1`,
            [
                id, run.startedAt ?? null, run.finishedAt ?? null, run.testResultStatus ?? null,
                run.testResultStatus ? `/results/${id}` : null, run.resultMessage ?? null,
            ],
        )
    }

    /**
     * Tests 1–6 on ASIC 1 unless noted: 1 Pending, 2 SUCCESS (Chip 1, config 2), 3 PARTIAL_SUCCESS, 4 FAILURE, 5 ERROR,
     * 6 CANCELLED (ASIC 2).
     */
    async function seedResults(): Promise<void> {
        await createTest(ASIC_TEST)
        await createTest(CHIP_TEST)
        for (const status of ['PARTIAL_SUCCESS', 'FAILURE', 'ERROR']) {
            void status
            await createTest(ASIC_TEST)
        }
        await createTest({ ...ASIC_TEST, dutId: 2 })
        const results = ['SUCCESS', 'PARTIAL_SUCCESS', 'FAILURE', 'ERROR', 'CANCELLED']
        for (const [index, testResultStatus] of results.entries()) {
            await setRun(index + 2, { finishedAt: '2026-03-01T12:00:00Z', testResultStatus })
        }
    }

    describe('POST /api/svt-tests', () => {

        it('creates the test: 201 with its device, createdAt stamped by the database and the status Pending', async () => {
            const response = await setup.post<EpicSvtTest>('/api/svt-tests', ASIC_TEST)

            expect(response)
                .toEqual({
                    status: 201,
                    body: { id: 1, ...ASIC_TEST, createdAt: expect.stringMatching(ISO_DATE_TIME), ...FRESH, ...BY_ADMIN },
                })
            expect(Object.keys(response.body)).toEqual([
                'id', 'dutEntityName', 'dutId', 'testTypeConfigId', 'testSetupConfigId', 'createdAt', 'startedAt', 'finishedAt',
                'pathToResult', 'testResultStatus', 'resultMessage', 'status', 'createdByUserId', 'createdByUserName', 'queuedAt',
                'queuedByUserId', 'queuedByUserName',
            ])
            expect(await setup.query('select "createdByUserId" from main."SvtTestList"')).toEqual([{ createdByUserId: E2E_ADMIN.id }])
            expect(await setup.query('select "testId", "dutEntityName" from main."SvtTestListToEntityName"'))
                .toEqual([{ testId: 1, dutEntityName: 'Asic' }])
            expect(await setup.query('select "testId", "dutId" from main."SvtTestListToEntityId"')).toEqual([{ testId: 1, dutId: 1 }])
        })

        it('accepts a chip as the device', async () => {
            expect(await createTest(CHIP_TEST)).toMatchObject({ id: 1, dutEntityName: 'Chip', dutId: 1, status: 'Pending' })
        })

        it('validates the body: every member required with its type (BFF)', async () => {
            expectError(
                await setup.post('/api/svt-tests', {}), 400,
                'dutEntityName must be a string',
                'dutId must be a number',
                'testTypeConfigId must be a number',
                'testSetupConfigId must be a number',
            )
        })

        it('maps the agent\'s rejections to 400: device name, unknown device or configs; writes nothing', async () => {
            expectError(
                await setup.post('/api/svt-tests', { ...ASIC_TEST, dutEntityName: 'Wafer' }), 400,
                'Wafer is not a value of the dutEntityName enum',
            )
            expectError(await setup.post('/api/svt-tests', { ...ASIC_TEST, dutId: 999 }), 400, 'Asic 999 does not exist')
            expectError(await setup.post('/api/svt-tests', { ...ASIC_TEST, dutEntityName: 'Chip', dutId: 2 }), 400, 'Chip 2 does not exist')
            expectError(await setup.post('/api/svt-tests', { ...ASIC_TEST, dutEntityName: 'ChipBlock' }), 400, 'ChipBlock 1 does not exist')
            expectError(
                await setup.post('/api/svt-tests', { ...ASIC_TEST, testTypeConfigId: 999 }), 400,
                'Test type config 999 does not exist',
            )
            expectError(
                await setup.post('/api/svt-tests', { ...ASIC_TEST, testSetupConfigId: 999 }), 400,
                'Test setup config 999 does not exist',
            )
            expect(await setup.count('SvtTestList')).toBe(0)
        })

    })

    describe('The user of the session as the creator of a test (#397)', () => {

        it('stores the id of the logged-in user on the test, and the list and the test name that user', async () => {
            const anna = await setup.createUser({ login: 'anna', name: 'Anna Rossi', role: SvtUserRole.User })
            const session = await setup.login(anna.login, anna.password)

            const created = expectStatus(await setup.as(session).post<EpicSvtTest>('/api/svt-tests', ASIC_TEST), 201)

            expect(created).toMatchObject({ createdByUserId: anna.id, createdByUserName: 'Anna Rossi' })
            expect(await setup.query('select "createdByUserId" from main."SvtTestList"')).toEqual([{ createdByUserId: anna.id }])
            const listed = expectStatus(await setup.get<SvtTestPage>('/api/svt-tests'), 200)
            expect(listed.items).toEqual([created])
            expect(expectStatus(await setup.get<EpicSvtTest>(`/api/svt-tests/${created.id}`), 200)).toEqual(created)
        })

        it('gives two users two ids, and keeps the name of a user who was switched off later', async () => {
            const anna = await setup.createUser({ login: 'anna', name: 'Anna Rossi', role: SvtUserRole.User })
            const bruno = await setup.createUser({ login: 'bruno', name: 'Bruno Weber', role: SvtUserRole.Developer })
            for (const user of [anna, bruno]) {
                const session = await setup.login(user.login, user.password)
                expectStatus(await setup.as(session).post('/api/svt-tests', ASIC_TEST), 201)
            }
            await setup.query('update main."SvtUser" set "isActive" = false where id = $1', [anna.id])

            const listed = expectStatus(await setup.get<SvtTestPage>('/api/svt-tests'), 200)

            expect(listed.items.map(({ createdByUserId, createdByUserName }) => ({ createdByUserId, createdByUserName }))).toEqual([
                { createdByUserId: bruno.id, createdByUserName: 'Bruno Weber' },
                { createdByUserId: anna.id, createdByUserName: 'Anna Rossi' },
            ])
        })

    })

    describe('GET /api/svt-tests', () => {

        it('answers a page of the tests newest first, each with its synthetic status', async () => {
            const first = await createTest(ASIC_TEST)
            const second = await createTest(CHIP_TEST)

            const body = expectStatus(await setup.get<SvtTestPage>('/api/svt-tests'), 200)

            expect(body).toEqual({ items: [second, first], totalCount: 2 })
            expect(body.items[0]).toEqual({ id: 2, ...CHIP_TEST, createdAt: expect.stringMatching(ISO_DATE_TIME), ...FRESH, ...BY_ADMIN })
        })

        it('resolves the status from the stored result: SUCCESS and PARTIAL_SUCCESS Completed, FAILURE and ERROR Failed', async () => {
            await seedResults()

            const body = expectStatus(await setup.get<SvtTestPage>('/api/svt-tests'), 200)

            expect(body.items.map(({ id, testResultStatus, status }) => ({ id, testResultStatus, status }))).toEqual([
                { id: 6, testResultStatus: 'CANCELLED', status: 'Cancelled' },
                { id: 5, testResultStatus: 'ERROR', status: 'Failed' },
                { id: 4, testResultStatus: 'FAILURE', status: 'Failed' },
                { id: 3, testResultStatus: 'PARTIAL_SUCCESS', status: 'Completed' },
                { id: 2, testResultStatus: 'SUCCESS', status: 'Completed' },
                { id: 1, testResultStatus: null, status: 'Pending' },
            ])
            expect(body.items[0]).toMatchObject({ finishedAt: '2026-03-01T12:00:00.000Z', pathToResult: '/results/6' })
        })

        it('filters by ids: one, several (repeated, comma-separated, bracketed), more than 20; rejects non-integers', async () => {
            await seedResults()

            expect(await ids('?ids=2')).toEqual([2])
            expect(await ids('?ids=1&ids=3')).toEqual([3, 1])
            expect(await ids('?ids=1,3')).toEqual([3, 1])
            expect(await ids('?ids[]=1&ids[]=3')).toEqual([3, 1])
            expect(await ids(`?${repeatedQuery('ids', Array.from({ length: 25 }, (_, index) => index + 1))}`)).toEqual([6, 5, 4, 3, 2, 1])
            expectError(await setup.get('/api/svt-tests?ids=one'), 400, 'each value in ids must be an integer number')
        })

        it('filters by dutEntityNames and dutId, alone and combined', async () => {
            await seedResults()

            expect(await ids('?dutEntityNames=Chip')).toEqual([2])
            expect(await ids('?dutEntityNames=Asic')).toEqual([6, 5, 4, 3, 1])
            expect(await ids('?dutEntityNames=Chip&dutEntityNames=ChipBlock')).toEqual([2])
            expect(await ids('?dutId=2')).toEqual([6])
            expect(await ids('?dutId=1')).toEqual([5, 4, 3, 2, 1])
            expect(await ids('?dutEntityNames=Asic&dutId=1')).toEqual([5, 4, 3, 1])
            expect(await ids('?dutEntityNames=ChipBlock&dutId=1')).toEqual([])
            expectError(await setup.get('/api/svt-tests?dutId=one'), 400, 'dutId must be a number')
        })

        it('filters by statuses in the synthetic vocabulary, resolved to the states of the DB agent', async () => {
            await seedResults()

            expect(await ids('?statuses=Pending')).toEqual([1])
            expect(await ids('?statuses=Completed')).toEqual([3, 2])
            expect(await ids('?statuses=Failed')).toEqual([5, 4])
            expect(await ids('?statuses=Cancelled')).toEqual([6])
            expect(await ids('?statuses=Pending&statuses=Completed')).toEqual([3, 2, 1])
            expect(await ids('?statuses=Failed,Cancelled')).toEqual([6, 5, 4])
            // no test of `seedResults` has a start, so none is Running: the block of #478 below has a running test
            expect(await ids('?statuses=Running')).toEqual([])
            expect(await ids('?statuses=Running&statuses=Pending')).toEqual([1])
        })

        it('rejects a status outside EpicSvtTestStatus instead of answering an empty list', async () => {
            await seedResults()

            expectError(await setup.get('/api/svt-tests?statuses=Done'), 400, 'each value in statuses must be one of the following values')
            expectError(await setup.get('/api/svt-tests?statuses=SUCCESS'), 400, 'statuses')
        })

        it('filters by testTypeConfigIds and testSetupConfigIds', async () => {
            await seedResults()

            expect(await ids('?testTypeConfigIds=2')).toEqual([2])
            expect(await ids('?testTypeConfigIds=1&testTypeConfigIds=2')).toEqual([6, 5, 4, 3, 2, 1])
            expect(await ids('?testSetupConfigIds=1')).toEqual([6, 5, 4, 3, 2, 1])
            expect(await ids('?testSetupConfigIds=999')).toEqual([])
            expectError(
                await setup.get('/api/svt-tests?testTypeConfigIds=one'), 400,
                'each value in testTypeConfigIds must be an integer number',
            )
        })

        it('filters by the createdAt, startedAt and finishedAt ranges: From inclusive, To exclusive, unset never matches', async () => {
            await createTest(ASIC_TEST)
            await createTest(CHIP_TEST)
            await setRun(1, { startedAt: '2026-03-01T10:00:00Z' })
            await setRun(2, { startedAt: '2026-03-02T10:00:00Z', finishedAt: '2026-03-02T11:00:00Z', testResultStatus: 'SUCCESS' })

            expect(await ids('?startedAtFrom=2026-03-02T10:00:00Z')).toEqual([2])
            expect(await ids('?startedAtTo=2026-03-02T10:00:00Z')).toEqual([1])
            expect(await ids('?startedAtFrom=2026-03-01T10:00:00Z&startedAtTo=2026-03-02T10:00:00Z')).toEqual([1])
            expect(await ids('?finishedAtFrom=2026-03-01T00:00:00Z')).toEqual([2])
            expect(await ids('?finishedAtTo=2026-03-02T11:00:00Z')).toEqual([])
            expect(await ids('?createdAtFrom=2000-01-01T00:00:00Z')).toEqual([2, 1])
            expect(await ids('?createdAtTo=2000-01-01T00:00:00Z')).toEqual([])
            expect(await ids('?createdAtFrom=2000-01-01&createdAtTo=2999-01-01')).toEqual([2, 1])
        })

        it('rejects a range bound that is no ISO 8601 date', async () => {
            for (const key of ['createdAtFrom', 'createdAtTo', 'startedAtFrom', 'startedAtTo', 'finishedAtFrom', 'finishedAtTo']) {
                expectError(await setup.get(`/api/svt-tests?${key}=yesterday`), 400, `${key} must be a valid ISO 8601 date string`)
            }
        })

        it('pages: limit and offset, validation of both; 40 tests without a limit', async () => {
            await createTest(ASIC_TEST)
            await createTest(CHIP_TEST)
            const [second, first] = expectStatus(await setup.get<SvtTestPage>('/api/svt-tests'), 200).items
            await expectPageQueryParams(setup, '/api/svt-tests', [second, first])
            expect((await setup.get('/api/svt-tests?statuses=Pending&limit=1&offset=1')).body).toEqual({ items: [first], totalCount: 2 })

            for (let index = 0; index < 39; index++) {
                await createTest(ASIC_TEST)
            }
            const body = expectStatus(await setup.get<SvtTestPage>('/api/svt-tests'), 200)
            expect(body.totalCount).toBe(41)
            expect(body.items).toHaveLength(40)
            expect(body.items[0].id).toBe(41)
        })

    })

    describe('The status Running and the result message (#478)', () => {

        /** The tests of `seedResults`, and 7 on ASIC 1 that an agent started: a start, no result. */
        async function seedRunning(): Promise<void> {
            await seedResults()
            await createTest(ASIC_TEST)
            await setRun(7, { startedAt: '2026-03-02T09:00:00Z' })
        }

        it('resolves a test with a start and no result to Running, in the list and alone', async () => {
            await seedRunning()

            const body = expectStatus(await setup.get<SvtTestPage>('/api/svt-tests'), 200)

            expect(body.items.map(({ id, startedAt, testResultStatus, status }) => ({ id, startedAt, testResultStatus, status }))[0])
                .toEqual({ id: 7, startedAt: '2026-03-02T09:00:00.000Z', testResultStatus: null, status: 'Running' })
            expect(body.items.find((item) => item.id === 1)).toMatchObject({ startedAt: null, status: 'Pending' })
            expect(expectStatus(await setup.get<EpicSvtTest>('/api/svt-tests/7'), 200)).toMatchObject({ status: 'Running' })
        })

        it('finds it with the filter Running, and only it; Pending does not find it', async () => {
            await seedRunning()

            expect(await ids('?statuses=Running')).toEqual([7])
            expect(await ids('?statuses=Pending')).toEqual([1])
            expect(await ids('?statuses=Running&statuses=Pending')).toEqual([7, 1])
            expect(await ids('?statuses=Completed,Running')).toEqual([7, 3, 2])
            expect(await ids('?statuses=Pending,Running,Completed,Failed,Cancelled')).toEqual([7, 6, 5, 4, 3, 2, 1])
            expect(await ids('?statuses=Running&dutEntityNames=Chip')).toEqual([])
        })

        it('keeps the result of a test that has one, with or without a start', async () => {
            await seedRunning()
            await setRun(7, { finishedAt: '2026-03-02T09:05:00Z', testResultStatus: 'CANCELLED' })

            expect(await ids('?statuses=Running')).toEqual([])
            expect(await ids('?statuses=Cancelled')).toEqual([7, 6])
            expect(expectStatus(await setup.get<EpicSvtTest>('/api/svt-tests/7'), 200)).toMatchObject({ status: 'Cancelled' })
        })

        it('passes the result message of a finished test on, in the list and alone; null for a test without one', async () => {
            await seedRunning()
            const message = 'VoltageSweep FAILURE: Current 0.091200 A at 55 V is above the limit 0.06 A'
            await setRun(4, { resultMessage: message })

            const body = expectStatus(await setup.get<SvtTestPage>('/api/svt-tests?statuses=Failed'), 200)

            expect(body.items.map(({ id, resultMessage }) => ({ id, resultMessage }))).toEqual([
                { id: 5, resultMessage: null },
                { id: 4, resultMessage: message },
            ])
            expect(expectStatus(await setup.get<EpicSvtTest>('/api/svt-tests/4'), 200)).toMatchObject({
                testResultStatus: 'FAILURE', resultMessage: message, status: 'Failed',
            })
            expect(expectStatus(await setup.get<EpicSvtTest>('/api/svt-tests/7'), 200)).toMatchObject({ resultMessage: null })
        })

    })

    /**
     * Requests the run of tests as the Supervisor does (`QueueSvtTests`, with the header `svt_userId`): through the BFF's
     * own client of the DB agent, in a request context with that user. The BFF has no route that queues (the Supervisor
     * does, #486); every test must be queued.
     */
    async function queue(ids: number[], userId: number = E2E_ADMIN.id): Promise<void> {
        const client = setup.provider<ClientKafka>(EpicSvtTestSvc.SERVICE_NAME)
        const reply = await EpicRequestContext.run(() => {
            EpicRequestContext.setUserId(userId)
            return firstValueFrom(sendEpicDbAgentRequest<SvtDbAgentKafkaSvtTests.QueueSvtTestsReplyMessage>(
                client, new SvtDbAgentKafkaSvtTests.QueueSvtTestsMessage({ ids }),
            ))
        })
        expect(reply.data?.items.map(({ id, outcome }) => ({ id, outcome })), JSON.stringify(reply))
            .toEqual(ids.map((id) => ({ id, outcome: 'queued' })))
    }

    describe('The status Queued (#489)', () => {

        /** The tests of `seedResults`, and 7 on ASIC 1 for which Anna Rossi requested a run: it waits. */
        async function seedQueued(): Promise<{ id: number; name: string }> {
            const anna = await setup.createUser({ login: 'anna', name: 'Anna Rossi', role: SvtUserRole.User })
            await seedResults()
            await createTest(ASIC_TEST)
            await queue([7], anna.id)
            return anna
        }

        it('resolves a test that waits in the queue to Queued, in the list and alone, with queuedAt and its user', async () => {
            const anna = await seedQueued()

            const test = expectStatus(await setup.get<EpicSvtTest>('/api/svt-tests/7'), 200)

            expect(test).toMatchObject({
                status: 'Queued', startedAt: null, testResultStatus: null, queuedByUserId: anna.id, queuedByUserName: 'Anna Rossi',
                ...BY_ADMIN,
            })
            expect(test.queuedAt).toMatch(ISO_DATE_TIME)
            expect(Object.keys(test).slice(-4)).toEqual(['createdByUserName', 'queuedAt', 'queuedByUserId', 'queuedByUserName'])
            expect(expectStatus(await setup.get<SvtTestPage>('/api/svt-tests?ids=7'), 200).items).toEqual([test])
            expect(expectStatus(await setup.get<SvtTestPage>('/api/svt-tests'), 200).items[0]).toEqual(test)
        })

        it('is found by the filter Queued, and only it; Pending does not find it; both find both', async () => {
            await seedQueued()

            expect(await ids('?statuses=Queued')).toEqual([7])
            expect(await ids('?statuses=Pending')).toEqual([1])
            expect(await ids('?statuses=Pending&statuses=Queued')).toEqual([7, 1])
            expect(await ids('?statuses=Queued,Running')).toEqual([7])
            expect(await ids('?statuses=Running')).toEqual([])
            expect(await ids('?statuses=Completed,Failed,Cancelled')).toEqual([6, 5, 4, 3, 2])
            expect(await ids('?statuses=Pending,Queued,Running,Completed,Failed,Cancelled')).toEqual([7, 6, 5, 4, 3, 2, 1])
        })

        it('becomes Running with a start, and keeps queuedAt; a result wins over both', async () => {
            await seedQueued()
            await setRun(7, { startedAt: '2026-03-02T09:00:00Z' })

            expect(expectStatus(await setup.get<EpicSvtTest>('/api/svt-tests/7'), 200))
                .toMatchObject({ status: 'Running', queuedAt: expect.stringMatching(ISO_DATE_TIME), queuedByUserName: 'Anna Rossi' })
            expect(await ids('?statuses=Queued')).toEqual([])
            expect(await ids('?statuses=Running')).toEqual([7])

            await setRun(7, { finishedAt: '2026-03-02T09:05:00Z', testResultStatus: 'SUCCESS' })
            expect(await ids('?statuses=Completed')).toEqual([7, 3, 2])
        })

    })

    describe('GET /api/svt-tests/queue (#489)', () => {

        /** A second test setup (2) with its default configuration (2). */
        const SECOND_SETUP = {
            ...SVT_TEST_SETUP_CREATE,
            name: 'ts_second',
            defaultConfig: { ...SVT_TEST_SETUP_CREATE.defaultConfig, name: 'ts_second_config_v0' },
        }

        /**
         * Tests 1 to 6 on ASIC 1: 1, 3, 5 on setup 1 (configuration 1), 2, 4, 6 on setup 2 (configuration 2). Anna Rossi
         * queues 5 and 6 first; the Admin queues 4, 1 and 2 later (one request: one `queuedAt`, the order inside is the id);
         * 3 is never queued.
         */
        async function seedQueue(): Promise<void> {
            const anna = await setup.createUser({ login: 'anna', name: 'Anna Rossi', role: SvtUserRole.User })
            expectStatus(await setup.post('/api/svt-test-setups', SECOND_SETUP), 201)
            for (let index = 0; index < 6; index++) {
                await createTest({ ...ASIC_TEST, testSetupConfigId: (index % 2) + 1 })
            }
            await queue([5, 6], anna.id)
            await queue([4, 1, 2])
        }

        async function queueOf(query = ''): Promise<{ order: [number, number][]; page: EpicSvtTestQueuePage }> {
            const page = expectStatus(await setup.get<EpicSvtTestQueuePage>(`/api/svt-tests/queue${query}`), 200)
            return { order: page.items.map(({ testSetupId, test }) => [testSetupId, test.id]), page }
        }

        it('answers an empty queue: no item, totalCount 0', async () => {
            await createTest(ASIC_TEST)

            expect(await setup.get('/api/svt-tests/queue')).toEqual({ status: 200, body: { items: [], totalCount: 0 } })
        })

        it('gives the waiting tests of every setup by queuedAt, then the id, each with its setup', async () => {
            await seedQueue()

            const { order, page } = await queueOf()

            expect(order).toEqual([[1, 5], [2, 6], [1, 1], [2, 2], [2, 4]])
            expect(page.totalCount).toBe(5)
        })

        it('builds each test as a test of the list: its status Queued, its user, the same keys', async () => {
            await seedQueue()

            const { page } = await queueOf()
            const [first] = page.items

            const alone = expectStatus(await setup.get<EpicSvtTest>('/api/svt-tests/5'), 200)

            expect(Object.keys(first)).toEqual(['testSetupId', 'test'])
            expect(first.test).toEqual(alone)
            // the key order of a test of the list: the creator and the queue after the synthetic status
            expect(Object.keys(first.test)).toEqual(Object.keys(alone))
            expect(Object.keys(first.test)).toEqual([
                'id', 'dutEntityName', 'dutId', 'testTypeConfigId', 'testSetupConfigId', 'createdAt', 'startedAt', 'finishedAt',
                'pathToResult', 'testResultStatus', 'resultMessage', 'status', 'createdByUserId', 'createdByUserName', 'queuedAt',
                'queuedByUserId', 'queuedByUserName',
            ])
            expect(first.test).toMatchObject({ status: 'Queued', queuedByUserName: 'Anna Rossi', startedAt: null })
            expect(page.items.map((item) => item.test.status)).toEqual(Array(5).fill('Queued'))
            expect(page.items[2].test).toMatchObject({ id: 1, ...BY_ADMIN, queuedByUserId: E2E_ADMIN.id, queuedByUserName: E2E_ADMIN.name })
        })

        it('filters by testSetupIds: one, several (repeated, comma-separated), a setup without a waiting test', async () => {
            await seedQueue()

            expect((await queueOf('?testSetupIds=1')).order).toEqual([[1, 5], [1, 1]])
            expect((await queueOf('?testSetupIds=2')).order).toEqual([[2, 6], [2, 2], [2, 4]])
            expect((await queueOf('?testSetupIds=2')).page.totalCount).toBe(3)
            expect((await queueOf('?testSetupIds=1&testSetupIds=2')).order).toHaveLength(5)
            expect((await queueOf('?testSetupIds=1,2')).order).toHaveLength(5)
            expect((await queueOf('?testSetupIds=99')).page).toEqual({ items: [], totalCount: 0 })
        })

        it('pages: limit and offset, totalCount the whole queue of the filter; 40 without a limit', async () => {
            await seedQueue()
            const all = (await queueOf()).page.items

            expect((await queueOf('?limit=2')).order).toEqual([[1, 5], [2, 6]])
            expect((await queueOf('?testSetupIds=2&limit=1&offset=1')).page).toEqual({ items: [all[3]], totalCount: 3 })
            await expectPageQueryParams(setup, '/api/svt-tests/queue', all)

            for (let index = 0; index < 41; index++) {
                await createTest(ASIC_TEST)
            }
            await queue(Array.from({ length: 41 }, (_, index) => index + 7))
            const page = (await queueOf()).page
            expect(page.totalCount).toBe(46)
            expect(page.items).toHaveLength(40)
        })

        it('leaves out a test that has a start, and a test that has a result', async () => {
            await seedQueue()
            await setRun(6, { startedAt: '2026-03-02T09:00:00Z' })
            await setRun(1, { finishedAt: '2026-03-02T09:05:00Z', testResultStatus: 'CANCELLED' })

            const { order, page } = await queueOf()

            expect(order).toEqual([[1, 5], [2, 2], [2, 4]])
            expect(page.totalCount).toBe(3)
        })

        it('answers 400 for a wrong value of the query', async () => {
            const notInteger = 'each value in testSetupIds must be an integer number'
            expectError(await setup.get('/api/svt-tests/queue?testSetupIds=one'), 400, notInteger)
            expectError(await setup.get('/api/svt-tests/queue?testSetupIds=1.5'), 400, notInteger)
            expectError(await setup.get('/api/svt-tests/queue?testSetupIds=0'), 400, 'each value in testSetupIds must not be less than 1')
            expectError(
                await setup.get('/api/svt-tests/queue?testSetupIds=2147483648'), 400,
                'each value in testSetupIds must not be greater than 2147483647',
            )
            expectError(await setup.get('/api/svt-tests/queue?limit=1.5'), 400, 'limit')
            expectError(await setup.get('/api/svt-tests/queue?offset=-1'), 400, 'offset')
        })

        it('is its own route: /:id does not take the path queue', async () => {
            await seedQueue()

            const response = await setup.get<EpicSvtTestQueuePage>('/api/svt-tests/queue')

            expect(response.status).toBe(200)
            expect(response.body.totalCount).toBe(5)
            expectError(await setup.get('/api/svt-tests/queues'), 400, 'numeric string is expected')
        })

        it('needs a session, as every route of the module, and no role beyond it', async () => {
            expectStatus(await setup.as(null).get('/api/svt-tests/queue'), 401)
            const session = await setup.loginAs(SvtUserRole.User)
            expect(expectStatus(await setup.as(session).get('/api/svt-tests/queue'), 200)).toEqual({ items: [], totalCount: 0 })
        })

    })

    describe('GET /api/svt-tests/:id', () => {

        it('returns the one test with its status; 404 for an unknown one, 400 for an id that is no number', async () => {
            await seedResults()

            expect(await setup.get('/api/svt-tests/5')).toEqual({
                status: 200,
                body: {
                    id: 5, ...ASIC_TEST, createdAt: expect.stringMatching(ISO_DATE_TIME), startedAt: null,
                    finishedAt: '2026-03-01T12:00:00.000Z', pathToResult: '/results/5', testResultStatus: 'ERROR', resultMessage: null,
                    status: 'Failed', ...BY_ADMIN, ...NOT_QUEUED,
                },
            })
            expectError(await setup.get('/api/svt-tests/999'), 404, 'SvtTest does not exist: 999')
            expectError(await setup.get('/api/svt-tests/one'), 400, 'numeric string is expected')
        })

    })

})
