import { Injectable } from '@nestjs/common'
import { EpicWpAgentSession, EpicWpAgentWaferAlignment } from 'svt-ts-types'
import { SvtDbAgentKafkaWpAgent } from 'svt-ts-types/kafka'

import {
    SvtDbWpAgentRepository,
    SvtDbWpAgentSessionEntity,
    SvtDbWpAgentWaferAlignmentEntity,
    SvtDbWpMachinesRepository,
} from '../../../db/data'
import {
    SvtDbAgentNextHandlerDefinition,
    SvtDbAgentNextHandlers,
    SvtDbAgentNextMessageHandlers,
    SvtDbAgentNextRequestContext,
    SvtDbAgentNextRequestError,
    validateRequestData,
} from '../../dispatch'
import { toWpMachineWire, wpMachineSessionRefusalError } from '../wp-machines'

import {
    SvtDbAgentNextWpAgentSessionCloseDto,
    SvtDbAgentNextWpAgentSessionOpenDto,
    SvtDbAgentNextWpAgentWaferAlignmentAddDto,
    SvtDbAgentNextWpMachineOperatingDataQueryDto,
} from './svt-db-agent-next-wp-agent.dtos'


import MessageType = SvtDbAgentKafkaWpAgent.MessageType


/**
 * `GetWpMachineOperatingData`, `OpenWpAgentSession`, `CloseWpAgentSession`, `AddWpAgentWaferAlignment`
 * (`docs/messages.md` §3.19; decisions A10 to A12 of #425). The agent checks no role and decides nothing about who may
 * hold a machine: the WP agent does. The repository reports an outcome, and the handler makes the reply.
 */
@Injectable()
@SvtDbAgentNextHandlers()
export class SvtDbAgentNextWpAgentHandlers implements SvtDbAgentNextMessageHandlers {

    constructor(
        private readonly wpAgent: SvtDbWpAgentRepository,
        private readonly machines: SvtDbWpMachinesRepository,
    ) {
    }

    getHandlerDefinitions(): SvtDbAgentNextHandlerDefinition<unknown, unknown>[] {
        return [
            {
                type: MessageType.GetWpMachineOperatingData,
                replyType: MessageType.GetWpMachineOperatingDataReply,
                handle: (data) => this.getOperatingData(data),
            },
            {
                type: MessageType.OpenWpAgentSession,
                replyType: MessageType.OpenWpAgentSessionReply,
                handle: (data, context) => this.openSession(data, context),
            },
            {
                type: MessageType.CloseWpAgentSession,
                replyType: MessageType.CloseWpAgentSessionReply,
                handle: (data, context) => this.closeSession(data, context),
            },
            {
                type: MessageType.AddWpAgentWaferAlignment,
                replyType: MessageType.AddWpAgentWaferAlignmentReply,
                handle: (data, context) => this.addWaferAlignment(data, context),
            },
        ]
    }

    /** `data.wpMachineName`, trimmed and compared without case. The four parts come from one snapshot. */
    private async getOperatingData(data: unknown): Promise<SvtDbAgentKafkaWpAgent.GetWpMachineOperatingDataReplyMessageData> {
        const query = validateRequestData(SvtDbAgentNextWpMachineOperatingDataQueryDto, data, 'data')

        const result = await this.wpAgent.findOperatingData(query.wpMachineName)
        switch (result.outcome) {
            case 'notFound':
                throw SvtDbAgentNextRequestError.notFound(`Wafer probe machine '${query.wpMachineName}' not found`)
            case 'ambiguous':
                throw SvtDbAgentNextRequestError.badRequest(
                    `Wafer probe machine '${query.wpMachineName}' names ${result.names.length} machines `
                    + `(${result.names.join(', ')}): give each machine a name that differs in more than case`,
                )
            case 'found':
                return {
                    entity: {
                        machine: toWpMachineWire(result.data.machine),
                        loadedWaferLoadId: result.data.loadedWaferLoadId,
                        session: result.data.session && toSessionWire(result.data.session),
                        alignment: result.data.alignment && toAlignmentWire(result.data.alignment),
                    },
                }
        }
    }

