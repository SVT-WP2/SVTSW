import { Injectable } from '@nestjs/common'
import { EPIC_WP_DIE_RULE_TEXT, EpicWpProject, formatEpicWpDie, parseEpicWpDie } from 'svt-ts-types'
import { SvtDbAgentKafka, SvtDbAgentKafkaWpProjects } from 'svt-ts-types/kafka'

import {
    SvtDbEnumsService,
    SvtDbWaferTypesRepository,
    SvtDbWpMachinesRepository,
    SvtDbWpProjectEntity,
    SvtDbWpProjectsRepository,
} from '../../../db/data'
import {
    optionalIntegerList,
    optionalPager,
    jsonTextOrBadRequest,
    optionalRecord,
    requireAllowedFilterKeys,
    requireInteger,
    requireRecord,
    SvtDbAgentNextHandlerDefinition,
    SvtDbAgentNextHandlers,
    SvtDbAgentNextMessageHandlers,
    SvtDbAgentNextRequestError,
    validateRequestData,
} from '../../dispatch'

import { SvtDbAgentNextWpProjectCreateDto, SvtDbAgentNextWpProjectUpdateDto } from './svt-db-agent-next-wp-projects.dtos'


import MessageType = SvtDbAgentKafkaWpProjects.MessageType


/**
 * `GetAllWaferProbeProjects`, `CreateWaferProbeProject` and `UpdateWaferProbeProject` (`docs/messages.md` §3.8).
 * `local2GlobalMap` travels as a JSON string (R-7): the request must carry a string holding valid JSON (an
 * object is a `BadRequest`, where the C++ silently stored NULL), the reply re-serialises the stored JSON.
 * `alignmentDie` must be a die `col,row` (`EPIC_WP_DIE_PATTERN` of `svt-ts-types`, #461), stored in its written form; a
 * row written before the rule is returned as it is stored.
 */
@Injectable()
@SvtDbAgentNextHandlers()
export class SvtDbAgentNextWpProjectsHandlers implements SvtDbAgentNextMessageHandlers {

    constructor(
        private readonly projects: SvtDbWpProjectsRepository,
        private readonly machines: SvtDbWpMachinesRepository,
        private readonly waferTypes: SvtDbWaferTypesRepository,
        private readonly enums: SvtDbEnumsService,
    ) {
    }

    getHandlerDefinitions(): SvtDbAgentNextHandlerDefinition<unknown, unknown>[] {
        return [
            { type: MessageType.GetAllWpProjects, replyType: MessageType.GetAllWpProjectsReply, handle: (data) => this.getAll(data) },
            { type: MessageType.CreateWpProject, replyType: MessageType.CreateWpProjectReply, handle: (data) => this.create(data) },
            { type: MessageType.UpdateWpProject, replyType: MessageType.UpdateWpProjectReply, handle: (data) => this.update(data) },
        ]
    }

    private async getAll(data: unknown): Promise<SvtDbAgentKafka.PageReplyMessageData<EpicWpProject>> {
        const body = optionalRecord(data, 'data')
        const filter = optionalRecord(body['filter'], 'data.filter')
        requireAllowedFilterKeys(filter, ['ids'])
        const pager = optionalPager(body['pager'], 'data.pager')
        const page = await this.projects.findPage({ ids: optionalIntegerList(filter['ids'], 'data.filter.ids') }, pager)
        return { items: page.items.map(toWire), totalCount: page.totalCount }
    }

