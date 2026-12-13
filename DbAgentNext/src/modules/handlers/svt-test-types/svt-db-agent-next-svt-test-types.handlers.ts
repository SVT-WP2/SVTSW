import { Injectable } from '@nestjs/common'
import { EpicSvtTestType } from 'svt-ts-types'
import { SvtDbAgentKafka, SvtDbAgentKafkaSvtTestTypes } from 'svt-ts-types/kafka'

import {
    SVT_DB_SVT_TEST_TYPE_NO_TOOL,
    SvtDbEnumsService,
    SvtDbSvtTestTypesRepository,
    SvtDbSvtTestTypeTool,
    SvtDbSvtTestTypeWithDutTypes,
} from '../../../db/data'
import {
    optionalIntegerList,
    optionalPager,
    optionalRecord,
    optionalStringList,
    parseJson5OrBadRequest,
    requireAllowedFilterKeys,
    requireInteger,
    requireRecord,
    SvtDbAgentNextHandlerDefinition,
    SvtDbAgentNextHandlers,
    SvtDbAgentNextMessageHandlers,
    SvtDbAgentNextRequestError,
    validateRequestData,
} from '../../dispatch'

import { SvtDbAgentNextSvtTestTypeCreateDto, SvtDbAgentNextSvtTestTypeUpdateDto } from './svt-db-agent-next-svt-test-types.dtos'


import MessageType = SvtDbAgentKafkaSvtTestTypes.MessageType


/**
 * `GetAllSvtTestTypes`, `CreateSvtTestType`, `UpdateSvtTestType` (`docs/messages.md` §3.13).
 * The `dutTypes` filter works (D-4, Q-H9 fixed: a type matches when it has any of them); a type without
 * DUT types lists `dutTypes: []` (R-4); `UpdateSvtTestType` takes the contract shape `data.id` +
 * `data.update.dutTypes` and **replaces** the list (D-1; the C++ read another shape and only appended).
 * A test type may name the tool that runs it (`family`, `familyTestType`, #473): both or neither.
 */
@Injectable()
@SvtDbAgentNextHandlers()
export class SvtDbAgentNextSvtTestTypesHandlers implements SvtDbAgentNextMessageHandlers {

    constructor(
        private readonly testTypes: SvtDbSvtTestTypesRepository,
        private readonly enums: SvtDbEnumsService,
    ) {
    }

    getHandlerDefinitions(): SvtDbAgentNextHandlerDefinition<unknown, unknown>[] {
        return [
            { type: MessageType.GetAllSvtTestTypes, replyType: MessageType.GetAllSvtTestTypesReply, handle: (data) => this.getAll(data) },
            { type: MessageType.CreateSvtTestType, replyType: MessageType.CreateSvtTestTypeReply, handle: (data) => this.create(data) },
            { type: MessageType.UpdateSvtTestType, replyType: MessageType.UpdateSvtTestTypeReply, handle: (data) => this.update(data) },
        ]
    }

    private async getAll(data: unknown): Promise<SvtDbAgentKafka.PageReplyMessageData<EpicSvtTestType>> {
        const body = optionalRecord(data, 'data')
        const filter = optionalRecord(body['filter'], 'data.filter')
        requireAllowedFilterKeys(filter, ['ids', 'dutTypes'])
        const pager = optionalPager(body['pager'], 'data.pager')
        const page = await this.testTypes.findPage({
            ids: optionalIntegerList(filter['ids'], 'data.filter.ids'),
            dutTypes: optionalStringList(filter['dutTypes'], 'data.filter.dutTypes'),
        }, pager)
        return { items: page.items.map(toSvtTestTypeWire), totalCount: page.totalCount }
    }

