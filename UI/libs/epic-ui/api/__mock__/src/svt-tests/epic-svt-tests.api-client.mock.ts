import { HttpErrorResponse, HttpStatusCode } from '@angular/common/http'
import { inject, Injectable, Injector } from '@angular/core'
import { EpicSvtTestsApiClient, EpicSvtTestSetupConfigsApiClient, getDefaultEpicApiPager } from 'epic-ui/api'
import moment from 'moment'
import { delay, map, Observable, of, throwError } from 'rxjs'
import {
    EpicApiPager,
    EpicApiPageResponse,
    EpicSvtDutEntityName,
    EpicSvtTest,
    EpicSvtTestCreateRequest,
    EpicSvtTestQueueItem,
    EpicSvtTestQueuePage,
    EpicSvtTestResultStatus,
    EpicSvtTestsListQuery,
    EpicSvtTestStatus,
} from 'svt-ts-types'

import { EpicAuthMock } from '../auth'


/** The end of a message of the agent of a test setup that asks a person to look at the setup. */
const MOCK_UNKNOWN_SETUP_STATE = 'The state of the setup is unknown: a person must look at it'

/** The largest id of a row (the ids of the database are `integer`): the BFF refuses a larger setup id of the queue. */
const MOCK_MAX_ID = 2147483647

/** A test for which no run was requested. */
const MOCK_NOT_QUEUED: Pick<EpicSvtTest, 'queuedAt' | 'queuedByUserId' | 'queuedByUserName'> = {
    queuedAt: null,
    queuedByUserId: null,
    queuedByUserName: null,
}

export function getMockEpicSvtTests(): EpicSvtTest[] {
    return [
        {
            id: 1,
            dutEntityName: EpicSvtDutEntityName.Chip,
            dutId: 1,
            testTypeConfigId: 1,
            testSetupConfigId: 1,
            createdAt: moment().subtract(3, 'day').toISOString(),
            startedAt: moment().subtract(3, 'day').add(1, 'minute').toISOString(),
            finishedAt: moment().subtract(3, 'day').add(5, 'minute').toISOString(),
            pathToResult: '/results/test-1',
            testResultStatus: EpicSvtTestResultStatus.Success,
            resultMessage: 'VoltageSweep SUCCESS: 19 of 19 points',
            status: EpicSvtTestStatus.Completed,
            ...EpicAuthMock.toCreatedBy(EpicAuthMock.getUsers()[0]),
            ...MOCK_NOT_QUEUED,
        },
        {
            id: 2,
            dutEntityName: EpicSvtDutEntityName.Chip,
            dutId: 2,
            testTypeConfigId: 2,
            testSetupConfigId: 1,
            createdAt: moment().subtract(2, 'day').toISOString(),
            startedAt: moment().subtract(2, 'day').add(1, 'minute').toISOString(),
            finishedAt: moment().subtract(2, 'day').add(10, 'minute').toISOString(),
            pathToResult: '/results/test-2',
            testResultStatus: EpicSvtTestResultStatus.Failure,
            resultMessage: 'VoltageSweep FAILURE: Current 0.091200 A at 55 V is above the limit 0.06 A. The sweep stopped at '
                + 'step 10 of 19; the points before it are in sweep.csv, and instruments.log has the readings of the supply',
            status: EpicSvtTestStatus.Failed,
            ...EpicAuthMock.toCreatedBy(EpicAuthMock.getUsers()[2]),
            ...MOCK_NOT_QUEUED,
        },
        {
            id: 3,
            dutEntityName: EpicSvtDutEntityName.Asic,
            dutId: 1,
            testTypeConfigId: 1,
            testSetupConfigId: 2,
            createdAt: moment().subtract(1, 'day').toISOString(),
            startedAt: moment().subtract(1, 'day').add(1, 'minute').toISOString(),
            finishedAt: moment().subtract(1, 'day').add(20, 'minute').toISOString(),
            pathToResult: '/results/test-3',
            testResultStatus: EpicSvtTestResultStatus.Error,
            resultMessage: 'The tool of family Dummy ended during test 3 without a reply (exit code 3). '
                + MOCK_UNKNOWN_SETUP_STATE,
            status: EpicSvtTestStatus.Failed,
            ...EpicAuthMock.toCreatedBy(EpicAuthMock.getUsers()[0]),
            ...MOCK_NOT_QUEUED,
        },
        {
            id: 4,
            dutEntityName: EpicSvtDutEntityName.ChipBlock,
            dutId: 3,
            testTypeConfigId: 2,
            testSetupConfigId: 2,
            createdAt: moment().subtract(1, 'hour').toISOString(),
            startedAt: moment().subtract(10, 'minute').toISOString(),
            finishedAt: null,
            pathToResult: null,
            testResultStatus: null,
            resultMessage: null,
            status: EpicSvtTestStatus.Running,
            ...EpicAuthMock.toCreatedBy(EpicAuthMock.getUsers()[3]),
            ...MOCK_NOT_QUEUED,
        },
        {
            id: 5,
            dutEntityName: EpicSvtDutEntityName.ChipBlock,
            dutId: 3,
            testTypeConfigId: 2,
            testSetupConfigId: 2,
            createdAt: moment().subtract(1, 'hour').toISOString(),
            startedAt: null,
            finishedAt: null,
            pathToResult: null,
            testResultStatus: null,
            resultMessage: null,
            status: EpicSvtTestStatus.Pending,
            ...EpicAuthMock.toCreatedBy(EpicAuthMock.getUsers()[1]),
            ...MOCK_NOT_QUEUED,
        },
    ]
}