    /** The user of the header owns the new session. An open session is refused, unless `takeOver`. */
    private async openSession(
        data: unknown,
        context: SvtDbAgentNextRequestContext,
    ): Promise<SvtDbAgentKafkaWpAgent.OpenWpAgentSessionReplyMessageData> {
        if (context.userId === null) {
            throw SvtDbAgentNextRequestError.badRequest('OpenWpAgentSession needs the header svt_userId')
        }
        const open = validateRequestData(SvtDbAgentNextWpAgentSessionOpenDto, data, 'data')
        await this.requireMachine(open.wpMachineId)

        const result = await this.wpAgent.openSession({
            machineId: open.wpMachineId,
            userId: context.userId,
            process: open.process,
            takeOver: open.takeOver === true,
        })
        switch (result.outcome) {
            case 'notFound':
                throw machineNotFound(open.wpMachineId)
            case 'heldBySession':
                throw SvtDbAgentNextRequestError.badRequest(
                    `Wafer probe machine ${open.wpMachineId} is held by session ${result.sessionId}`,
                )
            case 'opened':
                return { entity: toSessionWire(result.session) }
        }
    }

    /** Closes the open session of the machine. The user of the request, if any, is recorded as the one who closed it. */
    private async closeSession(
        data: unknown,
        context: SvtDbAgentNextRequestContext,
    ): Promise<SvtDbAgentKafkaWpAgent.CloseWpAgentSessionReplyMessageData> {
        const close = validateRequestData(SvtDbAgentNextWpAgentSessionCloseDto, data, 'data')
        await this.requireMachine(close.wpMachineId)

        const result = await this.wpAgent.closeSession({
            machineId: close.wpMachineId,
            sessionId: close.sessionId,
            reason: close.reason,
            closedByUserId: context.userId,
        })
        switch (result.outcome) {
            case 'notFound':
                throw machineNotFound(close.wpMachineId)
            case 'notTheOpenSession':
                throw wpMachineSessionRefusalError(close.wpMachineId, result)
            case 'closed':
                return { entity: toSessionWire(result.session) }
        }
    }

    /** Records an alignment of the current load. The guard of the open session is the last check. */
    private async addWaferAlignment(
        data: unknown,
        context: SvtDbAgentNextRequestContext,
    ): Promise<SvtDbAgentKafkaWpAgent.AddWpAgentWaferAlignmentReplyMessageData> {
        const add = validateRequestData(SvtDbAgentNextWpAgentWaferAlignmentAddDto, data, 'data')
        await this.requireMachine(add.wpMachineId)

        const result = await this.wpAgent.addWaferAlignment({
            machineId: add.wpMachineId,
            sessionId: add.sessionId,
            projectName: add.projectName,
            alignmentProject: add.alignmentProject,
            alignDieCol: add.alignDieCol,
            alignDieRow: add.alignDieRow,
            userId: context.userId,
        })
        switch (result.outcome) {
            case 'notFound':
                throw machineNotFound(add.wpMachineId)
            case 'noLoad':
                throw SvtDbAgentNextRequestError.badRequest(
                    `Wafer probe machine ${add.wpMachineId} has no loaded wafer with a load record: record the wafer again`,
                )
            case 'added':
                return { entity: toAlignmentWire(result.alignment) }
            default:
                throw wpMachineSessionRefusalError(add.wpMachineId, result)
        }
    }

    /**
     * The machine must exist before the repository takes its lock: the lock takes the id as a PostgreSQL `integer`,
     * and an id of no machine (also one out of that range) is a `NotFound` here.
     */
    private async requireMachine(id: number): Promise<void> {
        if (!(await this.machines.findById(id))) {
            throw machineNotFound(id)
        }
    }

}

function machineNotFound(id: number): SvtDbAgentNextRequestError {
    return SvtDbAgentNextRequestError.notFound(`Wafer probe machine ${id} not found`)
}

function toSessionWire(session: SvtDbWpAgentSessionEntity): EpicWpAgentSession {
    return {
        id: session.id,
        wpMachineId: session.machine.id,
        userId: session.user.id,
        process: session.process,
        openedAt: session.openedAt.toISOString(),
        closedAt: session.closedAt?.toISOString() ?? null,
        closeReason: session.closeReason,
        closedByUserId: session.closedByUser?.id ?? null,
    }
}

function toAlignmentWire(alignment: SvtDbWpAgentWaferAlignmentEntity): EpicWpAgentWaferAlignment {
    return {
        id: alignment.id,
        wpMachineId: alignment.machine.id,
        waferLoadId: alignment.waferLoad.id,
        projectName: alignment.projectName,
        alignmentProject: alignment.alignmentProject,
        alignDieCol: alignment.alignDieCol,
        alignDieRow: alignment.alignDieRow,
        alignedAt: alignment.alignedAt.toISOString(),
        alignedByUserId: alignment.alignedByUser?.id ?? null,
    }
}
