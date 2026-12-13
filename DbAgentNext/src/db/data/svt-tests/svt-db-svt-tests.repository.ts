import { FilterQuery, IsolationLevel, LockMode, raw } from '@mikro-orm/core'
import { EntityManager } from '@mikro-orm/postgresql'
import { Injectable } from '@nestjs/common'

import { SvtDbAsicEntity } from '../asics'
import { SvtDbChipBlockEntity, SvtDbChipEntity } from '../chips'
import { SvtDbPage, SvtDbPager, SVT_DB_UTC_NOW_SQL } from '../common'
import { findSvtTestSetupWithDefault, SvtDbSvtTestSetupConfigEntity, SvtDbSvtTestSetupWithDefault } from '../svt-test-setups'
import { findSvtTestTypeWithDutTypes, SvtDbSvtTestTypeConfigEntity, SvtDbSvtTestTypeWithDutTypes } from '../svt-test-types'

import { SvtDbSvtTestDutEntityNameEntity } from './svt-db-svt-test-dut-entity-name.entity'
import { SvtDbSvtTestDutIdEntity } from './svt-db-svt-test-dut-id.entity'
import { SvtDbSvtTestEntity } from './svt-db-svt-test.entity'


/** The `GetAllSvtTests` filter of the contract; every member narrows the list, absent ones do not. */
export type SvtDbSvtTestsFilter = {
    ids?: number[]
    dutEntityNames?: string[]
    /** Meant to be combined with `dutEntityNames`: DUT ids are unique per DUT entity only. */
    dutId?: number
    /** Stored result statuses; `null` selects the tests without a result yet. */
    testResultStatuses?: (string | null)[]
    /**
     * States of a test: `PENDING`, `QUEUED`, `RUNNING` (`SVT_DB_SVT_TEST_STATE_*`) or a result status. A test matches
     * when its state is one of them.
     */
    testStates?: string[]
    testTypeConfigIds?: number[]
    testSetupConfigIds?: number[]
    /** Range bounds: `From` inclusive, `To` exclusive. A test whose timestamp is NULL never matches a bound. */
    createdAtFrom?: Date
    createdAtTo?: Date
    startedAtFrom?: Date
    startedAtTo?: Date
    finishedAtFrom?: Date
    finishedAtTo?: Date
}

/** A test with its device, `null`s when a link row is missing (the C++ failed the whole list: Q-R2). */
export type SvtDbSvtTestWithDut = {
    test: SvtDbSvtTestEntity
    dutEntityName: string | null
    dutId: number | null
}

export type SvtDbSvtTestCreateInput = {
    dutEntityName: string
    dutId: number
    testTypeConfigId: number
    testSetupConfigId: number
    /** The user of the request that creates the test; `null` without one. */
    createdByUserId: number | null
}

/** The columns of a finish (`UpdateSvtTestFinish`). A start goes through `start`, which refuses a test with a result. */
export type SvtDbSvtTestUpdateInput = Partial<Pick<
    SvtDbSvtTestEntity,
    'finishedAt' | 'pathToResult' | 'testResultStatus' | 'resultMessage'
>>

/**
 * The state of a test is not stored. A test with a result status is in that state (a value of the enum
 * `testResultStatus`); a test without one is `RUNNING` when it has a start time, else `QUEUED` when a run of it was
 * requested (`queuedAt`), else `PENDING`: nobody asked to run it.
 */
export const SVT_DB_SVT_TEST_STATE_PENDING = 'PENDING'

/** The state of a test that has no result status, no start time and a `queuedAt`: it waits in the queue of its setup. */
export const SVT_DB_SVT_TEST_STATE_QUEUED = 'QUEUED'

/** The state of a test that has no result status and a start time. */
export const SVT_DB_SVT_TEST_STATE_RUNNING = 'RUNNING'

/** The three states of a test without a result status; every other state is a value of the enum `testResultStatus`. */
const STATES_WITHOUT_RESULT = [SVT_DB_SVT_TEST_STATE_PENDING, SVT_DB_SVT_TEST_STATE_QUEUED, SVT_DB_SVT_TEST_STATE_RUNNING]