/** How many of the newest generated tests have not been run yet. */
const PENDING_TESTS_COUNT = 3

/** How many generated tests, just older than the pending ones, have a start and no result yet: they run. */
const RUNNING_TESTS_COUNT = 2

/**
 * How many generated tests, just older than the running ones, wait in the queue of their setup (the state `QUEUED`): a
 * run of them was requested, and they have no start. Two on the setup 1 and two on the setup 2 (their setup
 * configurations 1 and 2); the pretend Supervisor of the mock mode starts them when it starts (#490).
 */
const QUEUED_TESTS_COUNT = 4

/**
 * How many generated tests, just older than the queued ones, were created and never run: with the newest pending ones and
 * the test 5, the mock mode has five pending tests on the setups 1 and 2, whose pretend agents run them (#490): 2005 and
 * 1995 on the setup 1, 2003, 1996 and 5 on the setup 2 (and 2004 on the setup 3, which has no agent).
 */
const OLDER_PENDING_TESTS_COUNT = 2


/**
 * Over how many DUTs per entity the generated tests are spread. Few enough that every one of them ends up with
 * a history worth looking at, which is what the tests list of a single DUT is about.
 */
const DUT_IDS_COUNT = 20

/**
 * Spreads the attributes that have nothing to do with the DUT over the generated tests. It shares no divisor
 * with either count above, so the tests of one single DUT keep differing instead of collapsing into one kind.
 */
const ATTRIBUTES_SPREAD = 7

/**
 * Bulk data standing behind the curated entries — the paginated list and its filters only make sense over a
 * data set that is bigger than a single page.
 */
