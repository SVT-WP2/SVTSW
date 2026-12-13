import { Injectable } from '@nestjs/common'
import { resolveEpicSvtTestState } from 'epic/entities'
import { delay, map, Observable, of } from 'rxjs'
import { EpicApiPager, EpicApiPageResponse, EpicSvtDutEntityName, EpicSvtTestCreateRequest, EpicSvtTestResultStatus } from 'svt-ts-types'
import { EpicSvtTestEntity, SvtDbAgentKafkaSvtTests } from 'svt-ts-types/kafka'

import { EpicDbAgentUsersService, mockEpicDbAgentUserIdOf } from './epic-db-agent-users.service'


/** How many of the newest generated tests have not been run yet. */
const PENDING_TESTS_COUNT = 3

/** How many generated tests, just older than the pending ones, have a start and no result yet: they run. */
const RUNNING_TESTS_COUNT = 2

@Injectable()
export class EpicDbAgentSvtTestsService {

    protected data: EpicSvtTestEntity[] = generateSvtTests(2 * 1000)

    constructor(private readonly epicDbAgentUsersService: EpicDbAgentUsersService) {
    }

    /** The name of the user who created each test is read now, as the DB agent does. */
    getAll(
        queryFilter?: SvtDbAgentKafkaSvtTests.GetAllSvtTestsFilter,
        pager?: EpicApiPager,
    ): Observable<EpicApiPageResponse<EpicSvtTestEntity>> {
        const filteredData = queryFilter
            ? this.data.filter(item => fulfilsFilter(item, queryFilter))
            : [...this.data]

        // newest first — ordering belongs to the query, so it is applied here rather than baked into the data
        filteredData.sort((left, right) => right.id - left.id)

        const pageData = pager
            ? filteredData.slice(pager.offset, pager.offset + pager.limit)
            : filteredData

        return of({
            items: pageData.map(item => ({ ...item, createdByUserName: this.epicDbAgentUsersService.nameOf(item.createdByUserId) })),
            totalCount: filteredData.length,
        })
            .pipe(
                delay(50),
            )
    }

    getOneById(entityId: number): Observable<EpicSvtTestEntity | undefined> {
        return this.getAll({ ids: [entityId] })
            .pipe(
                map(pageData => pageData.items[0]),
            )
    }

    /** `userId`: the user of the header `svt_userId`, the creator of the test; `null` without one. */
    create(createRequest: EpicSvtTestCreateRequest, userId: number | null): Observable<EpicSvtTestEntity> {
        const newId = (this.data[this.data.length - 1]?.id || 0) + 1
        const now = new Date().toISOString()

        const newEntity: EpicSvtTestEntity = {
            id: newId,
            dutEntityName: createRequest.dutEntityName,
            dutId: createRequest.dutId,
            testTypeConfigId: createRequest.testTypeConfigId,
            testSetupConfigId: createRequest.testSetupConfigId,
            createdAt: now,
            startedAt: null,
            finishedAt: null,
            pathToResult: null,
            testResultStatus: null,
            resultMessage: null,
            createdByUserId: userId,
            createdByUserName: null,
        }

        this.data.push(newEntity)

        return of({ ...newEntity, createdByUserName: this.epicDbAgentUsersService.nameOf(userId) })
            .pipe(
                delay(50),
            )
    }

}

/**
 * The date range bounds mirror the Kafka contract: `*From` is inclusive, `*To` is exclusive. An entity whose
 * date is null (not started / not finished yet) never fulfils a range bound on that date.
 */
