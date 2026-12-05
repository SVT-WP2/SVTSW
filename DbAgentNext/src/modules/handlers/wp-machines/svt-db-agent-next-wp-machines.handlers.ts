import { Injectable } from '@nestjs/common'
import { EpicWpMachine } from 'svt-ts-types'
import { SvtDbAgentKafka, SvtDbAgentKafkaWpMachines } from 'svt-ts-types/kafka'

import {
    SvtDbEnumsService,
    SvtDbWafersRepository,
    SvtDbWpMachineEntity,
    SvtDbWpMachineSessionRefusal,
    SvtDbWpMachineSetupResult,
    SvtDbWpMachinesRepository,
    SvtDbWpProbeCardsRepository,
} from '../../../db/data'
import {
    optionalIntegerList,
    optionalPager,
    optionalRecord,
    requireAllowedFilterKeys,
    requireInteger,
    requireRecord,
    SvtDbAgentNextHandlerDefinition,
    SvtDbAgentNextHandlers,
    SvtDbAgentNextMessageHandlers,
    SvtDbAgentNextRequestContext,
    SvtDbAgentNextRequestError,
    validateRequestData,
} from '../../dispatch'

import {
    SvtDbAgentNextWpMachineCreateDto,
    SvtDbAgentNextWpMachineInstalledProbeCardDto,
    SvtDbAgentNextWpMachineLoadedWaferDto,
    SvtDbAgentNextWpMachineUpdateDto,
} from './svt-db-agent-next-wp-machines.dtos'


import MessageType = SvtDbAgentKafkaWpMachines.MessageType


type MachineEnums = Partial<Record<'connectionType' | 'generalLocation' | 'software' | 'vendor', string>>

const ENUM_BY_FIELD = {
    connectionType: 'wpConnectionType',
    generalLocation: 'wpGeneralLocation',
    software: 'wpSwType',
    vendor: 'wpVendor',
} as const

/**
 * `GetAllWaferProbeMachines`, `CreateWaferProbeMachine`, `UpdateWaferProbeMachine`, `UpdateWpMachineLoadedWafer`,
 * `UpdateWpMachineInstalledProbeCard` (`docs/messages.md` §3.6; decisions X-8 and D-13 in
 * `docs/01-behaviour-decisions.md`). A wafer swap writes one `Loaded` row (the unload is implied,
 * Q13); an uninstall clears the machine's probe-card columns (the history table cannot record it yet). The two setup
 * writes end with the guard of the open session (`docs/messages.md` §3.19), in the transaction of the write.
 */
@Injectable()
@SvtDbAgentNextHandlers()
export class SvtDbAgentNextWpMachinesHandlers implements SvtDbAgentNextMessageHandlers {

    constructor(
        private readonly machines: SvtDbWpMachinesRepository,
        private readonly probeCards: SvtDbWpProbeCardsRepository,
        private readonly wafers: SvtDbWafersRepository,
        private readonly enums: SvtDbEnumsService,
    ) {
    }

    getHandlerDefinitions(): SvtDbAgentNextHandlerDefinition<unknown, unknown>[] {
        return [
            { type: MessageType.GetAllWpMachines, replyType: MessageType.GetAllWpMachinesReply, handle: (data) => this.getAll(data) },
            { type: MessageType.CreateWpMachine, replyType: MessageType.CreateWpMachineReply, handle: (data) => this.create(data) },
            { type: MessageType.UpdateWpMachine, replyType: MessageType.UpdateWpMachineReply, handle: (data) => this.update(data) },
            {
                type: MessageType.UpdateWpMachineLoadedWafer,
                replyType: MessageType.UpdateWpMachineLoadedWaferReply,
                handle: (data, context) => this.updateLoadedWafer(data, context),
            },
            {
                type: MessageType.UpdateWpMachineInstalledProbeCard,
                replyType: MessageType.UpdateWpMachineInstalledProbeCardReply,
                handle: (data, context) => this.updateInstalledProbeCard(data, context),
            },
        ]
    }

    /** `data.filter.ids` is the only filter. */
    private async getAll(data: unknown): Promise<SvtDbAgentKafka.PageReplyMessageData<EpicWpMachine>> {
        const body = optionalRecord(data, 'data')
        const filter = optionalRecord(body['filter'], 'data.filter')
        requireAllowedFilterKeys(filter, ['ids'])
        const pager = optionalPager(body['pager'], 'data.pager')
        const page = await this.machines.findPage({ ids: optionalIntegerList(filter['ids'], 'data.filter.ids') }, pager)
        return { items: page.items.map(toWpMachineWire), totalCount: page.totalCount }
    }

