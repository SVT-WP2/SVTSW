import { Injectable, Logger, OnModuleInit } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { EpicWpAgentSession, EpicWpAgentStateMachine, EpicWpAgentStateSession, EpicWpMachineOperatingData } from 'svt-ts-types'
import { EpicKafkaReplyStatus, SvtDbAgentKafkaWpAgent } from 'svt-ts-types/kafka'

import { SvtWpAgentNextConfig } from '../../config'
import { errorText, SvtWpAgentNextInstanceService } from '../kafka'
import { SvtWpAgentNextStateChange, SvtWpAgentNextStatePublisher, SvtWpAgentNextStateService } from '../state'

import { SvtWpAgentNextDbClient, SvtWpAgentNextDbReply } from './svt-wp-agent-next-db-client'


/**
 * What one read of the machine's data gave: the record of the machine (`address` is `hostName` as the DB has it,
 * `port` `connectionPort`), no record (`NotFound`), or a failure: `answered` false when the DB agent gave no reply (the
 * client is not ready, or the time ran out), true when it answered another status or data that cannot be read.
 */
export type SvtWpAgentNextDbRead =
    | { kind: 'record'; machine: EpicWpAgentStateMachine }
    | { kind: 'none' }
    | { kind: 'failed'; reason: string; answered: boolean }

/**
 * What the state shows of the session that the DB has (#432): the sessions service decides it (the name of the owner,
 * and `null` for a session of the last run that the agent closes). Without it, the row as it is, with no name.
 */
export type SvtWpAgentNextSessionView = (session: EpicWpAgentSession | null) => EpicWpAgentStateSession | null

/** The session of the state for a row of the DB, with the name of the owner when it is given. */
export function svtWpAgentNextStateSessionOf(session: EpicWpAgentSession, userName?: string | null): EpicWpAgentStateSession
export function svtWpAgentNextStateSessionOf(session: EpicWpAgentSession | null, userName?: string | null): EpicWpAgentStateSession | null
export function svtWpAgentNextStateSessionOf(
    session: EpicWpAgentSession | null,
    userName: string | null = null,
): EpicWpAgentStateSession | null {
    return session === null
        ? null
        : { id: session.id, userId: session.userId, userName, process: session.process, openedAt: session.openedAt }
}

/** Why the last read of the machine's data failed: `answered` as in {@link SvtWpAgentNextDbRead}. */
export type SvtWpAgentNextDbReadFailure = { reason: string; answered: boolean }

/**
 * The state of a reply of `GetWpMachineOperatingData` (the plan, "The state document"):
 *
 * - `Success`: `db.ok`, the machine (`hostName` is the address, `connectionPort` the port), the setup, the alignment
 *   and the session (as `viewSession` shows it);
 * - `NotFound`: `db.ok`, and no machine, setup, alignment or session;
 * - anything else: `db.ok` false with the reason; the rest stays as it was.
 *
 * `null` for a `Success` whose data cannot be read: the caller takes it as a failure.
 */
export function stateOfOperatingData(
    reply: SvtWpAgentNextDbReply,
    checkedAt: string,
    viewSession: SvtWpAgentNextSessionView = svtWpAgentNextStateSessionOf,
): SvtWpAgentNextStateChange | null {
    if (reply.status === EpicKafkaReplyStatus.NotFound) {
        return { db: { ok: true, lastError: null, checkedAt }, machine: null, setup: null, alignment: null, session: viewSession(null) }
    }
    if (reply.status !== EpicKafkaReplyStatus.Success) {
        const message = reply.error?.message ? `: ${reply.error.message}` : ''
        return { db: { ok: false, lastError: `The DB agent answered ${String(reply.status)}${message}`, checkedAt } }
    }
    const entity = (reply.data as Partial<SvtDbAgentKafkaWpAgent.GetWpMachineOperatingDataReplyMessageData> | null | undefined)?.entity
    if (!isOperatingData(entity)) {
        return null
    }
    const { machine, loadedWaferLoadId, session, alignment } = entity
    return {
        db: { ok: true, lastError: null, checkedAt },
        machine: { id: machine.id, address: machine.hostName, port: machine.connectionPort },
        setup: {
            wafer: machine.loadedWaferId === null
                ? null
                : { id: machine.loadedWaferId, orientation: machine.loadedWaferOrientation, loadId: loadedWaferLoadId },
            probeCard: machine.installedProbeCardId === null
                ? null
                : { id: machine.installedProbeCardId, orientation: machine.installedProbeCardOrientation },
        },
        alignment: alignment === null
            ? null
            : {
                loadId: alignment.waferLoadId,
                alignedAt: alignment.alignedAt,
                projectName: alignment.projectName,
                alignmentProject: alignment.alignmentProject,
                die: { col: alignment.alignDieCol, row: alignment.alignDieRow },
                userId: alignment.alignedByUserId,
            },
        session: viewSession(session),
    }
}

