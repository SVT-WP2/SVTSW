import { EntityManager } from '@mikro-orm/postgresql'
import { Injectable } from '@nestjs/common'

import { SvtDbPage, SvtDbPager } from '../common'
import { SvtDbSvtTestConfigInput } from '../svt-test-setups'

import { SvtDbSvtTestTypeConfigEntity } from './svt-db-svt-test-type-config.entity'
import { SvtDbSvtTestTypeDutTypeEntity } from './svt-db-svt-test-type-dut-type.entity'
import { SvtDbSvtTestTypeEntity } from './svt-db-svt-test-type.entity'


export type SvtDbSvtTestTypesFilter = {
    ids?: number[]
    /** Test types that apply to any of these DUT types. */
    dutTypes?: string[]
}

/** A test type with its DUT types, in the enum's order; `[]` when it has none (R-4). */
export type SvtDbSvtTestTypeWithDutTypes = {
    testType: SvtDbSvtTestTypeEntity
    dutTypes: string[]
}

/**
 * The tool that runs a test type: the test family and the name of the test type inside its tool, both or neither
 * (the check `SvtTestType_family_check`).
 */
export type SvtDbSvtTestTypeTool =
    | { family: string; familyTestType: string }
    | { family: null; familyTestType: null }

/** No tool: no agent of a test setup can run a test of the type. */
export const SVT_DB_SVT_TEST_TYPE_NO_TOOL: SvtDbSvtTestTypeTool = { family: null, familyTestType: null }

export type SvtDbSvtTestTypeCreateInput = {
    name: string
    dutTypes: string[]
    tool: SvtDbSvtTestTypeTool
    /** Created with the test type. */
    config: SvtDbSvtTestConfigInput
}

/** The changes of a test type; an absent member keeps what the test type has. */
export type SvtDbSvtTestTypeUpdateInput = {
    /** Replaces the DUT types of the test type. */
    dutTypes?: string[]
    /** Sets the tool, or clears it with {@link SVT_DB_SVT_TEST_TYPE_NO_TOOL}. */
    tool?: SvtDbSvtTestTypeTool
}

/**
 * The test type with its DUT types, read with `em` (for example inside the transaction of another read); `null` when
 * the test type does not exist. The same data as an item of {@link SvtDbSvtTestTypesRepository.findPage}.
 */
export async function findSvtTestTypeWithDutTypes(em: EntityManager, id: number): Promise<SvtDbSvtTestTypeWithDutTypes | null> {
    const testType = await em.findOne(SvtDbSvtTestTypeEntity, { id })
    if (!testType) {
        return null
    }
    const rows = await em.find(SvtDbSvtTestTypeDutTypeEntity, { testType: id }, { orderBy: { dutType: 'asc' } })
    return { testType, dutTypes: rows.map((row) => row.dutType) }
}

/** Test types with their DUT types; every write is one transaction. */
@Injectable()
export class SvtDbSvtTestTypesRepository {

    constructor(private readonly em: EntityManager) {
    }

    async findPage(filter: SvtDbSvtTestTypesFilter = {}, pager?: SvtDbPager): Promise<SvtDbPage<SvtDbSvtTestTypeWithDutTypes>> {
        let ids = filter.ids?.length ? filter.ids : undefined
        if (filter.dutTypes?.length) {
            const rows = await this.em.find(SvtDbSvtTestTypeDutTypeEntity, { dutType: { $in: filter.dutTypes } })
            const matching = new Set(rows.map((row) => row.testType.id))
            ids = ids ? ids.filter((id) => matching.has(id)) : [...matching]
            if (ids.length === 0) {
                return { items: [], totalCount: 0 }
            }
        }
        const where = ids ? { id: { $in: ids } } : {}
        const [testTypes, totalCount] = await this.em.findAndCount(SvtDbSvtTestTypeEntity, where, {
            orderBy: { id: 'asc' },
            limit: pager?.limit,
            offset: pager?.offset,
        })
        const dutTypes = await this.dutTypesByTestType(testTypes.map((testType) => testType.id))
        const items = testTypes.map((testType) => ({ testType, dutTypes: dutTypes.get(testType.id) ?? [] }))
        return { items, totalCount }
    }

    async findById(id: number): Promise<SvtDbSvtTestTypeWithDutTypes | null> {
        const { items: [found] } = await this.findPage({ ids: [id] })
        return found ?? null
    }

    /** Test type, its DUT types and its first configuration, in one transaction. */
    createWithConfig(input: SvtDbSvtTestTypeCreateInput): Promise<SvtDbSvtTestTypeWithDutTypes> {
        return this.em.transactional(async (em) => {
            const testType = em.create(SvtDbSvtTestTypeEntity, { name: input.name, ...input.tool })
            await em.flush()
            for (const dutType of unique(input.dutTypes)) {
                em.create(SvtDbSvtTestTypeDutTypeEntity, { dutType, testType })
            }
            em.create(SvtDbSvtTestTypeConfigEntity, {
                testType,
                name: input.config.name,
                note: input.config.note,
                configBody: input.config.configBody,
            })
            await em.flush()
            return (await findSvtTestTypeWithDutTypes(em, testType.id)) ?? { testType, dutTypes: [] }
        })
    }

    /**
     * Changes a test type, in one transaction: `dutTypes` replaces the DUT types (the C++ only ever appended, D-1),
     * `tool` sets or clears the family and the family test type. `null` when the test type does not exist.
     */
    update(id: number, input: SvtDbSvtTestTypeUpdateInput): Promise<SvtDbSvtTestTypeWithDutTypes | null> {
        return this.em.transactional(async (em) => {
            const testType = await em.findOne(SvtDbSvtTestTypeEntity, { id })
            if (!testType) {
                return null
            }
            if (input.dutTypes !== undefined) {
                await em.nativeDelete(SvtDbSvtTestTypeDutTypeEntity, { testType: id })
                for (const dutType of unique(input.dutTypes)) {
                    em.create(SvtDbSvtTestTypeDutTypeEntity, { dutType, testType })
                }
            }
            if (input.tool !== undefined) {
                em.assign(testType, input.tool)
            }
            await em.flush()
            return findSvtTestTypeWithDutTypes(em, id)
        })
    }

    private async dutTypesByTestType(testTypeIds: number[]): Promise<Map<number, string[]>> {
        const result = new Map<number, string[]>()
        if (testTypeIds.length === 0) {
            return result
        }
        const rows = await this.em.find(
            SvtDbSvtTestTypeDutTypeEntity,
            { testType: { $in: testTypeIds } },
            { orderBy: { dutType: 'asc' } },
        )
        for (const row of rows) {
            result.set(row.testType.id, [...(result.get(row.testType.id) ?? []), row.dutType])
        }
        return result
    }

}

function unique(values: string[]): string[] {
    return [...new Set(values)]
}
