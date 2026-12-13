import { inject, Injectable } from '@angular/core'
import { EpicSvtTestsApiClient, getDefaultEpicApiPager } from 'epic-ui/api'
import moment from 'moment'
import { delay, Observable, of, throwError } from 'rxjs'
import {
    EpicApiPager,
    EpicApiPageResponse,
    EpicSvtDutEntityName,
    EpicSvtTest,
    EpicSvtTestCreateRequest,
    EpicSvtTestResultStatus,
    EpicSvtTestsListQuery,
    EpicSvtTestStatus,
} from 'svt-ts-types'

import { EpicAuthMock } from '../auth'


/** The end of a message of the agent of a test setup that asks a person to look at the setup. */
const MOCK_UNKNOWN_SETUP_STATE = 'The state of the setup is unknown: a person must look at it'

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
        },
    ]
}

/** How many of the newest generated tests have not been run yet. */
const PENDING_TESTS_COUNT = 3

/** How many generated tests, just older than the pending ones, have a start and no result yet: they run. */
const RUNNING_TESTS_COUNT = 2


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
    // the list is ordered newest first, so only the newest tests are still waiting to be run, and the ones just before
    // them still run
    const firstPendingId = idStartsFrom + totalCount - PENDING_TESTS_COUNT
    const firstRunningId = firstPendingId - RUNNING_TESTS_COUNT

    for (let i = idStartsFrom; i < idStartsFrom + totalCount; i++) {
        // a test with no result yet has neither been started nor finished; a running one has a start only
        const isPending = i >= firstPendingId
        const isRunning = !isPending && i >= firstRunningId
        const isFinished = !isPending && !isRunning
        // everything the DUT itself does not decide is picked with this one, see the constant above
        const spread = i % ATTRIBUTES_SPREAD
        const testResultStatus = isFinished
            ? finalResultStatuses[spread % finalResultStatuses.length]
            : null
        const startedAt = isPending ? null : moment().subtract(i, 'hour').add(1, 'minute').toISOString()
        const createdAt = moment().subtract(i, 'hour')

        result.push({
            id: i,
            dutEntityName: dutEntityNames[i % dutEntityNames.length],
            dutId: (i % DUT_IDS_COUNT) + 1,
            testTypeConfigId: (spread % 2) + 1,
            testSetupConfigId: (spread % 3) + 1,
            createdAt: createdAt.toISOString(),
            startedAt,
            finishedAt: isFinished ? createdAt.clone().add(10, 'minute').toISOString() : null,
            pathToResult: isFinished ? `/results/test-${i}` : null,
            testResultStatus,
            resultMessage: mockResultMessageOf(i, testResultStatus),
            status: resolveTestStatus(testResultStatus, startedAt),
            ...EpicAuthMock.toCreatedBy(EpicAuthMock.getUserOfRow(i)),
        })
    }

    return result
}

/**
 * The tests of the mock mode, in memory: one list for the mock of the tests client (`EpicSvtTestsApiClientMock`) and for
 * the pretend agents of the test setups (`EpicTestProcessingMockAgents`), which record the start and the finish of a test
 * here as the agent does in the DB. The list reads them after a reload, as it reads the DB.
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

    protected change(testId: number, change: Partial<EpicSvtTest>): void {
        this.tests = this.tests.map((item) => {
            if (item.id !== testId) {
                return item
            }
            const changed = { ...item, ...change }
            return { ...changed, status: resolveTestStatus(changed.testResultStatus, changed.startedAt) }
        })
    }

}

@Injectable()
export class EpicSvtTestsApiClientMock extends EpicSvtTestsApiClient {

    protected readonly db = inject(EpicSvtTestsMockDb)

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
 * Pending.
 */
function resolveTestStatus(testResultStatus: EpicSvtTestResultStatus | null, startedAt: string | null): EpicSvtTestStatus {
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
            return startedAt ? EpicSvtTestStatus.Running : EpicSvtTestStatus.Pending
    }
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