/** The state of a test, from the three columns that make it. */
export function svtDbSvtTestStateOf(test: Pick<SvtDbSvtTestEntity, 'testResultStatus' | 'startedAt' | 'queuedAt'>): string {
    if (test.testResultStatus !== null) {
        return test.testResultStatus
    }
    if (test.startedAt !== null) {
        return SVT_DB_SVT_TEST_STATE_RUNNING
    }
    return test.queuedAt === null ? SVT_DB_SVT_TEST_STATE_PENDING : SVT_DB_SVT_TEST_STATE_QUEUED
}

/** The `GetSvtTestQueue` filter of the contract. */
export type SvtDbSvtTestQueueFilter = {
    /** Only the tests whose setup configuration belongs to one of these test setups. */
    testSetupIds?: number[]
}

/** A waiting test, with the setup of its setup configuration: the queue that it is in. */
export type SvtDbSvtTestQueueItem = {
    testSetupId: number
    test: SvtDbSvtTestWithDut
}

/** What `queue` or `finishQueued` did with one id; the handler makes the reply. */
export type SvtDbSvtTestQueueResult = {
    id: number
    outcome: 'queued' | 'finished' | 'notPending' | 'notQueued' | 'notFound'
    /** The state of the test after the write (`svtDbSvtTestStateOf`); `null` for `notFound`. */
    state: string | null
    /** The setup of the setup configuration of the test; `null` for `notFound`. */
    testSetupId: number | null
}

/** The end of tests that waited in the queue and never ran (`FinishQueuedSvtTests`). */
export type SvtDbSvtTestFinishQueuedInput = {
    ids: number[]
    /** `CANCELLED` or `ERROR`: the handler checks it. */
    testResultStatus: string
    resultMessage: string
}

export type SvtDbSvtTestStartResult =
    | { outcome: 'started'; test: SvtDbSvtTestWithDut; previousStartedAt: Date | null }
    | { outcome: 'notFound' }
    /** The test has a result: it is not started (D13 of #471). */
    | { outcome: 'hasResult'; testResultStatus: string }

/** The users of a test that every test of this repository has populated, so that their names can be read. */
const TEST_USERS = ['createdByUser', 'queuedByUser'] as const

/** A device under test, found: its serial number and its DUT type. */
export type SvtDbSvtTestDevice = {
    serialNumber: string
    /** The family type of an ASIC, the family type of the ASIC of a chip, the block type of a chip block. */
    type: string
}

/** Everything about one test that the agent of a test setup needs to run it, read in one snapshot. */
export type SvtDbSvtTestProcessingData = {
    test: SvtDbSvtTestWithDut
    /** With its `configBody` loaded. */
    testTypeConfig: SvtDbSvtTestTypeConfigEntity
    testType: SvtDbSvtTestTypeWithDutTypes
    /** With its `configBody` loaded. */
    testSetupConfig: SvtDbSvtTestSetupConfigEntity
    testSetup: SvtDbSvtTestSetupWithDefault
    /** `null` when the test has no device rows, or the device is not found. */
    dut: SvtDbSvtTestDevice | null
}

type TimestampRange = { $gte?: Date; $lt?: Date }

const EMPTY_PAGE: SvtDbPage<SvtDbSvtTestWithDut> = { items: [], totalCount: 0 }

/**
 * SVT test runs with their device links; every write is one transaction. Lists come newest first, the queue in its
 * order. Every test that this repository returns has its `createdByUser` and its `queuedByUser` populated (a few more
 * queries per page at most, never one per test), so that the names of the users can be read; a user that is switched
 * off still gives its name.
 *
 * The writes of the queue and of a start (`queue`, `finishQueued`, `start`) lock the rows of their tests
 * (`SELECT … FOR UPDATE`, in ascending order of the ids) and decide on what they read after the lock: two of them on one
 * test run one after the other, and the second sees what the first wrote (D13 of #471).
 */
@Injectable()
export class SvtDbSvtTestsRepository {

    constructor(private readonly em: EntityManager) {
    }

