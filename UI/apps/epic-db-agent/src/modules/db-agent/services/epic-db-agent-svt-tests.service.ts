import { Injectable } from '@nestjs/common'
import { resolveEpicSvtTestState } from 'epic/entities'
import { delay, map, Observable, of } from 'rxjs'
import {
    EpicApiPager,
    EpicApiPageResponse,
    EpicSvtDutEntityName,
    EpicSvtTestCreateRequest,
    EpicSvtTestResultStatus,
    EpicSvtTestState,
} from 'svt-ts-types'
import { EpicKafkaReplyStatus, EpicSvtTestEntity, EpicSvtTestQueueItemEntity, SvtDbAgentKafkaSvtTests } from 'svt-ts-types/kafka'

import { EpicDbAgentSvtTestSetupConfigsService } from './epic-db-agent-svt-test-setup-configs.service'
import { EpicDbAgentUsersService, mockEpicDbAgentUserIdOf } from './epic-db-agent-users.service'


/** How many of the newest generated tests have not been run yet. */
const PENDING_TESTS_COUNT = 3

/** How many generated tests, just older than the pending ones, have a start and no result yet: they run. */
const RUNNING_TESTS_COUNT = 2

/**
 * How many generated tests, just older than the running ones, wait in the queue of their setup (`QUEUED`): a run of them
 * was requested, and they have no start. Two on the setup 1 and two on the setup 2 (their setup configurations 1 and 2).
 */
const QUEUED_TESTS_COUNT = 4

/** The keys of the filter of `GetSvtTestQueue`, as the DB agent takes them. */
const QUEUE_FILTER_KEYS: readonly string[] = ['testSetupIds']

/** The keys of `data.pager`, as the DB agent takes them. */
const PAGER_KEYS: readonly string[] = ['limit', 'offset']

/** The limit of a pager without one, as the DB agent applies it. */
const DEFAULT_PAGE_LIMIT = 20

/** The values of the filter `testStates`: the contract enum, as the DB agent takes them. */
const TEST_STATES: readonly string[] = Object.values(EpicSvtTestState)

@Injectable()
export class EpicDbAgentSvtTestsService {

    protected data: EpicSvtTestEntity[] = generateSvtTests(2 * 1000)

    constructor(
        private readonly epicDbAgentUsersService: EpicDbAgentUsersService,
        private readonly epicDbAgentSvtTestSetupConfigsService: EpicDbAgentSvtTestSetupConfigsService,
    ) {
    }

    /**
     * `GetAllSvtTests`, with the refusals of the DB agent that the mock knows (`DbAgentNext/docs/messages.md` §2): `data`
     * and `data.filter` that are no objects, a pager that it refuses (`pagerRefusalOf`), and a value of `testStates` that
     * is no test state, each a `BadRequest` with the text of the DB agent. A pager without `limit` or `offset` takes 20 and
     * 0, as the DB agent does.
     */
    getAllReply(
        data?: SvtDbAgentKafkaSvtTests.GetAllSvtTestsData | null,
    ): Observable<SvtDbAgentKafkaSvtTests.GetAllSvtTestsReplyMessage> {
        const body: unknown = data
        const refusal = recordRefusalOf(body, 'data')
            ?? recordRefusalOf(isRecord(body) ? body['filter'] : undefined, 'data.filter')
            ?? pagerRefusalOf(isRecord(body) ? body['pager'] : undefined)
            ?? testStatesRefusalOf(data?.filter?.testStates)
        if (refusal) {
            return of(new SvtDbAgentKafkaSvtTests.GetAllSvtTestsReplyMessage(undefined, EpicKafkaReplyStatus.BadRequest, {
                message: refusal,
            }))
                .pipe(
                    delay(50),
                )
        }
        const pager = data?.pager ? { limit: data.pager.limit ?? DEFAULT_PAGE_LIMIT, offset: data.pager.offset ?? 0 } : undefined
        return this.getAll(data?.filter ?? undefined, pager)
            .pipe(
                map(page => new SvtDbAgentKafkaSvtTests.GetAllSvtTestsReplyMessage(page)),
            )
    }

    /** The names of the users who created and who queued each test are read now, as the DB agent does. */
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
            items: pageData.map(item => this.withUserNames(item)),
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

