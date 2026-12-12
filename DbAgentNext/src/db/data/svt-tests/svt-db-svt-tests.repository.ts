import { FilterQuery, IsolationLevel } from '@mikro-orm/core'
import { EntityManager } from '@mikro-orm/postgresql'
import { Injectable } from '@nestjs/common'

import { SvtDbAsicEntity } from '../asics'
import { SvtDbChipBlockEntity, SvtDbChipEntity } from '../chips'
import { SvtDbPage, SvtDbPager } from '../common'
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
     * States of a test: `PENDING`, `RUNNING` (`SVT_DB_SVT_TEST_STATE_*`) or a result status. A test matches when its
     * state is one of them.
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

export type SvtDbSvtTestUpdateInput = Partial<Pick<
    SvtDbSvtTestEntity,
    'startedAt' | 'finishedAt' | 'pathToResult' | 'testResultStatus' | 'resultMessage'
>>

/**
 * The state of a test is not stored. A test with a result status is in that state (a value of the enum
 * `testResultStatus`); a test without one is `RUNNING` when it has a start time, else `PENDING`.
 */
export const SVT_DB_SVT_TEST_STATE_PENDING = 'PENDING'

/** The state of a test that has no result status and a start time. */
export const SVT_DB_SVT_TEST_STATE_RUNNING = 'RUNNING'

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
 * SVT test runs with their device links; every write is one transaction. Lists come newest first. Every test that
 * this repository returns has its `createdByUser` populated (one more query per page at most, never one per test),
 * so that the name of the user who created it can be read; a user that is switched off still gives its name.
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
            populate: ['createdByUser'],
        })
        return { items: await withDuts(this.em, tests), totalCount }
    }

    async findById(id: number): Promise<SvtDbSvtTestWithDut | null> {
        const test = await this.em.findOne(SvtDbSvtTestEntity, { id }, { populate: ['createdByUser'] })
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
            const found = await em.findOne(SvtDbSvtTestEntity, { id }, { populate: ['createdByUser'] })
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
            await em.populate(test, ['createdByUser'])
            return { test, dutEntityName: input.dutEntityName, dutId: input.dutId }
        })
    }

    /** Sets the given fields; `null` when the test does not exist. */
    update(id: number, patch: SvtDbSvtTestUpdateInput): Promise<SvtDbSvtTestWithDut | null> {
        return this.em.transactional(async (em) => {
            const test = await em.findOne(SvtDbSvtTestEntity, { id }, { populate: ['createdByUser'] })
            if (!test) {
                return null
            }
            em.assign(test, patch)
            await em.flush()
            const [found] = await withDuts(em, [test])
            return found
        })
    }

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
 * itself; `RUNNING` and `PENDING` are the tests without one, with and without a start time.
 */
function stateCondition(states: string[]): FilterQuery<SvtDbSvtTestEntity> {
    const results = states.filter((state) => state !== SVT_DB_SVT_TEST_STATE_PENDING && state !== SVT_DB_SVT_TEST_STATE_RUNNING)
    const alternatives: FilterQuery<SvtDbSvtTestEntity>[] = []
    if (results.length > 0) {
        alternatives.push({ testResultStatus: { $in: results } })
    }
    if (states.includes(SVT_DB_SVT_TEST_STATE_RUNNING)) {
        alternatives.push({ testResultStatus: null, startedAt: { $ne: null } })
    }
    if (states.includes(SVT_DB_SVT_TEST_STATE_PENDING)) {
        alternatives.push({ testResultStatus: null, startedAt: null })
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
