import { Injectable } from '@nestjs/common'
import { EpicSvtTestTypeConfig, EpicSvtTestTypeConfigBody } from 'svt-ts-types'
import { SvtDbAgentKafka, SvtDbAgentKafkaSvtTestTypeConfigs } from 'svt-ts-types/kafka'

import { SvtDbSvtTestTypeConfigEntity, SvtDbSvtTestTypeConfigsRepository, SvtDbSvtTestTypesRepository } from '../../../db/data'
import {
    optionalInteger,
    optionalIntegerList,
    optionalPager,
    optionalRecord,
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

import { SvtDbAgentNextSvtTestTypeConfigCreateDto } from './svt-db-agent-next-svt-test-type-configs.dtos'


import MessageType = SvtDbAgentKafkaSvtTestTypeConfigs.MessageType


/**
 * `GetAllSvtTestTypeConfigs`, `CreateSvtTestTypeConfig`, `GetSvtTestTypeConfigBody`
 * (`docs/messages.md` §3.14). The body is a JSON or JSON5 string kept verbatim; lists never carry
 * it; an unknown id is `NotFound` (Q-H20). A config name is unique per test type (database index).
 */
@Injectable()
@SvtDbAgentNextHandlers()
export class SvtDbAgentNextSvtTestTypeConfigsHandlers implements SvtDbAgentNextMessageHandlers {

    constructor(
        private readonly configs: SvtDbSvtTestTypeConfigsRepository,
        private readonly testTypes: SvtDbSvtTestTypesRepository,
    ) {
    }

    getHandlerDefinitions(): SvtDbAgentNextHandlerDefinition<unknown, unknown>[] {
        return [
            {
                type: MessageType.GetAllSvtTestTypeConfigs,
                replyType: MessageType.GetAllSvtTestTypeConfigsReply,
                handle: (data) => this.getAll(data),
            },
            {
                type: MessageType.CreateSvtTestTypeConfig,
                replyType: MessageType.CreateSvtTestTypeConfigReply,
                handle: (data) => this.create(data),
            },
            {
                type: MessageType.GetSvtTestTypeConfigBody,
                replyType: MessageType.GetSvtTestTypeConfigBodyReply,
                handle: (data) => this.getBody(data),
            },
        ]
    }

    private async getAll(data: unknown): Promise<SvtDbAgentKafka.PageReplyMessageData<EpicSvtTestTypeConfig>> {
        const body = optionalRecord(data, 'data')
        const filter = optionalRecord(body['filter'], 'data.filter')
        requireAllowedFilterKeys(filter, ['ids', 'testTypeId'])
        const pager = optionalPager(body['pager'], 'data.pager')
        const page = await this.configs.findPage({
            ids: optionalIntegerList(filter['ids'], 'data.filter.ids'),
            testTypeId: optionalInteger(filter['testTypeId'], 'data.filter.testTypeId'),
        }, pager)
        return { items: page.items.map(toSvtTestTypeConfigWire), totalCount: page.totalCount }
    }

    private async create(data: unknown): Promise<SvtDbAgentKafkaSvtTestTypeConfigs.CreateSvtTestTypeConfigReplyMessageData> {
        const create = validateRequestData(SvtDbAgentNextSvtTestTypeConfigCreateDto, requireRecord(data, 'data')['create'], 'data.create')
        if (!(await this.testTypes.findById(create.testTypeId))) {
            throw SvtDbAgentNextRequestError.badRequest(`Test type ${create.testTypeId} does not exist`)
        }
        parseJson5OrBadRequest(create.configBody, 'data.create.configBody')

        const config = await this.configs.create({
            testTypeId: create.testTypeId,
            name: create.name,
            configBody: create.configBody,
            note: create.note ?? null,
        })
        return { entity: toSvtTestTypeConfigWire(config) }
    }

    private async getBody(data: unknown): Promise<SvtDbAgentKafka.OneEntityReplyMessageData<EpicSvtTestTypeConfigBody>> {
        const id = requireInteger(requireRecord(data, 'data')['id'], 'data.id')
        const configBody = await this.configs.findBody(id)
        if (configBody === null) {
            throw SvtDbAgentNextRequestError.notFound(`Test type config ${id} not found`)
        }
        return { entity: { id, configBody } }
    }

}

/**
 * A test type configuration as the messages of the test type configurations answer it, and as `GetSvtTestProcessingData`
 * does (`EpicSvtTestTypeConfig`, without the body).
 */
export function toSvtTestTypeConfigWire(config: SvtDbSvtTestTypeConfigEntity): EpicSvtTestTypeConfig {
    return {
        id: config.id,
        testTypeId: config.testType.id,
        name: config.name,
        note: config.note,
        createdAt: config.createdAt,
    }
}