    /**
     * `GetSvtTestQueue`, as the DB agent answers it (`DbAgentNext/docs/messages.md`, §2.3 and §3.16): the tests whose state
     * is `QUEUED`, each with the setup of its setup configuration, by `queuedAt`, then the id; the filter `testSetupIds`
     * (an empty list narrows nothing); without a pager every waiting test, with one the limit 20 and the offset 0 when
     * they are absent; `totalCount` is the number of all waiting tests of the filter. It refuses in the order of the DB
     * agent, each a `BadRequest` with its text: `data` or `data.filter` that is no object, another key of the filter, a
     * pager that it refuses (`pagerRefusalOf`), a `testSetupIds` that is no list of integers.
     */
    getQueue(data?: SvtDbAgentKafkaSvtTests.GetSvtTestQueueData | null): Observable<SvtDbAgentKafkaSvtTests.GetSvtTestQueueReplyMessage> {
        const body: unknown = data
        const filterValue: unknown = isRecord(body) ? body['filter'] : undefined
        const filter: Record<string, unknown> = isRecord(filterValue) ? filterValue : {}
        const otherKey = Object.keys(filter).find(key => !QUEUE_FILTER_KEYS.includes(key))
        const testSetupIds: unknown = filter['testSetupIds']
        const refusal = recordRefusalOf(body, 'data')
            ?? recordRefusalOf(filterValue, 'data.filter')
            ?? (otherKey ? `Error: ${otherKey} is not an allowed filter.` : null)
            ?? pagerRefusalOf(isRecord(body) ? body['pager'] : undefined)
            ?? (testSetupIds === undefined || testSetupIds === null || isIntegerList(testSetupIds)
                ? null
                : 'data.filter.testSetupIds must be a list of integers')
        if (refusal) {
            return of(new SvtDbAgentKafkaSvtTests.GetSvtTestQueueReplyMessage(undefined, EpicKafkaReplyStatus.BadRequest, {
                message: refusal,
            }))
                .pipe(
                    delay(50),
                )
        }
        const pager = data?.pager

        return this.epicDbAgentSvtTestSetupConfigsService.getAll()
            .pipe(
                map((setupConfigs) => {
                    const setupIdOfConfig = new Map(setupConfigs.map(item => [item.id, item.setupId]))
                    const queue = this.data
                        .filter(test => stateOf(test) === EpicSvtTestState.Queued)
                        .flatMap<EpicSvtTestQueueItemEntity>((test) => {
                            const testSetupId = setupIdOfConfig.get(test.testSetupConfigId)
                            return testSetupId === undefined ? [] : [{ testSetupId, test }]
                        })
                        .filter(item => !isIntegerList(testSetupIds) || !testSetupIds.length || testSetupIds.includes(item.testSetupId))
                        .sort((left, right) => (
                            new Date(left.test.queuedAt).getTime() - new Date(right.test.queuedAt).getTime()
                            || left.test.id - right.test.id
                        ))
                    const offset = pager?.offset ?? 0
                    const page = pager ? queue.slice(offset, offset + (pager.limit ?? DEFAULT_PAGE_LIMIT)) : queue

                    return new SvtDbAgentKafkaSvtTests.GetSvtTestQueueReplyMessage({
                        items: page.map(item => ({ testSetupId: item.testSetupId, test: this.withUserNames(item.test) })),
                        totalCount: queue.length,
                    })
                }),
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
            queuedAt: null,
            queuedByUserId: null,
            queuedByUserName: null,
        }

        this.data.push(newEntity)

        return of(this.withUserNames(newEntity))
            .pipe(
                delay(50),
            )
    }

    /** The test with the names of the user who created it and of the user who queued it, read now. */
    protected withUserNames(test: EpicSvtTestEntity): EpicSvtTestEntity {
        return {
            ...test,
            createdByUserName: this.epicDbAgentUsersService.nameOf(test.createdByUserId),
            queuedByUserName: this.epicDbAgentUsersService.nameOf(test.queuedByUserId),
        }
    }

}