    async findPage(filter: SvtDbSvtTestsFilter = {}, pager?: SvtDbPager): Promise<SvtDbPage<SvtDbSvtTestWithDut>> {
        let ids = filter.ids?.length ? filter.ids : undefined
        if (filter.dutEntityNames?.length) {
            const rows = await this.em.find(SvtDbSvtTestDutEntityNameEntity, { dutEntityName: { $in: filter.dutEntityNames } })
            ids = intersect(ids, rows.map((row) => row.test.id))
            if (ids.length === 0) {
                return EMPTY_PAGE
            }
        }
        if (filter.dutId !== undefined) {
            const rows = await this.em.find(SvtDbSvtTestDutIdEntity, { dutId: filter.dutId })
            ids = intersect(ids, rows.map((row) => row.test.id))
            if (ids.length === 0) {
                return EMPTY_PAGE
            }
        }

        const where: FilterQuery<SvtDbSvtTestEntity> = {}
        if (ids) {
            where.id = { $in: ids }
        }
        if (filter.testResultStatuses?.length) {
            const values = filter.testResultStatuses.filter((status): status is string => status !== null)
            const withoutResult = filter.testResultStatuses.includes(null)
            if (withoutResult && values.length > 0) {
                where.$or = [{ testResultStatus: { $in: values } }, { testResultStatus: null }]
            }
            else {
                where.testResultStatus = withoutResult ? null : { $in: values }
            }
        }
        if (filter.testStates?.length) {
            // under `$and`: the `$or` of the query is taken by `testResultStatuses`
            where.$and = [stateCondition(filter.testStates)]
        }
        if (filter.testTypeConfigIds?.length) {
            where.testTypeConfig = { $in: filter.testTypeConfigIds }
        }
        if (filter.testSetupConfigIds?.length) {
            where.testSetupConfig = { $in: filter.testSetupConfigIds }
        }
        const createdAt = range(filter.createdAtFrom, filter.createdAtTo)
        if (createdAt) {
            where.createdAt = createdAt
        }
        const startedAt = range(filter.startedAtFrom, filter.startedAtTo)
        if (startedAt) {
            where.startedAt = startedAt
        }
        const finishedAt = range(filter.finishedAtFrom, filter.finishedAtTo)
        if (finishedAt) {
            where.finishedAt = finishedAt
        }

        const [tests, totalCount] = await this.em.findAndCount(SvtDbSvtTestEntity, where, {
            orderBy: { id: 'desc' },
            limit: pager?.limit,
            offset: pager?.offset,
            populate: TEST_USERS,
        })
        return { items: await withDuts(this.em, tests), totalCount }
    }

    /**
     * The tests whose state is `QUEUED`, in the order in which they run: `queuedAt`, then `id` (D3 of #471). Each comes
     * with the setup of its setup configuration (D4). One read, no transaction: it writes nothing.
     */
    async findQueue(filter: SvtDbSvtTestQueueFilter = {}, pager?: SvtDbPager): Promise<SvtDbPage<SvtDbSvtTestQueueItem>> {
        // the rule of the state `QUEUED` is the one of the filter `testStates`
        const where: FilterQuery<SvtDbSvtTestEntity> = { $and: [stateCondition([SVT_DB_SVT_TEST_STATE_QUEUED])] }
        if (filter.testSetupIds?.length) {
            where.testSetupConfig = { setup: { $in: filter.testSetupIds } }
        }
        const [tests, totalCount] = await this.em.findAndCount(SvtDbSvtTestEntity, where, {
            orderBy: [{ queuedAt: 'asc' }, { id: 'asc' }],
            limit: pager?.limit,
            offset: pager?.offset,
            populate: [...TEST_USERS, 'testSetupConfig'],
        })
        const items = await withDuts(this.em, tests)
        return { items: items.map((item) => ({ testSetupId: testSetupIdOf(item.test), test: item })), totalCount }
    }

    async findById(id: number): Promise<SvtDbSvtTestWithDut | null> {
        const test = await this.em.findOne(SvtDbSvtTestEntity, { id }, { populate: TEST_USERS })
        if (!test) {
            return null
        }
        const [found] = await withDuts(this.em, [test])
        return found
    }

    /** The device of a kind (`Asic`, `Chip`, `ChipBlock`) with this id; `null` when there is none, or the kind is another. */
    findDevice(dutEntityName: string, dutId: number): Promise<SvtDbSvtTestDevice | null> {
        return findSvtTestDevice(this.em, dutEntityName, dutId)
    }

