import { Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import {
    SvtUser,
    SvtUserRole,
    EpicWpAgentReplyStatus,
    EpicWpAgentRequirement,
    EpicWpAgentSession,
    EpicWpAgentStateSession,
    isSvtUserRoleAtLeast,
} from 'svt-ts-types'
import { EpicKafkaReplyStatus, SvtDbAgentKafkaWpAgent, SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import { SvtWpAgentNextConfig } from '../../config'
import {
    SVT_WP_AGENT_NEXT_MESSAGE_LEVELS,
    SVT_WP_AGENT_NEXT_TAKE_OVER_OTHER_LEVEL,
    svtWpAgentNextOpenOutcome,
    svtWpAgentNextSessionIdOf,
    svtWpAgentNextTakeOverLevel,
} from '../commands'
import {
    SVT_WP_AGENT_NEXT_COMMAND_TEXT as COMMAND_TEXT,
    SvtWpAgentNextCheckInput,
    SvtWpAgentNextOperationSlot,
    SvtWpAgentNextOwnReads,
    SvtWpAgentNextRequirements,
    SvtWpAgentNextSlotHolder,
    svtWpAgentNextHeldBy,
    svtWpAgentNextOwnerName,
    svtWpAgentNextSessionRefusal,
} from '../commands/pipeline'
import { SvtWpAgentNextDbClient, SvtWpAgentNextDbReader, SvtWpAgentNextDbReply, svtWpAgentNextStateSessionOf } from '../db'
import { SvtWpAgentNextRequestContext, SvtWpAgentNextRequestError } from '../dispatch'
import { errorText, SvtWpAgentNextInstanceService } from '../kafka'
import { SvtWpAgentNextStateService } from '../state'
import { SvtWpAgentNextUsers } from '../users'

import {
    SVT_WP_AGENT_NEXT_SESSION_SETTINGS,
    SVT_WP_AGENT_NEXT_SESSION_STOP_CLOSE_MS,
    SVT_WP_AGENT_NEXT_SESSION_TEXT as TEXT,
    SvtWpAgentNextSessionSettings,
} from './svt-wp-agent-next-session-texts'


import Kafka = SvtWpAgentNextKafka
import Db = SvtDbAgentKafkaWpAgent

/** A session of the DB as the closes need it: its id and its machine. */
type SessionRef = Pick<EpicWpAgentSession, 'id' | 'wpMachineId'>

/**
 * The session of the last run (A10): a session that the DB shows open when the instance becomes active, and that this run
 * did not open, is the session of a run that ended without its clean stop (a crash), or of another instance that served
 * the machine before.
 *
 * - `done`: nothing to close (any more);
 * - `check`: the instance became active (the first time, or again after it gave the machine up): the first read that the
 *   DB agent answers says whether such a session is open. Until then the state shows no session (what it had is from
 *   before), and the three session messages answer 503 as before the first read;
 * - `closing`: one is open: the agent closes it (`AgentRestart`), again with every read until it worked. The state shows
 *   no session meanwhile, and the three session messages answer 503.
 */
type LastRun = { kind: 'done' } | { kind: 'check' } | { kind: 'closing'; session: EpicWpAgentSession }

function locked(message: string): SvtWpAgentNextRequestError {
    return new SvtWpAgentNextRequestError(EpicWpAgentReplyStatus.Locked, message)
}

/** `process` of `OpenSession` and `TakeOverSession`: a text of 1 to 50 characters after trimming; `Manual` when absent. */
export function svtWpAgentNextSessionProcessOf(data: Record<string, unknown>): string {
    const value = data['process']
    if (value === undefined || value === null) {
        return Kafka.DEFAULT_SESSION_PROCESS
    }
    const text = typeof value === 'string' ? value.trim() : ''
    if (text.length < 1 || text.length > 50) {
        throw SvtWpAgentNextRequestError.badRequest(TEXT.badProcess)
    }
    return text
}

/**
 * `sessionId` of `CloseSession`, `SetLoadedWafer` and `SetInstalledProbeCard` (#459; `ExecuteCommand` checks it in the
 * pipeline): the id of a session, or `null` for a manual request; 400 for anything else.
 */
export function svtWpAgentNextRequestSessionIdOf(data: Record<string, unknown>): number | null {
    const form = svtWpAgentNextSessionIdOf(data)
    if (!form.ok) {
        throw SvtWpAgentNextRequestError.badRequest(COMMAND_TEXT.badSessionId)
    }
    return form.sessionId
}

/**
 * The session that holds the machine (A10; #432): `OpenSession`, `CloseSession`, `TakeOverSession`, the session in the
 * state, and its close at the stop and after a crash.
 *
 * - **Manual and exclusive sessions** (#459): `Manual` is the one shared process: every client of its owner uses a manual
 *   session with no session id, and `OpenSession` returns it to a manual request. Any other process makes an exclusive
 *   session: its requests carry its `sessionId`, `OpenSession` never returns it, and a take-over of it, also by its own
 *   user, is a new session with a new id. The rules are those of `svt-wp-agent-next-session-rules.ts`, which the mock uses
 *   too.
 * - **The session in the state is what the DB says**: the last read of `GetWpMachineOperatingData`, or the last write of
 *   the agent itself (the agent is the only writer of the sessions of its machine). A write changes the state at once
 *   (one event), and the reads that crossed it are left out ({@link SvtWpAgentNextDbReader.invalidateReadsInFlight}).
 *   `userName` is the `name` of the owner from the users service, `null` while it cannot be read.
 * - **The messages** check `user` and `role` (and `TakeOverSession` `idle`) with the requirement checks of the commands,
 *   then their own table. `CloseSession` and `TakeOverSession` hold the operation slot from their last check until the
 *   DB agent has answered (no `operation` in the state): a command of the old owner meanwhile gets the 409 of `idle`.
 *   A new session (also a take-over) reads `GetWpMachineOperatingData` once (the session, the setup and the alignment of
 *   its first moment), then the machine (at most 5 s), then answers. Every write to the DB agent for a user carries the
 *   user's `svt_userId`; the agent's own closes (`AgentRestart`) carry none.
 * - **The stop** ({@link closeAtStop}) closes the open session with `AgentRestart`, waiting at most 3 s.
 * - **After a crash**: when the instance becomes active, a session of the last run that the first answered read shows is
 *   closed with `AgentRestart` (see {@link LastRun}); a session that this run opened is never closed that way.
 */
@Injectable()
export class SvtWpAgentNextSessions implements OnModuleInit {

    private readonly logger = new Logger(SvtWpAgentNextSessions.name)
    private readonly machineName: string
    private readonly settings: SvtWpAgentNextSessionSettings
    private lastRun: LastRun = { kind: 'done' }
    private lastRunClose: Promise<void> | null = null
    /** The instance gave its machine up since its last activation (standby, or not active again within 30 s). */
    private released = false
    /** The sessions that this run of the agent opened: never closed as a session of the last run. */
    private readonly openedHere = new Set<number>()
    /** The writes of the session messages that are on their way: the stop lets them end first. */
    private readonly writes = new Set<Promise<unknown>>()
    /** The users whose name is being read for the state. */
    private readonly namesAsked = new Set<number>()

    constructor(
        configService: ConfigService<SvtWpAgentNextConfig, true>,
        private readonly state: SvtWpAgentNextStateService,
        private readonly reader: SvtWpAgentNextDbReader,
        private readonly db: SvtWpAgentNextDbClient,
        private readonly users: SvtWpAgentNextUsers,
        private readonly requirements: SvtWpAgentNextRequirements,
        private readonly slot: SvtWpAgentNextOperationSlot,
        private readonly ownReads: SvtWpAgentNextOwnReads,
        private readonly instance: SvtWpAgentNextInstanceService,
        @Optional() @Inject(SVT_WP_AGENT_NEXT_SESSION_SETTINGS) settings?: SvtWpAgentNextSessionSettings,
    ) {
        this.machineName = configService.get('machineName', { infer: true })
        this.settings = settings ?? { stopCloseMs: SVT_WP_AGENT_NEXT_SESSION_STOP_CLOSE_MS }
    }

    /** True while a session of the last run is open in the DB and not closed yet. */
    get closingLastRun(): boolean {
        return this.lastRun.kind === 'closing'
    }

    onModuleInit(): void {
        this.reader.viewSessionsWith((session) => this.view(session))
        this.instance.onActive(({ first }) => {
            if (first || this.released) {
                this.lastRun = { kind: 'check' }
                // What the state has of the session is from before the instance gave the machine up: another instance may
                // have closed it, or opened its own, since. Nothing is decided on it until a read is answered.
                if (this.state.current.session !== null) {
                    this.state.update({ session: null })
                }
            }
            this.released = false
        })
        this.instance.onRelease((why) => {
            if (why !== 'stop') {
                this.released = true
            }
        })
    }

    // THE MESSAGES

    /**
     * `OpenSession { process? }`: with no session open, a new one; the sender's manual session for a `Manual` request, as
     * it is; the sender's session in any other case is 423 (wait, or take it over); another user's session is 423.
     */
    async open(data: Record<string, unknown>, context: SvtWpAgentNextRequestContext): Promise<Kafka.OpenSessionReplyMessageData> {
        const type = Kafka.MessageType.OpenSession
        const process = svtWpAgentNextSessionProcessOf(data)
        const checked = await this.requirements.check(
            this.input(type, null, context),
            [EpicWpAgentRequirement.User, EpicWpAgentRequirement.Role],
        )
        return { session: await this.openFor(checked.user!, process, false, null) }
    }

    /**
     * `TakeOverSession { process? }` (not while a command runs): with no session open, as `OpenSession`; the sender's
     * manual session for a `Manual` request, as it is; the sender's session in any other case, and another user's
     * session, is closed (`TakenOver`) and a new one opened, in one step of the DB agent. The role (#459, decision 6):
     * `Expert` for the session of another user, else `User`; it is checked against the session of the state in one step
     * with `idle`.
     */
    async takeOver(data: Record<string, unknown>, context: SvtWpAgentNextRequestContext): Promise<Kafka.TakeOverSessionReplyMessageData> {
        const type = Kafka.MessageType.TakeOverSession
        const process = svtWpAgentNextSessionProcessOf(data)
        const checked = await this.requirements.check(
            { ...this.input(type, null, context), levelOf: (state, userId) => svtWpAgentNextTakeOverLevel(state.session, userId) },
            [EpicWpAgentRequirement.User, EpicWpAgentRequirement.Role, EpicWpAgentRequirement.Idle],
        )
        return { session: await this.openFor(checked.user!, process, true, checked.slot) }
    }

    /**
     * `CloseSession { sessionId? }`: `sessionId` (400); `user`, `role`; the 503s of the DB; a session is open (else 409);
     * the table of `session` (the sender owns it, and the request is for it: no `sessionId` for a manual session, or its
     * id; else 423); `idle` (it takes the slot). Then `CloseWpAgentSession { reason: 'Closed' }` with the sender's header.
     * The reply is the closed session. The connection to the machine stays as it is.
     */
    async close(data: Record<string, unknown>, context: SvtWpAgentNextRequestContext): Promise<Kafka.CloseSessionReplyMessageData> {
        const type = Kafka.MessageType.CloseSession
        const sessionId = svtWpAgentNextRequestSessionIdOf(data)
        const checked = await this.requirements.check(
            this.input(type, sessionId, context),
            [EpicWpAgentRequirement.User, EpicWpAgentRequirement.Role],
        )
        const userId = checked.userId!
        this.refuseWhileDbUnknown()
        const session = this.sessionFor(userId, sessionId)
        // No await between the checks of the session and the slot: nothing can change in between.
        const slot = this.requirements.takeIdle(type)
        try {
            const machine = this.state.current.machine
            if (!machine) {
                throw new SvtWpAgentNextRequestError(EpicWpAgentReplyStatus.NotFound, COMMAND_TEXT.noRecord(this.machineName))
            }
            this.refuseUnlessActive()
            const reply = await this.write(
                Db.MessageType.CloseWpAgentSession,
                { wpMachineId: machine.id, sessionId: session.id, reason: 'Closed' satisfies Db.CloseReason },
                userId,
            )
            const closed = this.entityOf(reply)
            if (closed) {
                if (this.state.current.session?.id === closed.id) {
                    this.state.update({ session: null })
                }
                return { session: svtWpAgentNextStateSessionOf(closed, this.users.nameOf(closed.userId)) }
            }
            // The DB agent refused (the session is not open any more): read again, then answer by what the DB says.
            await this.readAgain()
            this.sessionFor(userId, sessionId)
            throw SvtWpAgentNextRequestError.unavailable(this.answeredText(reply))
        }
        finally {
            this.slot.free(slot)
        }
    }

    // THE STOP

    /**
     * The clean stop of the agent (A10): after the consumer of requests has stopped and before the tool and the client of
     * the DB agent stop, the open session is closed with `AgentRestart` and no header (also a session of the last run
     * that is still being closed). A session message that writes is let end first. It waits at most 3 s in all, and logs a
     * failure. Only an instance that kept the machine (`keptMachine`: it was active, or back within 30 s) closes anything.
     */
    async closeAtStop(keptMachine: boolean): Promise<void> {
        if (!keptMachine) {
            return
        }
        const deadline = Date.now() + this.settings.stopCloseMs
        await this.within(Promise.allSettled([...this.writes, this.lastRunClose]), deadline)
        const target = this.openSessionRef()
        if (!target) {
            return
        }
        this.logger.log(`The agent stops: session ${target.id} is closed (AgentRestart)`)
        const closing = this.closeAsAgent(target)
        const closed = await this.within(closing, deadline)
        if (closed === true) {
            this.lastRun = { kind: 'done' }
            if (this.state.current.session?.id === target.id) {
                this.state.update({ session: null })
            }
        }
        else if (closed === null) {
            const seconds = this.settings.stopCloseMs / 1000
            this.logger.warn(`Session ${target.id} was not closed: the DB agent did not answer within ${seconds} s`)
        }
    }

    // THE CHECKS OF THE DB (also for the setup messages, #433)

    /**
     * The 503s of the session messages, after `user` and `role`: the session of the last run is being closed; the machine
     * was never read from the DB, no read was answered since the instance became active again after it gave the machine
     * up (`check`), or the DB agent does not answer (the state's session may be old: nothing is decided on it). The setup
     * messages (#433) use them too.
     */
    refuseWhileDbUnknown(): void {
        if (this.lastRun.kind === 'closing') {
            throw SvtWpAgentNextRequestError.unavailable(TEXT.closingLastRun)
        }
        const state = this.state.current
        if (this.lastRun.kind === 'done' && this.state.dbEverRead && state.db.ok) {
            return
        }
        const failure = this.reader.lastFailure
        throw SvtWpAgentNextRequestError.unavailable(failure?.answered
            ? failure.reason
            : COMMAND_TEXT.dbDoesNotAnswer(failure?.reason ?? state.db.lastError ?? TEXT.notReadYet))
    }

    /** 404 while the last read of the DB found no record of the machine (the session and setup messages). */
    refuseWithoutRecord(): void {
        if (this.state.current.machine === null) {
            throw new SvtWpAgentNextRequestError(EpicWpAgentReplyStatus.NotFound, COMMAND_TEXT.noRecord(this.machineName))
        }
    }

    // OPEN AND TAKE OVER

    /**
     * The table of `OpenSession` (`mayTakeOver` false) and `TakeOverSession` (true): the 503s and the 404 of the DB, then
     * by the session of the state (`svtWpAgentNextOpenOutcome`, #459): with none, one is opened; the sender's manual
     * session for a `Manual` request is returned as it is; the sender's session in any other case is 423 (`OpenSession`)
     * or taken over (`TakeOverSession`); another user's is 423, or taken over with the role `Expert`. When the DB agent
     * refuses because a session was opened in the same moment, the data is read again and the table answers once more;
     * when that second look finds the session of another user, `Expert` is checked again before anything is written. The
     * slot of `TakeOverSession` is freed when the DB part is done, before the read of the machine.
     */
    private async openFor(
        user: SvtUser,
        process: string,
        mayTakeOver: boolean,
        slot: SvtWpAgentNextSlotHolder | null,
    ): Promise<EpicWpAgentStateSession> {
        const userId = user.id
        let opened: EpicWpAgentSession | null = null
        try {
            this.refuseWhileDbUnknown()
            this.refuseWithoutRecord()
            for (let attempt = 1; !opened; attempt += 1) {
                const session = this.state.current.session
                const outcome = svtWpAgentNextOpenOutcome(session, userId, process)
                if (session && outcome === 'return') {
                    return { ...session }
                }
                if (session && !mayTakeOver) {
                    throw locked(outcome === 'own'
                        ? TEXT.ownSessionHeld(svtWpAgentNextOwnerName(session), session.process, session.openedAt)
                        : svtWpAgentNextHeldBy(session))
                }
                if (outcome === 'otherUser' && !isSvtUserRoleAtLeast(user.role, SVT_WP_AGENT_NEXT_TAKE_OVER_OTHER_LEVEL)) {
                    // The role belongs to the session that is replaced: a second look may find another user's.
                    throw new SvtWpAgentNextRequestError(
                        EpicWpAgentReplyStatus.Forbidden,
                        COMMAND_TEXT.needsRole(
                            Kafka.MessageType.TakeOverSession,
                            SVT_WP_AGENT_NEXT_TAKE_OVER_OTHER_LEVEL,
                            userId,
                            String(user.role),
                        ),
                    )
                }
                const machine = this.state.current.machine
                if (!machine) {
                    throw new SvtWpAgentNextRequestError(EpicWpAgentReplyStatus.NotFound, COMMAND_TEXT.noRecord(this.machineName))
                }
                this.refuseUnlessActive()
                const data: Db.OpenWpAgentSessionMessageData = { wpMachineId: machine.id, process, ...(session ? { takeOver: true } : {}) }
                const reply = await this.write(Db.MessageType.OpenWpAgentSession, data, userId)
                opened = this.entityOf(reply)
                if (!opened) {
                    if (attempt >= 2) {
                        throw SvtWpAgentNextRequestError.unavailable(this.answeredText(reply))
                    }
                    await this.readAgain()
                    this.refuseWhileDbUnknown()
                    this.refuseWithoutRecord()
                }
            }
            this.openedHere.add(opened.id)
            this.logger.log(`Session ${opened.id} of user ${userId} is open, process ${opened.process} `
                + `(${mayTakeOver ? 'TakeOverSession' : 'OpenSession'})`)
            this.state.update({ session: this.stateSessionOf(opened) })
            // The session, the setup and the alignment of the first moment of the session: until now anybody could change
            // the setup, and the copy can be one period old. A failure leaves it to the periodic read.
            await this.reader.readNow()
        }
        finally {
            this.slot.free(slot)
        }
        // The copy of the machine facts is true from the first moment of the session (A14); at most 5 s.
        await this.ownReads.readAtSessionStart()
        return this.stateSessionOf(opened)
    }

    // THE SESSION IN THE STATE

    /** What the state shows of the session of a read (the view of {@link SvtWpAgentNextDbReader}). */
    private view(session: EpicWpAgentSession | null): EpicWpAgentStateSession | null {
        if (this.lastRun.kind !== 'done') {
            if (session !== null && !this.openedHere.has(session.id)) {
                this.closeLastRun(session)
                return null
            }
            this.lastRun = { kind: 'done' }
        }
        return session === null ? null : this.stateSessionOf(session)
    }

    /** The session in the shape of the state, with the name of the owner (read when it is not known yet). */
    private stateSessionOf(session: EpicWpAgentSession): EpicWpAgentStateSession {
        const name = this.users.nameOf(session.userId)
        if (name === null) {
            this.askName(session.userId)
        }
        return svtWpAgentNextStateSessionOf(session, name)
    }

    /** Reads a user whose name the state has not got; the name goes into the state when the session is still theirs. */
    private askName(userId: number): void {
        if (this.namesAsked.has(userId)) {
            return
        }
        this.namesAsked.add(userId)
        this.users.find(userId)
            .then((read) => {
                const session = this.state.current.session
                if (read.kind === 'user' && session?.userId === userId && session.userName === null) {
                    this.state.update({ session: { ...session, userName: read.user.name } })
                }
            })
            .catch((error: unknown) => this.logger.warn(`The name of user ${userId} was not read: ${errorText(error)}`))
            .finally(() => this.namesAsked.delete(userId))
    }

    // THE CLOSES OF THE AGENT

    private closeLastRun(session: EpicWpAgentSession): void {
        if (this.lastRun.kind !== 'closing' || this.lastRun.session.id !== session.id) {
            this.logger.warn(`Session ${session.id} of user ${session.userId} is open from the last run of the agent: it is closed `
                + '(AgentRestart)')
        }
        this.lastRun = { kind: 'closing', session }
        if (this.lastRunClose) {
            return
        }
        this.lastRunClose = this.closeAsAgent(session)
            .then((closed) => {
                const lastRun = this.lastRun
                if (closed && lastRun.kind === 'closing' && lastRun.session.id === session.id) {
                    this.lastRun = { kind: 'done' }
                }
            })
            .finally(() => {
                this.lastRunClose = null
            })
    }

    /** `CloseWpAgentSession { reason: 'AgentRestart' }` with no header: the agent's own close. True when it worked. */
    private async closeAsAgent(session: SessionRef): Promise<boolean> {
        try {
            const reply = await this.write(
                Db.MessageType.CloseWpAgentSession,
                { wpMachineId: session.wpMachineId, sessionId: session.id, reason: 'AgentRestart' satisfies Db.CloseReason },
                undefined,
            )
            if (reply.status === EpicKafkaReplyStatus.Success) {
                this.logger.log(`Session ${session.id} is closed (AgentRestart)`)
                return true
            }
            this.logger.warn(`Session ${session.id} was not closed: ${this.answeredText(reply)}`)
        }
        catch (error) {
            this.logger.warn(`Session ${session.id} was not closed: ${errorText(error)}`)
        }
        return false
    }

    /** The open session that the agent closes at its stop: the one of the state, or the one of the last run. */
    private openSessionRef(): SessionRef | null {
        if (this.lastRun.kind === 'closing') {
            return this.lastRun.session
        }
        const session = this.state.current.session
        const machine = this.state.current.machine
        return session && machine ? { id: session.id, wpMachineId: machine.id } : null
    }

    // THE CHECKS AND THE WRITES

    private input(
        type: keyof typeof SVT_WP_AGENT_NEXT_MESSAGE_LEVELS,
        sessionId: number | null,
        context: SvtWpAgentNextRequestContext,
    ): SvtWpAgentNextCheckInput {
        const level: SvtUserRole = SVT_WP_AGENT_NEXT_MESSAGE_LEVELS[type]
        return { type, what: type, command: null, level, sessionId, context }
    }

    /** #431: the instance may have lost its partition while the checks waited; it writes nothing then. */
    private refuseUnlessActive(): void {
        if (!this.instance.isActive) {
            throw SvtWpAgentNextRequestError.unavailable(COMMAND_TEXT.notActive(this.machineName))
        }
    }

    /**
     * The open session of the state, when the request of `CloseSession` is for it: else 409 (none is open) or the 423 of
     * the check `session` (another user's; another id; the sender's exclusive session and no `sessionId`).
     */
    private sessionFor(userId: number, sessionId: number | null): EpicWpAgentStateSession {
        const session = this.state.current.session
        if (!session) {
            throw new SvtWpAgentNextRequestError(EpicWpAgentReplyStatus.Conflict, TEXT.noSessionOpen)
        }
        const refusal = svtWpAgentNextSessionRefusal(Kafka.MessageType.CloseSession, session, userId, sessionId)
        if (refusal) {
            throw refusal
        }
        return session
    }

    /**
     * A write of a session to the DB agent, with the header of the user it is for (none for the agent's own close). The
     * reads that cross it are left out of the state. No reply: 503 `The DB agent does not answer: <reason>`.
     */
    private async write(type: string, data: Record<string, unknown>, userId: number | undefined): Promise<SvtWpAgentNextDbReply> {
        this.reader.invalidateReadsInFlight()
        const writing = this.db.request(type, data, userId === undefined ? {} : { userId })
        const settled = writing.then(() => undefined, () => undefined)
        this.writes.add(settled)
        try {
            return await writing
        }
        catch (error) {
            throw SvtWpAgentNextRequestError.unavailable(COMMAND_TEXT.dbDoesNotAnswer(errorText(error)))
        }
        finally {
            this.reader.invalidateReadsInFlight()
            this.writes.delete(settled)
        }
    }

    /** The session of a `Success` of the DB agent, or `null` for any other answer. */
    private entityOf(reply: SvtWpAgentNextDbReply): EpicWpAgentSession | null {
        const entity = (reply.data as { entity?: EpicWpAgentSession } | null | undefined)?.entity
        return reply.status === EpicKafkaReplyStatus.Success && typeof entity?.id === 'number' ? entity : null
    }

    /** `The DB agent answered <status>: <message>`, for an answer that the agent did not expect. */
    private answeredText(reply: SvtWpAgentNextDbReply): string {
        const message = reply.error?.message ? `: ${reply.error.message}` : ''
        return `The DB agent answered ${String(reply.status)}${message}`
    }

    /** A read of the DB now, after a refusal of the DB agent; 503 when it fails. */
    private async readAgain(): Promise<void> {
        const read = await this.reader.readNow()
        if (read.kind === 'failed') {
            throw SvtWpAgentNextRequestError.unavailable(read.answered ? read.reason : COMMAND_TEXT.dbDoesNotAnswer(read.reason))
        }
    }

    /** Waits for `promise` until `deadline` (`Date.now()`): its value, or `null` when the time ran out first. */
    private async within<T>(promise: Promise<T>, deadline: number): Promise<T | null> {
        let timer: NodeJS.Timeout | undefined
        const late = new Promise<null>((resolve) => {
            timer = setTimeout(() => resolve(null), Math.max(0, deadline - Date.now()))
        })
        try {
            return await Promise.race([promise, late])
        }
        finally {
            clearTimeout(timer)
        }
    }

}