/** A list of integers, as the DB agent takes the filter `testSetupIds`. */
function isIntegerList(value: unknown): value is number[] {
    return Array.isArray(value) && value.every(item => typeof item === 'number' && Number.isInteger(item))
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** `data` and `data.filter` may be absent or `null`; else they must be objects (`optionalRecord` of the DB agent). */
function recordRefusalOf(value: unknown, path: string): string | null {
    return value === undefined || value === null || isRecord(value) ? null : `${path} must be an object`
}

/**
 * The refusal of `data.pager` by the DB agent (`optionalPager`: an object with `limit` and `offset` only, each absent or an
 * integer of 0 or more), with its text: the keys it does not know first, then the violations of `limit` and of `offset`,
 * as class-validator lists them; `null` when the DB agent takes the pager.
 */
function pagerRefusalOf(pager: unknown): string | null {
    if (pager === undefined || pager === null) {
        return null
    }
    if (!isRecord(pager)) {
        return 'data.pager must be an object'
    }
    const violations = [
        ...Object.keys(pager).filter(key => !PAGER_KEYS.includes(key)).map(key => `property ${key} should not exist`),
        ...PAGER_KEYS.flatMap((key) => {
            const value = pager[key]
            if (value === undefined || value === null) {
                return []
            }
            return [
                ...(typeof value === 'number' && value >= 0 ? [] : [`${key} must not be less than 0`]),
                ...(typeof value === 'number' && Number.isInteger(value) ? [] : [`${key} must be an integer number`]),
            ]
        }),
    ]
    return violations.length ? `data.pager: ${violations.join('; ')}` : null
}

/** The refusal of the filter `testStates` by the DB agent: a list of texts, each a value of `EpicSvtTestState`. */
function testStatesRefusalOf(testStates: unknown): string | null {
    if (testStates === undefined || testStates === null) {
        return null
    }
    if (!Array.isArray(testStates) || !testStates.every(item => typeof item === 'string')) {
        return 'data.filter.testStates must be a list of strings'
    }
    const unknown = (testStates).find(state => !TEST_STATES.includes(state))
    return unknown === undefined ? null : `Error: "${unknown}" is not a test state: ${TEST_STATES.join(', ')}`
}

/** The state of a test, as the DB agent derives it from its result, its start and the request of its run. */
function stateOf(test: EpicSvtTestEntity): EpicSvtTestState {
    return resolveEpicSvtTestState(test.testResultStatus, test.startedAt, test.queuedAt)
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
    // the state is not stored: it comes from the result, the start and the request of a run, as the real agent derives it
    const fulfilTestStatesFilter = !queryFilter.testStates?.length
        || queryFilter.testStates.includes(stateOf(item))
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
    // the list is ordered newest first, so only the newest tests are still waiting to be run, the ones just before them
    // still run, and the ones before those wait in the queue of their setup
    const firstPendingId = idStartsFrom + totalCount - (PENDING_TESTS_COUNT - 1)
    const firstRunningId = firstPendingId - RUNNING_TESTS_COUNT
    const firstQueuedId = firstRunningId - QUEUED_TESTS_COUNT

    for (let i = idStartsFrom; i <= idStartsFrom + totalCount; i++) {
        // a test with no result yet has not been started nor finished; a running one has a start only; a queued one has
        // the request of its run only
        const isPending = i >= firstPendingId
        const isRunning = !isPending && i >= firstRunningId
        const isQueued = !isPending && !isRunning && i >= firstQueuedId
        const isFinished = !isPending && !isRunning && !isQueued
        const testResultStatus = isFinished
            ? finalResultStatuses[i % finalResultStatuses.length]
            : null
        const createdAt = new Date(baseTime + i * 60 * 60 * 1000).toISOString()
        const startedAt = isPending || isQueued ? null : new Date(baseTime + i * 60 * 60 * 1000 + 60 * 1000).toISOString()
        const finishedAt = isFinished ? new Date(baseTime + i * 60 * 60 * 1000 + 10 * 60 * 1000).toISOString() : null
        const queue = isQueued ? mockQueueOf(i - firstQueuedId, baseTime + (firstRunningId - 1) * 60 * 60 * 1000) : null

        result.push({
            id: i,
            dutEntityName: dutEntityNames[i % dutEntityNames.length],
            dutId: Math.ceil(i / dutEntityNames.length),
            testTypeConfigId: (i % 2) + 1,
            testSetupConfigId: queue?.testSetupConfigId ?? (i % 3) + 1,
            createdAt,
            startedAt,
            finishedAt,
            pathToResult: isFinished ? `/results/test-${i}` : null,
            testResultStatus,
            resultMessage: mockEpicDbAgentResultMessageOf(i, testResultStatus),
            createdByUserId: mockEpicDbAgentUserIdOf(i),
            createdByUserName: null,
            queuedAt: queue?.queuedAt ?? null,
            queuedByUserId: queue?.queuedByUserId ?? null,
            queuedByUserName: null,
        })
    }

    return result
}

/**
 * The request of the run of the `index`-th queued test (0 to 3), made after `lastCreatedAt` (the creation of the newest
 * queued test): the setups 1, 2, 1, 2 (their setup configurations 1 and 2); two requests, the newer two tests queued
 * first by the user 4 (`Mock User`), the older two 10 minutes later by the user 3 (`Mock Expert`). So the queue of a
 * setup is not the order of the ids: setup 1 runs the third test before the first.
 */
function mockQueueOf(index: number, lastCreatedAt: number): Pick<EpicSvtTestEntity, 'testSetupConfigId' | 'queuedAt' | 'queuedByUserId'> {
    const isFirstRequest = index >= QUEUED_TESTS_COUNT / 2
    return {
        testSetupConfigId: (index % 2) + 1,
        queuedAt: new Date(lastCreatedAt + (isFirstRequest ? 10 : 20) * 60 * 1000).toISOString(),
        queuedByUserId: isFirstRequest ? 4 : 3,
    }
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