    /**
     * The test, its two configurations with their bodies, its test type, its test setup and its device; `null` when the
     * test does not exist. The reads are one read-only transaction at `REPEATABLE READ`, so they see one snapshot: at
     * the default level each statement sees its own. Each part is read as the list of its entity reads it.
     */
    findProcessingData(id: number): Promise<SvtDbSvtTestProcessingData | null> {
        return this.em.transactional(async (em): Promise<SvtDbSvtTestProcessingData | null> => {
            const found = await em.findOne(SvtDbSvtTestEntity, { id }, { populate: TEST_USERS })
            if (!found) {
                return null
            }
            const [test] = await withDuts(em, [found])
            const testTypeConfig = await em.findOneOrFail(
                SvtDbSvtTestTypeConfigEntity,
                { id: found.testTypeConfig.id },
                { populate: ['configBody'] },
            )
            const testType = await findSvtTestTypeWithDutTypes(em, testTypeConfig.testType.id)
            const testSetupConfig = await em.findOneOrFail(
                SvtDbSvtTestSetupConfigEntity,
                { id: found.testSetupConfig.id },
                { populate: ['configBody'] },
            )
            const testSetup = await findSvtTestSetupWithDefault(em, testSetupConfig.setup.id)
            // the foreign keys of both configurations are `NOT NULL`: neither can be missing
            if (!testType || !testSetup) {
                throw new Error(`Test ${id}: the test type or the test setup of its configurations is missing`)
            }
            const dut = test.dutEntityName === null || test.dutId === null
                ? null
                : await findSvtTestDevice(em, test.dutEntityName, test.dutId)
            return { test, testTypeConfig, testType, testSetupConfig, testSetup, dut }
        }, { isolationLevel: IsolationLevel.REPEATABLE_READ, readOnly: true })
    }

    /** The test and its two device link rows, in one transaction; `createdAt` comes back from the database. */
    create(input: SvtDbSvtTestCreateInput): Promise<SvtDbSvtTestWithDut> {
        return this.em.transactional(async (em) => {
            const test = em.create(SvtDbSvtTestEntity, {
                testTypeConfig: input.testTypeConfigId,
                testSetupConfig: input.testSetupConfigId,
                createdByUser: input.createdByUserId,
            })
            await em.flush()
            em.create(SvtDbSvtTestDutEntityNameEntity, { test, dutEntityName: input.dutEntityName })
            em.create(SvtDbSvtTestDutIdEntity, { test, dutId: input.dutId })
            await em.flush()
            await em.refresh(test)
            await em.populate(test, TEST_USERS)
            return { test, dutEntityName: input.dutEntityName, dutId: input.dutId }
        })
    }

    /** Sets the given fields; `null` when the test does not exist. */
    update(id: number, patch: SvtDbSvtTestUpdateInput): Promise<SvtDbSvtTestWithDut | null> {
        return this.em.transactional(async (em) => {
            const test = await em.findOne(SvtDbSvtTestEntity, { id }, { populate: TEST_USERS })
            if (!test) {
                return null
            }
            em.assign(test, patch)
            await em.flush()
            const [found] = await withDuts(em, [test])
            return found
        })
    }

    /**
     * Records the start of a test (`UpdateSvtTestStart`), with its row locked: a test that has a result is not started
     * (`hasResult`, D13 of #471). A test without a result gets the start, also when it has one already: the second start
     * replaces the first (`previousStartedAt`, for the log of the handler).
     */
    start(id: number, startedAt: Date): Promise<SvtDbSvtTestStartResult> {
        return this.em.transactional(async (em): Promise<SvtDbSvtTestStartResult> => {
            const [locked] = await lockTests(em, [id])
            if (!locked) {
                return { outcome: 'notFound' }
            }
            if (locked.testResultStatus !== null) {
                return { outcome: 'hasResult', testResultStatus: locked.testResultStatus }
            }
            const previousStartedAt = locked.startedAt
            await em.nativeUpdate(SvtDbSvtTestEntity, { id }, { startedAt })
            const test = await em.findOneOrFail(SvtDbSvtTestEntity, { id }, { populate: TEST_USERS, refresh: true })
            const [started] = await withDuts(em, [test])
            return { outcome: 'started', test: started, previousStartedAt }
        })
    }