export function generateMockEpicSvtTests(totalCount: number, idStartsFrom = 1): EpicSvtTest[] {
    const dutEntityNames = Object.values(EpicSvtDutEntityName)
    // a test that has already run always ends up with one of the final result statuses
    const finalResultStatuses = [
        EpicSvtTestResultStatus.Success,
        EpicSvtTestResultStatus.Failure,
        EpicSvtTestResultStatus.PartialSuccess,
        EpicSvtTestResultStatus.Error,
        EpicSvtTestResultStatus.Cancelled,
    ]
    const result: EpicSvtTest[] = []
    // the list is ordered newest first, so only the newest tests are still waiting to be run, the ones just before them
    // still run, the ones before those wait in the queue of their setup, and two before those were never run
    const firstPendingId = idStartsFrom + totalCount - PENDING_TESTS_COUNT
    const firstRunningId = firstPendingId - RUNNING_TESTS_COUNT
    const firstQueuedId = firstRunningId - QUEUED_TESTS_COUNT
    const firstOlderPendingId = firstQueuedId - OLDER_PENDING_TESTS_COUNT

    for (let i = idStartsFrom; i < idStartsFrom + totalCount; i++) {
        // a test with no result yet has neither been started nor finished; a running one has a start only; a queued one
        // has the request of its run only
        const isRunning = i >= firstRunningId && i < firstPendingId
        const isQueued = i >= firstQueuedId && i < firstRunningId
        const isPending = i >= firstPendingId || (i >= firstOlderPendingId && i < firstQueuedId)
        const isFinished = !isPending && !isRunning && !isQueued
        // everything the DUT itself does not decide is picked with this one, see the constant above
        const spread = i % ATTRIBUTES_SPREAD
        const testResultStatus = isFinished
            ? finalResultStatuses[spread % finalResultStatuses.length]
            : null
        const startedAt = isPending || isQueued ? null : moment().subtract(i, 'hour').add(1, 'minute').toISOString()
        const createdAt = moment().subtract(i, 'hour')
        const queue = isQueued ? mockQueueOf(i - firstQueuedId) : null
        const queuedAt = queue?.queuedAt ?? null

        result.push({
            id: i,
            dutEntityName: dutEntityNames[i % dutEntityNames.length],
            dutId: (i % DUT_IDS_COUNT) + 1,
            testTypeConfigId: (spread % 2) + 1,
            testSetupConfigId: queue?.testSetupConfigId ?? (spread % 3) + 1,
            createdAt: createdAt.toISOString(),
            startedAt,
            finishedAt: isFinished ? createdAt.clone().add(10, 'minute').toISOString() : null,
            pathToResult: isFinished ? `/results/test-${i}` : null,
            testResultStatus,
            resultMessage: mockResultMessageOf(i, testResultStatus),
            status: resolveMockEpicSvtTestStatus(testResultStatus, startedAt, queuedAt),
            ...EpicAuthMock.toCreatedBy(EpicAuthMock.getUserOfRow(i)),
            ...(queue ? { queuedAt, queuedByUserId: queue.queuedBy.id, queuedByUserName: queue.queuedBy.name } : MOCK_NOT_QUEUED),
        })
    }

    return result
}

/**
 * The request of the run of the `index`-th queued test (0 to 3), as the mock DB agent makes it: the setups 1, 2, 1, 2
 * (their setup configurations 1 and 2); two requests, the newer two tests queued first (30 minutes ago) by `Mock User`,
 * the older two 10 minutes later by `Mock Expert`. So the queue of a setup is not the order of the ids: setup 1 runs the
 * third test before the first.
 */
function mockQueueOf(index: number): { testSetupConfigId: number; queuedAt: string; queuedBy: { id: number; name: string } } {
    const isFirstRequest = index >= QUEUED_TESTS_COUNT / 2
    const [, , expert, user] = EpicAuthMock.getUsers()
    return {
        testSetupConfigId: (index % 2) + 1,
        queuedAt: moment().subtract(isFirstRequest ? 30 : 20, 'minute').toISOString(),
        queuedBy: isFirstRequest ? user : expert,
    }
}

/**
 * The tests of the mock mode, in memory: one list for the mock of the tests client (`EpicSvtTestsApiClientMock`), for
 * the pretend agents of the test setups (`EpicTestProcessingMockAgents`), which record the start and the finish of a test
 * here as the agent does in the DB, and for the pretend Supervisor (`EpicSupervisorMockSupervisor`, #490), which queues a
 * test and ends a waiting one here as the DB agent does for `QueueSvtTests` and `FinishQueuedSvtTests`. The list reads
 * them after a reload, as it reads the DB. A queued test that a pretend agent starts leaves the queue (Running, with its
 * `queuedAt`), as in the DB.
 */