    private async create(data: unknown): Promise<SvtDbAgentKafka.OneEntityReplyMessageData<EpicWpMachine>> {
        const create = validateRequestData(SvtDbAgentNextWpMachineCreateDto, requireRecord(data, 'data')['create'], 'data.create')
        await this.assertEnumValues(create)

        const machine = await this.machines.create({
            name: create.name,
            serialNumber: create.serialNumber,
            hostName: create.hostName,
            connectionType: create.connectionType,
            connectionPort: create.connectionPort,
            generalLocation: create.generalLocation,
            software: create.software,
            swVersion: create.swVersion,
            vendor: create.vendor,
        })
        return { entity: toWpMachineWire(machine) }
    }

    /** `data.id` + `data.update` (the contract's six updatable fields, all required by its DTO). */
    private async update(data: unknown): Promise<SvtDbAgentKafka.OneEntityReplyMessageData<EpicWpMachine>> {
        const body = requireRecord(data, 'data')
        const id = requireInteger(body['id'], 'data.id')
        const update = validateRequestData(SvtDbAgentNextWpMachineUpdateDto, body['update'], 'data.update')
        await this.assertEnumValues(update)

        const machine = await this.machines.update(id, {
            hostName: update.hostName,
            connectionType: update.connectionType,
            connectionPort: update.connectionPort,
            generalLocation: update.generalLocation,
            software: update.software,
            swVersion: update.swVersion,
        })
        if (!machine) {
            throw SvtDbAgentNextRequestError.notFound(`Wafer probe machine ${id} not found`)
        }
        return { entity: toWpMachineWire(machine) }
    }

    /**
     * `data = { wpMachineId, loadedWaferId | null, loadedWaferOrientation | null, sessionId? }`. Loading needs an
     * existing wafer and an orientation; unloading needs a loaded wafer. The history gets a `Loaded` row for the new
     * wafer, or an `Unloaded` row for the current one on an unload; a swap writes no `Unloaded` row (X-8, Q13). The
     * row records the user of the request. The guard of the open session is the last check.
     */
    private async updateLoadedWafer(
        data: unknown,
        context: SvtDbAgentNextRequestContext,
    ): Promise<SvtDbAgentKafka.OneEntityReplyMessageData<EpicWpMachine>> {
        const record = validateRequestData(SvtDbAgentNextWpMachineLoadedWaferDto, data, 'data')
        const machine = await this.requireMachine(record.wpMachineId)
        const waferId = record.loadedWaferId ?? null
        const orientation = record.loadedWaferOrientation ?? null

        if (waferId === null) {
            if (!machine.loadedWafer) {
                throw SvtDbAgentNextRequestError.badRequest(`No wafer is loaded in wafer probe machine ${machine.id}`)
            }
        }
        else {
            if (orientation === null) {
                throw SvtDbAgentNextRequestError.badRequest('data.loadedWaferOrientation is required to load a wafer')
            }
            await this.assertEnumValue('waferMapOrientation', orientation)
            if (!(await this.wafers.findById(waferId))) {
                throw SvtDbAgentNextRequestError.badRequest(`Wafer ${waferId} does not exist`)
            }
        }

        const result = await this.machines.setLoadedWafer(machine.id, {
            waferId,
            orientation: waferId === null ? null : orientation,
            userId: context.userId,
            sessionId: record.sessionId ?? null,
        })
        return { entity: toWpMachineWire(updatedMachine(machine.id, result)) }
    }