    /**
     * `QueueSvtTests`: each test of `ids` whose state is `PENDING` gets `queuedAt` (the time of the database) and the
     * user; any other test is left alone (`notPending`), and an id of no test is `notFound`. One `UPDATE`, so all the
     * tests of one request get the same `queuedAt` and run in the order of their ids. The results come in the order of
     * `ids`, with the state of each test after the write.
     */
    queue(ids: number[], userId: number): Promise<SvtDbSvtTestQueueResult[]> {
        return this.em.transactional(async (em) => {
            const locked = await lockTests(em, ids)
            const pending = locked.filter((test) => svtDbSvtTestStateOf(test) === SVT_DB_SVT_TEST_STATE_PENDING).map((test) => test.id)
            if (pending.length > 0) {
                await em.nativeUpdate(SvtDbSvtTestEntity, { id: { $in: pending } }, {
                    queuedAt: raw<Date>(SVT_DB_UTC_NOW_SQL),
                    queuedByUser: userId,
                })
            }
            return queueResults(em, ids, new Set(pending), 'queued', 'notPending')
        })
    }

    /**
     * `FinishQueuedSvtTests`: each test of `ids` whose state is `QUEUED` gets `finishedAt` (the time of the database), the
     * result status and the message; `startedAt` and `pathToResult` stay `NULL`: the test did not run. Any other test is
     * left alone (`notQueued`): a test that an agent started in the meantime, or that ended. The results come in the
     * order of `ids`, with the state of each test after the write.
     */
    finishQueued(input: SvtDbSvtTestFinishQueuedInput): Promise<SvtDbSvtTestQueueResult[]> {
        return this.em.transactional(async (em) => {
            const locked = await lockTests(em, input.ids)
            const queued = locked.filter((test) => svtDbSvtTestStateOf(test) === SVT_DB_SVT_TEST_STATE_QUEUED).map((test) => test.id)
            if (queued.length > 0) {
                await em.nativeUpdate(SvtDbSvtTestEntity, { id: { $in: queued } }, {
                    finishedAt: raw<Date>(SVT_DB_UTC_NOW_SQL),
                    testResultStatus: input.testResultStatus,
                    resultMessage: input.resultMessage,
                })
            }
            return queueResults(em, input.ids, new Set(queued), 'finished', 'notQueued')
        })
    }

}

/**
 * Locks the rows of the tests of `ids` for the rest of the transaction of `em` (`SELECT … FOR UPDATE`), in ascending
 * order of the ids, so that two writes that lock some of the same tests cannot deadlock, and returns them as read after
 * the lock (`refresh`: never an entity read before). No relation is populated: PostgreSQL refuses `FOR UPDATE` on the
 * nullable side of an outer join, which a populated user would add.
 */
function lockTests(em: EntityManager, ids: number[]): Promise<SvtDbSvtTestEntity[]> {
    return em.find(SvtDbSvtTestEntity, { id: { $in: ids } }, {
        lockMode: LockMode.PESSIMISTIC_WRITE,
        orderBy: { id: 'asc' },
        refresh: true,
    })
}

/**
 * The results of a write of the queue, in the order of `ids`: the tests read again after the write, with their setup;
 * `written` are the ids that the write changed (`done`), the other tests that exist are `left`.
 */
async function queueResults(
    em: EntityManager,
    ids: number[],
    written: Set<number>,
    done: SvtDbSvtTestQueueResult['outcome'],
    left: SvtDbSvtTestQueueResult['outcome'],
): Promise<SvtDbSvtTestQueueResult[]> {
    const tests = await em.find(SvtDbSvtTestEntity, { id: { $in: ids } }, { populate: ['testSetupConfig'], refresh: true })
    const byId = new Map(tests.map((test) => [test.id, test]))
    return ids.map((id): SvtDbSvtTestQueueResult => {
        const test = byId.get(id)
        if (!test) {
            return { id, outcome: 'notFound', state: null, testSetupId: null }
        }
        return { id, outcome: written.has(id) ? done : left, state: svtDbSvtTestStateOf(test), testSetupId: testSetupIdOf(test) }
    })
}