@Injectable({ providedIn: 'root' })
export class EpicSvtTestsMockDb {

    tests: EpicSvtTest[] = [
        ...getMockEpicSvtTests(),
        ...generateMockEpicSvtTests(2 * 1000, 6),
    ]

    find(testId: number): EpicSvtTest | null {
        return this.tests.find((item) => item.id === testId) ?? null
    }

    /** `UpdateSvtTestStart`: the start time; the status follows the rule of the BFF (Running). */
    recordStart(testId: number, startedAt: string): void {
        this.change(testId, { startedAt })
    }

    /** `UpdateSvtTestFinish`: the finish, the result and its message; the status follows the rule of the BFF. */
    recordFinish(testId: number, finish: Pick<EpicSvtTest, 'finishedAt' | 'pathToResult' | 'testResultStatus' | 'resultMessage'>): void {
        this.change(testId, finish)
    }

    /**
     * `QueueSvtTests` of one test (D13 of #471): only a Pending test is queued (`queuedAt`, the user); the result says
     * whether it was. The status follows the rule of the BFF (Queued).
     */
    recordQueued(testId: number, queuedAt: string, user: { id: number; name: string }): boolean {
        if (this.find(testId)?.status !== EpicSvtTestStatus.Pending) {
            return false
        }
        this.change(testId, { queuedAt, queuedByUserId: user.id, queuedByUserName: user.name })
        return true
    }

    /**
     * `FinishQueuedSvtTests` of one test: only a Queued test (no start, no result) ends, with the result and its message,
     * `finishedAt` now, and no start and no folder; it keeps `queuedAt`. The result says whether it ended.
     */
    recordFinishInQueue(testId: number, testResultStatus: EpicSvtTestResultStatus, resultMessage: string, finishedAt: string): boolean {
        if (this.find(testId)?.status !== EpicSvtTestStatus.Queued) {
            return false
        }
        this.change(testId, { testResultStatus, resultMessage, finishedAt, startedAt: null, pathToResult: null })
        return true
    }

    protected change(testId: number, change: Partial<EpicSvtTest>): void {
        this.tests = this.tests.map((item) => {
            if (item.id !== testId) {
                return item
            }
            const changed = { ...item, ...change }
            return { ...changed, status: resolveMockEpicSvtTestStatus(changed.testResultStatus, changed.startedAt, changed.queuedAt) }
        })
    }

}

@Injectable()
export class EpicSvtTestsApiClientMock extends EpicSvtTestsApiClient {

    protected readonly db = inject(EpicSvtTestsMockDb)
    protected readonly injector = inject(Injector)

    protected get data(): EpicSvtTest[] {
        return this.db.tests
    }

    protected set data(tests: EpicSvtTest[]) {
        this.db.tests = tests
    }

    override fetchList(
        queryFilter?: Partial<EpicSvtTestsListQuery>,
        pager?: Partial<EpicApiPager>): Observable<EpicApiPageResponse<EpicSvtTest>> {

        const filteredData = queryFilter
            ? this.data.filter(item => fulfilsFilter(item, queryFilter))
            : [...this.data]

        // newest first — ordering belongs to the query, so it is applied here rather than baked into the data
        filteredData.sort((left, right) => right.id - left.id)

        const pagerDto = { ...getDefaultEpicApiPager(), ...(pager || {}) }
        const pageData = filteredData.slice(pagerDto.offset, pagerDto.offset + pagerDto.limit)

        return of({
            items: pageData,
            totalCount: filteredData.length,
        })
            .pipe(
                delay(500),
            )
    }

    override fetchOne(entityId: number): Observable<EpicSvtTest> {
        const entity = this.data.find(item => item.id === entityId)
        if (!entity) {
            return throwError(() => new Error(`Entity with id ${entityId} not found`))
        }
        return of(entity).pipe(delay(300))
    }

