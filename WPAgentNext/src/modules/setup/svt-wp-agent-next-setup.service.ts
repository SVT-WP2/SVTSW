import { Inject, Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import {
    SvtUserRole,
    EpicWpAgentReplyStatus,
    EpicWpAgentRequirement,
    EpicWpAgentStateSetup,
    EpicWpAgentStateSetupProbeCard,
    EpicWpAgentStateSetupWafer,
    EpicWpMachine,
} from 'svt-ts-types'
import { EpicKafkaReplyStatus, SvtDbAgentKafkaWpMachines, SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import { SvtWpAgentNextConfig } from '../../config'
import { SVT_WP_AGENT_NEXT_MESSAGE_LEVELS } from '../commands'
import {
    SVT_WP_AGENT_NEXT_COMMAND_TEXT as COMMAND_TEXT,
    SvtWpAgentNextAlignments,
    SvtWpAgentNextCheckInput,
    SvtWpAgentNextOperationSlot,
    SvtWpAgentNextRequirements,
} from '../commands/pipeline'
import { SvtWpAgentNextDbClient, SvtWpAgentNextDbReader, SvtWpAgentNextDbReply } from '../db'
import { SvtWpAgentNextRequestContext, SvtWpAgentNextRequestError } from '../dispatch'
import { errorText, SvtWpAgentNextInstanceService } from '../kafka'
import { SvtWpAgentNextSessions, svtWpAgentNextRequestSessionIdOf } from '../sessions'
import { SvtWpAgentNextStateService } from '../state'

import { SVT_WP_AGENT_NEXT_SETUP_TEXT as TEXT } from './svt-wp-agent-next-setup-texts'


import Kafka = SvtWpAgentNextKafka
import Machines = SvtDbAgentKafkaWpMachines


/** The two setup messages. */
type SetupType = typeof Kafka.MessageType.SetLoadedWafer | typeof Kafka.MessageType.SetInstalledProbeCard

/** What the setup uses of the sessions: their 503s and 404 of the DB. */
type SvtWpAgentNextSessionChecks = Pick<SvtWpAgentNextSessions, 'refuseWhileDbUnknown' | 'refuseWithoutRecord'>

/** The checks of both setup messages, in their order (the plan, "Requirements"). */
const REQUIRES: readonly EpicWpAgentRequirement[] = [
    EpicWpAgentRequirement.User,
    EpicWpAgentRequirement.Role,
    EpicWpAgentRequirement.Session,
    EpicWpAgentRequirement.Idle,
]

/** `waferId` or `probeCardId` of the request: an integer, or `null` (400 for anything else, also a missing key). */
export function svtWpAgentNextSetupIdOf(data: Record<string, unknown>, key: 'waferId' | 'probeCardId'): number | null {
    const value = data[key]
    if (value === null) {
        return null
    }
    if (!Number.isInteger(value)) {
        throw SvtWpAgentNextRequestError.badRequest(TEXT.badId(key))
    }
    return value as number
}

/**
 * `orientation` of the request: a text (trimmed; an empty one is none), or `null`. The key is required, as in the contract
 * (400 for anything else, also a missing key); its value may be `null`.
 */
export function svtWpAgentNextSetupOrientationOf(data: Record<string, unknown>): string | null {
    const value = data['orientation']
    if (value === null) {
        return null
    }
    if (typeof value !== 'string') {
        throw SvtWpAgentNextRequestError.badRequest(TEXT.badOrientation)
    }
    return value.trim() || null
}

/**
 * The setup of the machine (A11; #433): `SetLoadedWafer` and `SetInstalledProbeCard` record what a person loaded or
 * installed by hand. They send nothing to the machine.
 *
 * - **The checks**: the data (400, `sessionId` last: #459), then `user`, `role`, `session` (with the `sessionId` of the
 *   request: an exclusive session takes only requests that carry its id) and `idle` (the operation slot, held until the DB
 *   part is done, so that no command starts with the setup of before); then the 503s and the 404 of the DB, as the session
 *   messages have them (`SvtWpAgentNextSessions.refuseWhileDbUnknown`); 503 when the instance is not active any more.
 * - **The write** goes to the DB agent (`UpdateWpMachineLoadedWafer`, `UpdateWpMachineInstalledProbeCard`) with the
 *   user's header and the id of the session (the guard of #427). Its answer: `BadRequest` is 400 with its text (an unknown
 *   wafer, a wrong orientation, nothing to unload, a refusal of the guard), `NotFound` 404, any other 500, no answer 503.
 *   The reads of the DB that cross the write are left out of the state.
 * - **After it**: a read of `GetWpMachineOperatingData` puts the setup and the alignment into the state (one event). A new
 *   load has no alignment, and the agent forgets an `AlignWafer` that a `FindHome` would complete (also when the write of a
 *   wafer gets no answer: the DB agent may have written it all the same). When that read fails
 *   although the write is done, the reply is still a `Success`, with the setup of the write's reply (a wafer's `loadId`
 *   null) and, for a wafer, `alignment: null`; the state shows the same, and the next periodic read completes it.
 */
@Injectable()
export class SvtWpAgentNextSetup {

    private readonly logger = new Logger(SvtWpAgentNextSetup.name)
    private readonly machineName: string

    constructor(
        configService: ConfigService<SvtWpAgentNextConfig, true>,
        private readonly state: SvtWpAgentNextStateService,
        private readonly reader: SvtWpAgentNextDbReader,
        @Inject(SvtWpAgentNextDbClient) private readonly db: Pick<SvtWpAgentNextDbClient, 'request'>,
        private readonly requirements: SvtWpAgentNextRequirements,
        private readonly slot: SvtWpAgentNextOperationSlot,
        @Inject(SvtWpAgentNextSessions) private readonly sessions: SvtWpAgentNextSessionChecks,
        private readonly alignments: SvtWpAgentNextAlignments,
        private readonly instance: SvtWpAgentNextInstanceService,
    ) {
        this.machineName = configService.get('machineName', { infer: true })
    }

    /** `SetLoadedWafer { waferId, orientation }`: `waferId` null unloads; the orientation is required with a wafer. */
    async setLoadedWafer(
        data: Record<string, unknown>,
        context: SvtWpAgentNextRequestContext,
    ): Promise<Kafka.SetLoadedWaferReplyMessageData> {
        const type = Kafka.MessageType.SetLoadedWafer
        const waferId = svtWpAgentNextSetupIdOf(data, 'waferId')
        const orientation = svtWpAgentNextSetupOrientationOf(data)
        if (waferId !== null && orientation === null) {
            throw SvtWpAgentNextRequestError.badRequest(TEXT.orientationRequired)
        }
        const sessionId = svtWpAgentNextRequestSessionIdOf(data)
        const checked = await this.requirements.check(this.input(type, sessionId, context), REQUIRES)
        try {
            // The DB agent gets the id of the state's session: the one that `session` let the request into (#459).
            const { machineId, openSessionId } = this.beforeWrite(type)
            let reply: SvtWpAgentNextDbReply
            try {
                reply = await this.write(
                    Machines.MessageType.UpdateWpMachineLoadedWafer,
                    {
                        wpMachineId: machineId,
                        loadedWaferId: waferId,
                        loadedWaferOrientation: waferId === null ? null : orientation,
                        sessionId: openSessionId,
                    },
                    checked.userId!,
                )
            }
            catch (error) {
                // No answer: the DB agent may have written the load all the same.
                this.alignments.forget()
                throw error
            }
            const written = this.writtenMachineOf(reply)
            // A new load, or an unload: an AlignWafer of the load before is not completed by a FindHome.
            this.alignments.forget()
            const read = await this.reader.readNow()
            const state = this.state.current
            const what = waferId === null ? 'no wafer' : `wafer ${waferId} (${String(orientation)})`
            this.logger.log(`SetLoadedWafer of user ${String(checked.userId)}: ${what}, load ${String(state.setup?.wafer?.loadId ?? null)}`)
            if (read.kind === 'record' && state.setup !== null) {
                return { setup: structuredClone(state.setup), alignment: structuredClone(state.alignment) }
            }
            const setup = this.setupOfWrite(type, written)
            if (read.kind === 'failed') {
                // The write is done; the next periodic read completes the state (the load id, the alignment).
                this.state.update({ setup, alignment: null })
            }
            return { setup, alignment: null }
        }
        finally {
            this.slot.free(checked.slot)
        }
    }

    /** `SetInstalledProbeCard { probeCardId, orientation }`: `probeCardId` null removes the probe card; the orientation may be null. */
    async setInstalledProbeCard(
        data: Record<string, unknown>,
        context: SvtWpAgentNextRequestContext,
    ): Promise<Kafka.SetInstalledProbeCardReplyMessageData> {
        const type = Kafka.MessageType.SetInstalledProbeCard
        const probeCardId = svtWpAgentNextSetupIdOf(data, 'probeCardId')
        const orientation = svtWpAgentNextSetupOrientationOf(data)
        const sessionId = svtWpAgentNextRequestSessionIdOf(data)
        const checked = await this.requirements.check(this.input(type, sessionId, context), REQUIRES)
        try {
            // The DB agent gets the id of the state's session: the one that `session` let the request into (#459).
            const { machineId, openSessionId } = this.beforeWrite(type)
            const reply = await this.write(
                Machines.MessageType.UpdateWpMachineInstalledProbeCard,
                {
                    wpMachineId: machineId,
                    installedProbeCardId: probeCardId,
                    installedProbeCardOrientation: probeCardId === null ? null : orientation,
                    sessionId: openSessionId,
                },
                checked.userId!,
            )
            const written = this.writtenMachineOf(reply)
            const read = await this.reader.readNow()
            const state = this.state.current
            this.logger.log(`SetInstalledProbeCard of user ${String(checked.userId)}: `
                + `${probeCardId === null ? 'no probe card' : `probe card ${probeCardId} (${String(orientation)})`}`)
            if (read.kind === 'record' && state.setup !== null) {
                return { setup: structuredClone(state.setup) }
            }
            const setup = this.setupOfWrite(type, written)
            if (read.kind === 'failed') {
                this.state.update({ setup })
            }
            return { setup }
        }
        finally {
            this.slot.free(checked.slot)
        }
    }

    // THE CHECKS AND THE WRITES

    private input(type: SetupType, sessionId: number | null, context: SvtWpAgentNextRequestContext): SvtWpAgentNextCheckInput {
        const level: SvtUserRole = SVT_WP_AGENT_NEXT_MESSAGE_LEVELS[type]
        return { type, what: type, command: null, level, sessionId, context }
    }

    /**
     * After the checks: the 503s and the 404 of the DB (as the session messages), and 503 when the instance is not active
     * any more (#431). Returns the machine and the session of the state that the write is for.
     */
    private beforeWrite(type: SetupType): { machineId: number; openSessionId: number } {
        this.sessions.refuseWhileDbUnknown()
        this.sessions.refuseWithoutRecord()
        const { machine, session } = this.state.current
        if (!machine) {
            throw new SvtWpAgentNextRequestError(EpicWpAgentReplyStatus.NotFound, COMMAND_TEXT.noRecord(this.machineName))
        }
        if (!session) {
            // `session` came before: the state changes in between only with an await, and there is none.
            throw new SvtWpAgentNextRequestError(EpicWpAgentReplyStatus.Locked, COMMAND_TEXT.needsSession(type))
        }
        if (!this.instance.isActive) {
            throw SvtWpAgentNextRequestError.unavailable(COMMAND_TEXT.notActive(this.machineName))
        }
        return { machineId: machine.id, openSessionId: session.id }
    }

    /**
     * A write of the setup to the DB agent with the user's header. The reads that cross it are left out of the state. No
     * reply: 503 `The DB agent does not answer: <reason>`.
     */
    private async write(type: string, data: Record<string, unknown>, userId: number): Promise<SvtWpAgentNextDbReply> {
        this.reader.invalidateReadsInFlight()
        try {
            return await this.db.request(type, data, { userId })
        }
        catch (error) {
            throw SvtWpAgentNextRequestError.unavailable(COMMAND_TEXT.dbDoesNotAnswer(errorText(error)))
        }
        finally {
            this.reader.invalidateReadsInFlight()
        }
    }

    /**
     * The machine record of a `Success` of the DB agent (`null` when its data cannot be read; the read after it tells).
     * `BadRequest` is 400 and `NotFound` 404, with the DB agent's text; any other status 500.
     */
    private writtenMachineOf(reply: SvtWpAgentNextDbReply): EpicWpMachine | null {
        const message = reply.error?.message ?? ''
        switch (reply.status) {
            case EpicKafkaReplyStatus.Success: {
                const entity = (reply.data as { entity?: Partial<EpicWpMachine> } | null | undefined)?.entity
                return isMachine(entity) ? entity : null
            }
            case EpicKafkaReplyStatus.BadRequest:
                throw SvtWpAgentNextRequestError.badRequest(message || 'The DB agent refused the change')
            case EpicKafkaReplyStatus.NotFound:
                throw new SvtWpAgentNextRequestError(EpicWpAgentReplyStatus.NotFound, message || COMMAND_TEXT.noRecord(this.machineName))
            default:
                throw new SvtWpAgentNextRequestError(
                    EpicWpAgentReplyStatus.UnexpectedError,
                    `The DB agent answered ${String(reply.status)}${message ? `: ${message}` : ''}`,
                )
        }
    }

    /**
     * The setup after a write whose read failed: the record of the write's reply, a new wafer without its load id (the
     * reply of the write has none). The wafer of a probe card write is the one of the state, which it did not change.
     */
    private setupOfWrite(type: SetupType, written: EpicWpMachine | null): EpicWpAgentStateSetup {
        if (!written) {
            throw new SvtWpAgentNextRequestError(
                EpicWpAgentReplyStatus.UnexpectedError,
                'The DB agent sent data that the agent cannot read',
            )
        }
        const known = this.state.current.setup?.wafer ?? null
        let wafer: EpicWpAgentStateSetupWafer | null = written.loadedWaferId === null
            ? null
            : { id: written.loadedWaferId, orientation: written.loadedWaferOrientation, loadId: null }
        if (type === Kafka.MessageType.SetInstalledProbeCard && wafer !== null && known?.id === wafer.id) {
            wafer = { ...known }
        }
        const probeCard: EpicWpAgentStateSetupProbeCard | null = written.installedProbeCardId === null
            ? null
            : { id: written.installedProbeCardId, orientation: written.installedProbeCardOrientation }
        return { wafer, probeCard }
    }

}

function isMachine(value: Partial<EpicWpMachine> | undefined | null): value is EpicWpMachine {
    return typeof value === 'object' && value !== null && typeof value.id === 'number'
        && 'loadedWaferId' in value && 'loadedWaferOrientation' in value
        && 'installedProbeCardId' in value && 'installedProbeCardOrientation' in value
}