/** The test setup of a test: the setup of its setup configuration, which must be populated. */
function testSetupIdOf(test: SvtDbSvtTestEntity): number {
    return test.testSetupConfig.getEntity().setup.id
}

/** The tests with their device, read with `em`: the two link rows of a page in two queries. */
async function withDuts(em: EntityManager, tests: SvtDbSvtTestEntity[]): Promise<SvtDbSvtTestWithDut[]> {
    if (tests.length === 0) {
        return []
    }
    const testIds = tests.map((test) => test.id)
    const names = await em.find(SvtDbSvtTestDutEntityNameEntity, { test: { $in: testIds } })
    const dutIds = await em.find(SvtDbSvtTestDutIdEntity, { test: { $in: testIds } })
    const nameByTest = new Map(names.map((row) => [row.test.id, row.dutEntityName]))
    const dutIdByTest = new Map(dutIds.map((row) => [row.test.id, row.dutId]))
    return tests.map((test) => ({
        test,
        dutEntityName: nameByTest.get(test.id) ?? null,
        dutId: dutIdByTest.get(test.id) ?? null,
    }))
}

/**
 * The device under test of a kind and an id, read with `em`: its serial number and its DUT type (the family type of an
 * ASIC; for a chip the family type of its ASIC, as the reply of a chip gives it; the block type of a chip block).
 * `null` when the row does not exist, or the kind is none of the three.
 */
async function findSvtTestDevice(em: EntityManager, dutEntityName: string, dutId: number): Promise<SvtDbSvtTestDevice | null> {
    switch (dutEntityName) {
        case 'Asic': {
            const asic = await em.findOne(SvtDbAsicEntity, { id: dutId })
            return asic && { serialNumber: asic.serialNumber, type: asic.familyType }
        }
        case 'Chip': {
            const chip = await em.findOne(SvtDbChipEntity, { id: dutId }, { populate: ['asic'] })
            return chip && { serialNumber: chip.serialNumber, type: chip.asic.getEntity().familyType }
        }
        case 'ChipBlock': {
            const block = await em.findOne(SvtDbChipBlockEntity, { id: dutId })
            return block && { serialNumber: block.serialNumber, type: block.blockType }
        }
        default:
            return null
    }
}

/**
 * The condition of the filter `testStates`: a test matches when its state is one of `states`. A result status matches
 * itself; `RUNNING`, `QUEUED` and `PENDING` are the tests without one: with a start time; without one and with a
 * `queuedAt`; without either. They never reach `testResultStatus IN (…)`, which fails for a value that the enum of the
 * database does not have.
 */
function stateCondition(states: string[]): FilterQuery<SvtDbSvtTestEntity> {
    const results = states.filter((state) => !STATES_WITHOUT_RESULT.includes(state))
    const alternatives: FilterQuery<SvtDbSvtTestEntity>[] = []
    if (results.length > 0) {
        alternatives.push({ testResultStatus: { $in: results } })
    }
    if (states.includes(SVT_DB_SVT_TEST_STATE_RUNNING)) {
        alternatives.push({ testResultStatus: null, startedAt: { $ne: null } })
    }
    if (states.includes(SVT_DB_SVT_TEST_STATE_QUEUED)) {
        alternatives.push({ testResultStatus: null, startedAt: null, queuedAt: { $ne: null } })
    }
    if (states.includes(SVT_DB_SVT_TEST_STATE_PENDING)) {
        alternatives.push({ testResultStatus: null, startedAt: null, queuedAt: null })
    }
    return { $or: alternatives }
}

function intersect(ids: number[] | undefined, found: number[]): number[] {
    const set = new Set(found)
    return ids ? ids.filter((id) => set.has(id)) : [...set]
}

/** `From` inclusive, `To` exclusive; `undefined` when neither bound is given. */
function range(from?: Date, to?: Date): TimestampRange | undefined {
    if (from === undefined && to === undefined) {
        return undefined
    }
    return {
        ...(from === undefined ? {} : { $gte: from }),
        ...(to === undefined ? {} : { $lt: to }),
    }
}