    /**
     * `GET /api/svt-tests/queue?testSetupIds=<id>`, as the BFF and the DB agent answer it: the queued tests of the setup
     * (the setup of the setup configuration of a test, through the mock client of the configurations, so that a
     * configuration made on the pages counts), by `queuedAt`, then the id; the page of `pager`, and `totalCount`. A setup
     * id that the BFF refuses (no integer from 1 to 2147483647) is its 400, with the texts of its validation.
     */
    override fetchQueue(testSetupId: number, pager?: Partial<EpicApiPager>): Observable<EpicSvtTestQueuePage> {
        const refusals = testSetupIdRefusalsOf(testSetupId)
        if (refusals.length) {
            return throwError(() => new HttpErrorResponse({
                status: HttpStatusCode.BadRequest,
                statusText: 'Bad Request',
                error: { statusCode: HttpStatusCode.BadRequest, message: refusals, error: 'Bad Request' },
            }))
        }
        const pagerDto = { ...getDefaultEpicApiPager(), ...(pager || {}) }

        return this.injector.get(EpicSvtTestSetupConfigsApiClient).fetchList()
            .pipe(
                map((setupConfigs) => {
                    const setupIdOfConfig = new Map(setupConfigs.map((item) => [item.id, item.setupId]))
                    const queue = this.data
                        .filter((test) => test.status === EpicSvtTestStatus.Queued)
                        .flatMap<EpicSvtTestQueueItem>((test) => {
                            const itemSetupId = setupIdOfConfig.get(test.testSetupConfigId)
                            return itemSetupId === testSetupId ? [{ testSetupId, test }] : []
                        })
                        .sort((left, right) => (
                            new Date(left.test.queuedAt!).getTime() - new Date(right.test.queuedAt!).getTime()
                            || left.test.id - right.test.id
                        ))
                    return {
                        items: queue.slice(pagerDto.offset, pagerDto.offset + pagerDto.limit),
                        totalCount: queue.length,
                    }
                }),
                delay(300),
            )
    }

    override create(payload: EpicSvtTestCreateRequest): Observable<EpicSvtTest> {
        const id = this.data.length ? this.data[this.data.length - 1].id + 1 : 1
        const entity: EpicSvtTest = {
            id,
            ...payload,
            createdAt: moment().toISOString(),
            startedAt: null,
            finishedAt: null,
            pathToResult: null,
            testResultStatus: null,
            resultMessage: null,
            status: EpicSvtTestStatus.Pending,
            ...EpicAuthMock.toCreatedBy(EpicAuthMock.getCurrentUser()),
            ...MOCK_NOT_QUEUED,
        }

        this.data = [...this.data, entity]

        return of(entity)
            .pipe(
                delay(500),
            )
    }

}

/**
 * A copy of the rule of the BFF (`resolveEpicSvtTestStatus` of `epic/entities`, which Angular code may not import) — a
 * test never reaches the UI without the synthetic status: its result when it has one, else Running with a start, else
 * Queued with a request of its run, else Pending.
 */
export function resolveMockEpicSvtTestStatus(
    testResultStatus: EpicSvtTestResultStatus | null, startedAt: string | null, queuedAt: string | null): EpicSvtTestStatus {

    switch (testResultStatus) {
        case EpicSvtTestResultStatus.Success:
        case EpicSvtTestResultStatus.PartialSuccess:
            return EpicSvtTestStatus.Completed
        case EpicSvtTestResultStatus.Failure:
        case EpicSvtTestResultStatus.Error:
            return EpicSvtTestStatus.Failed
        case EpicSvtTestResultStatus.Cancelled:
            return EpicSvtTestStatus.Cancelled
        default:
            if (startedAt) {
                return EpicSvtTestStatus.Running
            }
            return queuedAt ? EpicSvtTestStatus.Queued : EpicSvtTestStatus.Pending
    }
}

/**
 * The texts of the `ValidationPipe` of the BFF for one value of `testSetupIds` of `GET /api/svt-tests/queue`
 * (`EpicSvtTestQueueGetAllParamsDto`), in its order; none for an id that it takes.
 */
