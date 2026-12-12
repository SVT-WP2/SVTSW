import { Injectable } from '@nestjs/common'
import { EpicSvtTestSetup } from 'svt-ts-types'
import { SvtDbAgentKafka, SvtDbAgentKafkaSvtTestSetups } from 'svt-ts-types/kafka'

import {
    SvtDbEnumsService,
    SvtDbSvtTestSetupConfigsRepository,
    SvtDbSvtTestSetupsRepository,
    SvtDbSvtTestSetupWithDefault,
} from '../../../db/data'
import {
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

import { SvtDbAgentNextSvtTestSetupCreateDto, SvtDbAgentNextSvtTestSetupUpdateDto } from './svt-db-agent-next-svt-test-setups.dtos'


import MessageType = SvtDbAgentKafkaSvtTestSetups.MessageType


/**
 * `GetAllSvtTestSetups`, `CreateSvtTestSetup`, `UpdateSvtTestSetup` (`docs/messages.md`
 * §3.11). A setup without a default-config row lists with `defaultConfigId: null` (Q-R2); `UpdateSvtTestSetup`
 * creates the row when it is missing (Q-U1) and only accepts a config of that setup (Q20: the author confirmed
 * that the default config, which the TestAgent loads for the setup, must belong to it).
 */
@Injectable()
@SvtDbAgentNextHandlers()
export class SvtDbAgentNextSvtTestSetupsHandlers implements SvtDbAgentNextMessageHandlers {

    constructor(
        private readonly setups: SvtDbSvtTestSetupsRepository,
        private readonly configs: SvtDbSvtTestSetupConfigsRepository,
        private readonly enums: SvtDbEnumsService,
    ) {
    }

    getHandlerDefinitions(): SvtDbAgentNextHandlerDefinition<unknown, unknown>[] {
        return [
            { type: MessageType.GetAllSvtTestSetups, replyType: MessageType.GetAllSvtTestSetupsReply, handle: (data) => this.getAll(data) },
            { type: MessageType.CreateSvtTestSetup, replyType: MessageType.CreateSvtTestSetupReply, handle: (data) => this.create(data) },
            { type: MessageType.UpdateSvtTestSetup, replyType: MessageType.UpdateSvtTestSetupReply, handle: (data) => this.update(data) },
        ]
    }

    private async getAll(data: unknown): Promise<SvtDbAgentKafka.PageReplyMessageData<EpicSvtTestSetup>> {
        const body = optionalRecord(data, 'data')
        const filter = optionalRecord(body['filter'], 'data.filter')
        requireAllowedFilterKeys(filter, ['ids'])
        const pager = optionalPager(body['pager'], 'data.pager')
        const page = await this.setups.findPage({ ids: optionalIntegerList(filter['ids'], 'data.filter.ids') }, pager)
        return { items: page.items.map(toSvtTestSetupWire), totalCount: page.totalCount }
    }

    /** `data.create = { name, generalLocation, defaultConfig: { name, configBody, note? } }`, one transaction. */
    private async create(data: unknown): Promise<SvtDbAgentKafkaSvtTestSetups.CreateSvtTestSetupReplyMessageData> {
        const create = validateRequestData(SvtDbAgentNextSvtTestSetupCreateDto, requireRecord(data, 'data')['create'], 'data.create')
        // `@ValidateNested()` alone lets a missing object through.
        if (!create.defaultConfig) {
            throw SvtDbAgentNextRequestError.badRequest('data.create.defaultConfig is required')
        }
        await this.assertGeneralLocation(create.generalLocation)
        parseJson5OrBadRequest(create.defaultConfig.configBody, 'data.create.defaultConfig.configBody')

        const created = await this.setups.createWithDefaultConfig({
            name: create.name,
            generalLocation: create.generalLocation,
            defaultConfig: {
                name: create.defaultConfig.name,
                configBody: create.defaultConfig.configBody,
                note: create.defaultConfig.note ?? null,
            },
        })
        return { entity: toSvtTestSetupWire(created) }
    }

    /** `data.id` + `data.update.defaultConfigId`: the config must exist and belong to the setup (Q20). */
    private async update(data: unknown): Promise<SvtDbAgentKafkaSvtTestSetups.UpdateSvtTestSetupReplyMessageData> {
        const body = requireRecord(data, 'data')
        const id = requireInteger(body['id'], 'data.id')
        const update = validateRequestData(SvtDbAgentNextSvtTestSetupUpdateDto, body['update'], 'data.update')

        if (!(await this.setups.findById(id))) {
            throw SvtDbAgentNextRequestError.notFound(`Test setup ${id} not found`)
        }
        const config = await this.configs.findById(update.defaultConfigId)
        if (!config) {
            throw SvtDbAgentNextRequestError.badRequest(`Test setup config ${update.defaultConfigId} does not exist`)
        }
        if (config.setup.id !== id) {
            throw SvtDbAgentNextRequestError.badRequest(`Test setup config ${config.id} does not belong to test setup ${id}`)
        }

        const updated = await this.setups.setDefaultConfig(id, config.id)
        return { entity: toSvtTestSetupWire(updated) }
    }

    private async assertGeneralLocation(value: string): Promise<void> {
        const values = await this.enums.getValues('wpGeneralLocation')
        if (!values.includes(value)) {
            throw SvtDbAgentNextRequestError.badRequest(`${value} is not a value of the wpGeneralLocation enum`)
        }
    }

}

/** A test setup as the messages of the test setups answer it, and as `GetSvtTestProcessingData` does (`EpicSvtTestSetup`). */
export function toSvtTestSetupWire({ setup, defaultConfigId }: SvtDbSvtTestSetupWithDefault): EpicSvtTestSetup {
    return {
        id: setup.id,
        name: setup.name,
        defaultConfigId,
        generalLocation: setup.generalLocation,
    }
}