/**
 * Reads the machine's data from the DB agent (`GetWpMachineOperatingData { wpMachineName }`) at every tick of the state
 * timer when no read is pending, once when the instance becomes active, and once when the client of the DB agent becomes
 * ready (at the start the consumer of requests and the client join their groups at the same time, so the read of the
 * activation often finds the client not ready yet). A standby instance reads nothing. The answer is a normal change of
 * the state. The address of the machine goes into the state document only: the agent keeps it nowhere else (A3).
 *
 * The sessions (#432): the session of a read goes into the state as {@link viewSessionsWith} shows it (the name of the
 * owner; none while the session of the last run is being closed). The agent is the only writer of the sessions of its
 * machine: around a write it calls {@link invalidateReadsInFlight}, and a read that was on its way then puts only `db`
 * and `machine` into the state, so that it never brings back what the write changed; the read after the write does.
 */
@Injectable()
export class SvtWpAgentNextDbReader implements OnModuleInit {

    private readonly logger = new Logger(SvtWpAgentNextDbReader.name)
    private readonly machineName: string
    private pending?: Promise<void>
    private generation = 0
    private failure: SvtWpAgentNextDbReadFailure | null = null
    private viewSession: SvtWpAgentNextSessionView = svtWpAgentNextStateSessionOf

    constructor(
        configService: ConfigService<SvtWpAgentNextConfig, true>,
        private readonly db: SvtWpAgentNextDbClient,
        private readonly state: SvtWpAgentNextStateService,
        private readonly publisher: SvtWpAgentNextStatePublisher,
        private readonly instance: SvtWpAgentNextInstanceService,
    ) {
        this.machineName = configService.get('machineName', { infer: true })
    }

    /** A read is on its way. */
    get isReading(): boolean {
        return this.pending !== undefined
    }

    /** Why the last read failed; `null` after a read that the DB agent answered (also before the first read). */
    get lastFailure(): SvtWpAgentNextDbReadFailure | null {
        return this.failure
    }

    /** How the session of a read goes into the state (#432: the sessions service). */
    viewSessionsWith(view: SvtWpAgentNextSessionView): void {
        this.viewSession = view
    }

    /**
     * The agent writes (or wrote) a session: the reads that are on their way now put only `db` and `machine` into the
     * state when they are answered. Called when the write is sent and when it is answered, so that a read that crossed it
     * in either way is left out.
     */
    invalidateReadsInFlight(): void {
        this.generation += 1
    }

    onModuleInit(): void {
        this.publisher.onTick(() => this.readIfActive())
        this.instance.onActive(() => this.readIfActive())
        this.db.onReady(() => this.readIfActive())
    }

    /** Starts a read when the instance is active and none is pending; never waits for it. */
    readIfActive(): void {
        if (!this.instance.isActive || this.pending) {
            return
        }
        this.pending = this.read()
            .catch((error: unknown) => this.logger.error('The read of the DB failed', error instanceof Error ? error.stack : String(error)))
            .finally(() => {
                this.pending = undefined
            })
    }

    /** One read and its change of the state. */
    async read(): Promise<void> {
        await this.readNow()
    }

    /**
     * One read now, whether the instance is active or not and whether a read is pending (the check `machineRecord` of
     * `Initialize`, #430, reads the record now, not the copy of the state). Its answer changes the state as every read
     * does, and is returned: the record, no record, or why the read failed. The caller uses the address of the record
     * for this one request, and keeps it nowhere (A3).
     */
    async readNow(): Promise<SvtWpAgentNextDbRead> {
        const checkedAt = new Date().toISOString()
        const generation = this.generation
        let reply: SvtWpAgentNextDbReply
        try {
            reply = await this.db.request(SvtDbAgentKafkaWpAgent.MessageType.GetWpMachineOperatingData, { wpMachineName: this.machineName })
        }
        catch (error) {
            return this.fail(errorText(error), false, checkedAt)
        }
        // A read that crossed a write of the agent shows no session: the view is not asked (it may act on a session).
        const crossed = generation !== this.generation
        const change = stateOfOperatingData(reply, checkedAt, crossed ? () => null : this.viewSession)
        if (!change) {
            return this.fail('The DB agent sent data that the agent cannot read', true, checkedAt)
        }
        if (!change.db?.ok) {
            return this.fail(change.db?.lastError ?? `The DB agent answered ${String(reply.status)}`, true, checkedAt)
        }
        this.failure = null
        this.state.markDbRead()
        this.state.update(crossed ? { db: change.db, machine: change.machine } : change)
        return change.machine ? { kind: 'record', machine: { ...change.machine } } : { kind: 'none' }
    }

    private fail(reason: string, answered: boolean, checkedAt: string): SvtWpAgentNextDbRead {
        this.logger.warn(`The read of ${this.machineName} from the DB failed: ${reason}`)
        this.failure = { reason, answered }
        this.state.update({ db: { ok: false, lastError: reason, checkedAt } })
        return { kind: 'failed', reason, answered }
    }

}

function isOperatingData(value: unknown): value is EpicWpMachineOperatingData {
    if (typeof value !== 'object' || value === null) {
        return false
    }
    const data = value as Partial<EpicWpMachineOperatingData>
    const machine = data.machine
    return typeof machine === 'object' && machine !== null
        && typeof machine.id === 'number' && typeof machine.hostName === 'string' && typeof machine.connectionPort === 'number'
        && 'loadedWaferId' in machine && 'installedProbeCardId' in machine
        && 'loadedWaferLoadId' in data && 'session' in data && 'alignment' in data
}