function testSetupIdRefusalsOf(testSetupId: number): string[] {
    return [
        ...(testSetupId <= MOCK_MAX_ID ? [] : [`each value in testSetupIds must not be greater than ${MOCK_MAX_ID}`]),
        ...(testSetupId >= 1 ? [] : ['each value in testSetupIds must not be less than 1']),
        ...(Number.isInteger(testSetupId) ? [] : ['each value in testSetupIds must be an integer number']),
    ]
}

/**
 * The one line of the outcome of a generated test, in the words of the Dummy tool and of the agent of a test setup: none
 * while the test has no result, none for every fourth finished test, and now and then a text that asks a person to look
 * at the setup.
 */
function mockResultMessageOf(id: number, testResultStatus: EpicSvtTestResultStatus | null): string | null {
    if (!testResultStatus || id % 4 === 0) {
        return null
    }

    switch (testResultStatus) {
        case EpicSvtTestResultStatus.Success:
            return 'VoltageSweep SUCCESS: 19 of 19 points'
        case EpicSvtTestResultStatus.PartialSuccess:
            return 'VoltageSweep PARTIAL_SUCCESS: 17 of 19 points'
        case EpicSvtTestResultStatus.Failure:
            return 'VoltageSweep FAILURE: Current 0.091200 A at 55 V is above the limit 0.06 A'
        case EpicSvtTestResultStatus.Error:
            return id % 3 === 0
                ? `The tool of family Dummy ended during test ${id} without a reply (exit code 3). ${MOCK_UNKNOWN_SETUP_STATE}`
                : 'VoltageSweep ERROR: the voltmeter does not answer'
        case EpicSvtTestResultStatus.Cancelled:
            return 'VoltageSweep CANCELLED: 7 of 19 points'
        default:
            return null
    }
}

/**
 * The date range bounds mirror the Kafka contract: `*From` is inclusive, `*To` is exclusive. An entity whose
 * date is null (not started / not finished yet) never fulfils a range bound on that date.
 */
function fulfilsDateRange(value: string | null, from?: string | null, to?: string | null): boolean {
    if (!from && !to) {
        return true
    }

    if (!value) {
        return false
    }

    const timestamp = new Date(value).getTime()

    return (!from || timestamp >= new Date(from).getTime())
        && (!to || timestamp < new Date(to).getTime())
}

function fulfilsFilter(item: EpicSvtTest, queryFilter: Partial<EpicSvtTestsListQuery>): boolean {
    const fulfilIdsFilter = !queryFilter.ids?.length
        || queryFilter.ids.includes(item.id)
    const fulfilDutEntityNamesFilter = !queryFilter.dutEntityNames?.length
        || queryFilter.dutEntityNames.includes(item.dutEntityName)
    const fulfilDutIdFilter = !queryFilter.dutId || queryFilter.dutId === item.dutId
    // the API filters by the synthetic status, so the mock does the same — it stands in for the resolved list
    const fulfilStatusesFilter = !queryFilter.statuses?.length
        || queryFilter.statuses.includes(item.status)
    const fulfilTestTypeConfigIdsFilter = !queryFilter.testTypeConfigIds?.length
        || queryFilter.testTypeConfigIds.includes(item.testTypeConfigId)
    const fulfilTestSetupConfigIdsFilter = !queryFilter.testSetupConfigIds?.length
        || queryFilter.testSetupConfigIds.includes(item.testSetupConfigId)

    return fulfilIdsFilter
        && fulfilDutEntityNamesFilter
        && fulfilDutIdFilter
        && fulfilStatusesFilter
        && fulfilTestTypeConfigIdsFilter
        && fulfilTestSetupConfigIdsFilter
        && fulfilsDateRange(item.createdAt, queryFilter.createdAtFrom, queryFilter.createdAtTo)
        && fulfilsDateRange(item.startedAt, queryFilter.startedAtFrom, queryFilter.startedAtTo)
        && fulfilsDateRange(item.finishedAt, queryFilter.finishedAtFrom, queryFilter.finishedAtTo)
}