    /**
     * `data.create = { name, dutTypes, testTypeConfig: { name, configBody, note? }, family?, familyTestType? }`, one
     * transaction.
     */
    private async create(data: unknown): Promise<SvtDbAgentKafkaSvtTestTypes.CreateSvtTestTypeReplyMessageData> {
        const create = validateRequestData(SvtDbAgentNextSvtTestTypeCreateDto, requireRecord(data, 'data')['create'], 'data.create')
        // `@ValidateNested()` alone lets a missing object through.
        if (!create.testTypeConfig) {
            throw SvtDbAgentNextRequestError.badRequest('data.create.testTypeConfig is required')
        }
        const tool = createdTool(create.family ?? null, create.familyTestType ?? null)
        await this.assertDutTypes(create.dutTypes)
        parseJson5OrBadRequest(create.testTypeConfig.configBody, 'data.create.testTypeConfig.configBody')

        const created = await this.testTypes.createWithConfig({
            name: create.name,
            dutTypes: create.dutTypes,
            tool,
            config: {
                name: create.testTypeConfig.name,
                configBody: create.testTypeConfig.configBody,
                note: create.testTypeConfig.note ?? null,
            },
        })
        return { entity: toSvtTestTypeWire(created) }
    }

    /**
     * `data.id` + `data.update`: `dutTypes` becomes the type's DUT types; `family` and `familyTestType` are set, or
     * cleared with two `null`s. A key that is absent keeps its value, so a request of the previous release
     * (`{ dutTypes }`) does what it did.
     */
    private async update(data: unknown): Promise<SvtDbAgentKafkaSvtTestTypes.UpdateSvtTestTypeReplyMessageData> {
        const body = requireRecord(data, 'data')
        const id = requireInteger(body['id'], 'data.id')
        const update = validateRequestData(SvtDbAgentNextSvtTestTypeUpdateDto, body['update'], 'data.update')
        const dutTypes = update.dutTypes ?? undefined
        if (dutTypes === undefined && update.family === undefined && update.familyTestType === undefined) {
            throw SvtDbAgentNextRequestError.badRequest('data.update must hold dutTypes, or family and familyTestType')
        }
        const tool = updatedTool(update.family, update.familyTestType)
        if (dutTypes !== undefined) {
            await this.assertDutTypes(dutTypes)
        }

        const updated = await this.testTypes.update(id, { dutTypes, tool })
        if (!updated) {
            throw SvtDbAgentNextRequestError.notFound(`Test type ${id} not found`)
        }
        return { entity: toSvtTestTypeWire(updated) }
    }

    private async assertDutTypes(values: string[]): Promise<void> {
        const allowed = await this.enums.getValues('dutType')
        const unknown = values.find((value) => !allowed.includes(value))
        if (unknown !== undefined) {
            throw SvtDbAgentNextRequestError.badRequest(`${unknown} is not a value of the dutType enum`)
        }
    }

}

/**
 * The tool of `CreateSvtTestType`: both texts, or neither (`null` and absent are the same). One without the other is a
 * `BadRequest`.
 */
function createdTool(family: string | null, familyTestType: string | null): SvtDbSvtTestTypeTool {
    if (family !== null && familyTestType !== null) {
        return { family, familyTestType }
    }
    if (family === null && familyTestType === null) {
        return SVT_DB_SVT_TEST_TYPE_NO_TOOL
    }
    throw SvtDbAgentNextRequestError.badRequest('data.create.family and data.create.familyTestType are given together')
}

/**
 * The change of the tool of `UpdateSvtTestType`: `undefined` (keep it) when neither key is there; two texts set it, two
 * `null`s clear it. One key without the other, or one `null` and one text, is a `BadRequest`.
 */
function updatedTool(family: string | null | undefined, familyTestType: string | null | undefined): SvtDbSvtTestTypeTool | undefined {
    if (family === undefined && familyTestType === undefined) {
        return undefined
    }
    if (typeof family === 'string' && typeof familyTestType === 'string') {
        return { family, familyTestType }
    }
    if (family === null && familyTestType === null) {
        return SVT_DB_SVT_TEST_TYPE_NO_TOOL
    }
    throw SvtDbAgentNextRequestError.badRequest(
        'data.update.family and data.update.familyTestType are given together: two texts, or two nulls to clear them',
    )
}

/**
 * A test type as the test type messages answer it, and as `GetSvtTestProcessingData` does (`EpicSvtTestType`).
 */
export function toSvtTestTypeWire({ testType, dutTypes }: SvtDbSvtTestTypeWithDutTypes): EpicSvtTestType {
    return {
        id: testType.id,
        name: testType.name,
        dutTypes,
        family: testType.family,
        familyTestType: testType.familyTestType,
    }
}