    private async create(data: unknown): Promise<SvtDbAgentKafka.OneEntityReplyMessageData<EpicWpProject>> {
        const create = validateRequestData(SvtDbAgentNextWpProjectCreateDto, requireRecord(data, 'data')['create'], 'data.create')
        const alignmentDie = writtenDieOrBadRequest(create.alignmentDie, 'data.create.alignmentDie')
        await this.assertEnumValues(create)
        if (!(await this.machines.findById(create.wpMachineId))) {
            throw SvtDbAgentNextRequestError.badRequest(`Wafer probe machine ${create.wpMachineId} does not exist`)
        }
        if (!(await this.waferTypes.findById(create.waferTypeId))) {
            throw SvtDbAgentNextRequestError.badRequest(`Wafer type ${create.waferTypeId} does not exist`)
        }

        const project = await this.projects.create({
            wpMachineId: create.wpMachineId,
            waferTypeId: create.waferTypeId,
            name: create.name,
            asicFamilyType: create.asicFamilyType,
            orientation: create.orientation,
            alignmentDie,
            homeDie: create.homeDie,
            alignmentProjectName: create.alignmentProjectName ?? null,
            local2GlobalMap: jsonTextOrBadRequest(create.local2GlobalMap, 'data.create.local2GlobalMap'),
        })
        return { entity: toWire(project) }
    }

    /**
     * `data.id` + `data.update`, as `UpdateWaferProbeMachine`: every key of the update is required, and no other key is
     * allowed, so `wpMachineId` and `waferTypeId` cannot change. The reply is the project as it is stored now. Nothing but
     * the row changes: an alignment record of the WP agent keeps its own copy of the names and the die.
     */
    private async update(data: unknown): Promise<SvtDbAgentKafka.OneEntityReplyMessageData<EpicWpProject>> {
        const body = requireRecord(data, 'data')
        const id = requireInteger(body['id'], 'data.id')
        const update = validateRequestData(SvtDbAgentNextWpProjectUpdateDto, body['update'], 'data.update')
        const alignmentDie = writtenDieOrBadRequest(update.alignmentDie, 'data.update.alignmentDie')
        await this.assertEnumValues(update)
        const local2GlobalMap = jsonTextOrBadRequest(update.local2GlobalMap, 'data.update.local2GlobalMap')

        const project = await this.projects.update(id, {
            name: update.name,
            asicFamilyType: update.asicFamilyType,
            orientation: update.orientation,
            alignmentDie,
            homeDie: update.homeDie,
            alignmentProjectName: update.alignmentProjectName,
            local2GlobalMap,
        })
        if (!project) {
            throw SvtDbAgentNextRequestError.notFound(`Wafer probe project ${id} not found`)
        }
        return { entity: toWire(project) }
    }

    /** `asicFamilyType` and `orientation` against the live catalogue. */
    private async assertEnumValues(values: { asicFamilyType: string; orientation: string }): Promise<void> {
        const enums = await this.enums.getAll(['asicFamilyType', 'waferMapOrientation'])
        if (!enums['asicFamilyType']?.includes(values.asicFamilyType)) {
            throw SvtDbAgentNextRequestError.badRequest(`${values.asicFamilyType} is not a value of the asicFamilyType enum`)
        }
        if (!enums['waferMapOrientation']?.includes(values.orientation)) {
            throw SvtDbAgentNextRequestError.badRequest(`${values.orientation} is not a value of the waferMapOrientation enum`)
        }
    }

}

/**
 * A die as the agent stores it: the written form `col,row` of the text (`12, -3` → `12,-3`). A text that is not a die
 * is a `BadRequest`: `<path> must be two integers "col,row", for example "-1,1"`.
 */
function writtenDieOrBadRequest(text: string, path: string): string {
    const die = parseEpicWpDie(text)
    if (!die) {
        throw SvtDbAgentNextRequestError.badRequest(`${path} ${EPIC_WP_DIE_RULE_TEXT}`)
    }
    return formatEpicWpDie(die)
}

function toWire(project: SvtDbWpProjectEntity): EpicWpProject {
    return {
        id: project.id,
        wpMachineId: project.wpMachine.id,
        waferTypeId: project.waferType.id,
        name: project.name,
        asicFamilyType: project.asicFamilyType,
        orientation: project.orientation,
        alignmentDie: project.alignmentDie,
        homeDie: project.homeDie,
        alignmentProjectName: project.alignmentProjectName,
        local2GlobalMap: project.local2GlobalMap,
    }
}