    /**
     * `data = { wpMachineId, installedProbeCardId | null, installedProbeCardOrientation | null, sessionId? }`.
     * Installing needs an existing probe card (the orientation is optional); `null` uninstalls (D-13: no history row).
     * The row of an install records the user of the request. The guard of the open session is the last check.
     */
    private async updateInstalledProbeCard(
        data: unknown,
        context: SvtDbAgentNextRequestContext,
    ): Promise<SvtDbAgentKafka.OneEntityReplyMessageData<EpicWpMachine>> {
        const record = validateRequestData(SvtDbAgentNextWpMachineInstalledProbeCardDto, data, 'data')
        const machine = await this.requireMachine(record.wpMachineId)
        const probeCardId = record.installedProbeCardId ?? null
        const orientation = record.installedProbeCardOrientation ?? null

        if (probeCardId !== null) {
            if (orientation !== null) {
                await this.assertEnumValue('waferMapOrientation', orientation)
            }
            if (!(await this.probeCards.findById(probeCardId))) {
                throw SvtDbAgentNextRequestError.badRequest(`Probe card ${probeCardId} does not exist`)
            }
        }

        const result = await this.machines.setInstalledProbeCard(machine.id, {
            probeCardId,
            orientation: probeCardId === null ? null : orientation,
            userId: context.userId,
            sessionId: record.sessionId ?? null,
        })
        return { entity: toWpMachineWire(updatedMachine(machine.id, result)) }
    }

    private async requireMachine(id: number): Promise<SvtDbWpMachineEntity> {
        const machine = await this.machines.findById(id)
        if (!machine) {
            throw SvtDbAgentNextRequestError.notFound(`Wafer probe machine ${id} not found`)
        }
        return machine
    }

    /** Checks every enum-typed field present in `values` against the live catalog. */
    private async assertEnumValues(values: MachineEnums): Promise<void> {
        const fields = (Object.keys(ENUM_BY_FIELD) as (keyof typeof ENUM_BY_FIELD)[]).filter((field) => values[field] !== undefined)
        const enums = await this.enums.getAll(fields.map((field) => ENUM_BY_FIELD[field]))
        for (const field of fields) {
            const enumName = ENUM_BY_FIELD[field]
            if (!enums[enumName]?.includes(values[field])) {
                throw SvtDbAgentNextRequestError.badRequest(`${values[field]} is not a value of the ${enumName} enum`)
            }
        }
    }

    private async assertEnumValue(enumName: 'waferMapOrientation', value: string): Promise<void> {
        const values = await this.enums.getValues(enumName)
        if (!values.includes(value)) {
            throw SvtDbAgentNextRequestError.badRequest(`${value} is not a value of the ${enumName} enum`)
        }
    }

}

/** The machine after a setup write; or the failure: `NotFound` for a machine that is gone, or the refusal of the guard. */
function updatedMachine(machineId: number, result: SvtDbWpMachineSetupResult): SvtDbWpMachineEntity {
    switch (result.outcome) {
        case 'updated':
            return result.machine
        case 'notFound':
            throw SvtDbAgentNextRequestError.notFound(`Wafer probe machine ${machineId} not found`)
        default:
            throw wpMachineSessionRefusalError(machineId, result)
    }
}

/**
 * The reply of a refusal of the guard of the open session (`checkWpMachineSession`), for the two setup writes and
 * `AddWpAgentWaferAlignment`: `BadRequest` with the text of `docs/messages.md` §3.19.
 */
export function wpMachineSessionRefusalError(machineId: number, refusal: SvtDbWpMachineSessionRefusal): SvtDbAgentNextRequestError {
    switch (refusal.outcome) {
        case 'heldBySession':
            return SvtDbAgentNextRequestError.badRequest(
                `Wafer probe machine ${machineId} is held by session ${refusal.sessionId}: the change must carry its sessionId`,
            )
        case 'notTheOpenSession':
            return SvtDbAgentNextRequestError.badRequest(
                `Session ${refusal.sessionId} is not the open session of wafer probe machine ${machineId}`,
            )
    }
}

/** A machine as the WP machine messages answer it, and as `GetWpMachineOperatingData` does (`EpicWpMachine`). */
export function toWpMachineWire(machine: SvtDbWpMachineEntity): EpicWpMachine {
    return {
        id: machine.id,
        name: machine.name,
        serialNumber: machine.serialNumber,
        hostName: machine.hostName,
        connectionType: machine.connectionType,
        connectionPort: machine.connectionPort,
        generalLocation: machine.generalLocation,
        software: machine.software,
        swVersion: machine.swVersion,
        vendor: machine.vendor,
        loadedWaferId: machine.loadedWafer?.id ?? null,
        loadedWaferOrientation: machine.loadedWaferOrientation,
        installedProbeCardId: machine.installedProbeCard?.id ?? null,
        installedProbeCardOrientation: machine.installedProbeCardOrientation,
    }
}