function fulfilsDateRange(value: string | null, from?: string, to?: string): boolean {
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

function fulfilsFilter(item: EpicSvtTestEntity, queryFilter: SvtDbAgentKafkaSvtTests.GetAllSvtTestsFilter): boolean {
    // ids reach the agent as the user typed them, so they are compared as text, the way a DB would coerce them
    const fulfilIdsFilter = !queryFilter.ids?.length
        || queryFilter.ids.map(String).includes(String(item.id))
    const fulfilDutEntityNamesFilter = !queryFilter.dutEntityNames?.length
        || queryFilter.dutEntityNames.includes(item.dutEntityName)
    const fulfilDutIdFilter = !queryFilter.dutId || queryFilter.dutId === item.dutId
    // `null` in the list selects the tests without a result yet, as the real agent does
    const fulfilTestResultStatusesFilter = !queryFilter.testResultStatuses?.length
        || queryFilter.testResultStatuses.includes(item.testResultStatus)
    // the state is not stored: it comes from the result and the start, as the real agent derives it
    const fulfilTestStatesFilter = !queryFilter.testStates?.length
        || queryFilter.testStates.includes(resolveEpicSvtTestState(item.testResultStatus, item.startedAt))
    const fulfilTestTypeConfigIdsFilter = !queryFilter.testTypeConfigIds?.length
        || queryFilter.testTypeConfigIds.includes(item.testTypeConfigId)
    const fulfilTestSetupConfigIdsFilter = !queryFilter.testSetupConfigIds?.length
        || queryFilter.testSetupConfigIds.includes(item.testSetupConfigId)

    return fulfilIdsFilter
        && fulfilDutEntityNamesFilter
        && fulfilDutIdFilter
        && fulfilTestResultStatusesFilter
        && fulfilTestStatesFilter
        && fulfilTestTypeConfigIdsFilter
        && fulfilTestSetupConfigIdsFilter
        && fulfilsDateRange(item.createdAt, queryFilter.createdAtFrom, queryFilter.createdAtTo)
        && fulfilsDateRange(item.startedAt, queryFilter.startedAtFrom, queryFilter.startedAtTo)
        && fulfilsDateRange(item.finishedAt, queryFilter.finishedAtFrom, queryFilter.finishedAtTo)
}

export function generateSvtTests(totalCount: number, idStartsFrom = 1): EpicSvtTestEntity[] {
    const dutEntityNames = Object.values(EpicSvtDutEntityName)
    // a test that has already run always ends up with one of the final result statuses
    const finalResultStatuses = [
        EpicSvtTestResultStatus.Success,
        EpicSvtTestResultStatus.Failure,
        EpicSvtTestResultStatus.PartialSuccess,
        EpicSvtTestResultStatus.Error,
        EpicSvtTestResultStatus.Cancelled,
    ]
    // fixed base timestamp — the generated list stays stable between restarts
    const baseTime = new Date('2026-01-01T00:00:00.000Z').getTime()
    const result: EpicSvtTestEntity[] = []
    // the list is ordered newest first, so only the newest tests are still waiting to be run, and the ones just before
    // them still run
    const firstPendingId = idStartsFrom + totalCount - (PENDING_TESTS_COUNT - 1)
    const firstRunningId = firstPendingId - RUNNING_TESTS_COUNT

    for (let i = idStartsFrom; i <= idStartsFrom + totalCount; i++) {
        // a test with no result yet has not been started nor finished; a running one has a start only
        const isPending = i >= firstPendingId
        const isRunning = !isPending && i >= firstRunningId
        const isFinished = !isPending && !isRunning
        const testResultStatus = isFinished
            ? finalResultStatuses[i % finalResultStatuses.length]
            : null
        const createdAt = new Date(baseTime + i * 60 * 60 * 1000).toISOString()
        const startedAt = isPending ? null : new Date(baseTime + i * 60 * 60 * 1000 + 60 * 1000).toISOString()
        const finishedAt = isFinished ? new Date(baseTime + i * 60 * 60 * 1000 + 10 * 60 * 1000).toISOString() : null

        result.push({
            id: i,
            dutEntityName: dutEntityNames[i % dutEntityNames.length],
            dutId: Math.ceil(i / dutEntityNames.length),
            testTypeConfigId: (i % 2) + 1,
            testSetupConfigId: (i % 3) + 1,
            createdAt,
            startedAt,
            finishedAt,
            pathToResult: isFinished ? `/results/test-${i}` : null,
            testResultStatus,
            resultMessage: mockEpicDbAgentResultMessageOf(i, testResultStatus),
            createdByUserId: mockEpicDbAgentUserIdOf(i),
            createdByUserName: null,
        })
    }

    return result
}

/**
 * The one line of the outcome of a generated test, in the words of the Dummy tool and of the agent of a test setup: none
 * while the test has no result, none for every fourth finished test (a finish without a message), and now and then a
 * text that asks a person to look at the setup.
 */
export function mockEpicDbAgentResultMessageOf(id: number, testResultStatus: EpicSvtTestResultStatus | null): string | null {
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
                ? `The tool of family Dummy ended during test ${id} without a reply (exit code 3). `
                    + 'The state of the setup is unknown: a person must look at it'
                : 'VoltageSweep ERROR: the voltmeter does not answer'
        case EpicSvtTestResultStatus.Cancelled:
            return 'VoltageSweep CANCELLED: 7 of 19 points'
        default:
            return null
    }
}
