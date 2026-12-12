import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import {
    SvtUser,
    SvtUserRole,
    EpicWpAgentCommand,
    EpicWpAgentReplyStatus,
    EpicWpAgentRequirement,
    EpicWpAgentStateMachine,
    EpicWpAgentStateSession,
    isSvtUserRoleAtLeast,
} from 'svt-ts-types'

import { svtWpAgentNextCheckSession } from '..'
import { SvtWpAgentNextConfig } from '../../../config'
import { SvtWpAgentNextDbReader } from '../../db'
import { SvtWpAgentNextRequestContext, SvtWpAgentNextRequestError, svtWpAgentNextUserIdOf } from '../../dispatch'
import { SvtWpAgentNextStateBody, SvtWpAgentNextStateService } from '../../state'
import { svtWpAgentNextExitText, SvtWpAgentNextToolProcess } from '../../tool'
import { SvtWpAgentNextUsers } from '../../users'

import { SVT_WP_AGENT_NEXT_COMMAND_TEXT as TEXT } from './svt-wp-agent-next-command-texts'
import { SvtWpAgentNextOperationSlot, SvtWpAgentNextSlotHolder } from './svt-wp-agent-next-operation-slot.service'


/** What a check knows of the request. */
export type SvtWpAgentNextCheckInput = {
    /** The message type: `ExecuteCommand`, or a session or setup message (#432, #433). */
    type: string
    /** What the request runs, as the texts name it: the command, or the message type. */
    what: string
    /** The entry of the command list (`ExecuteCommand`), or `null` for another message. */
    command: EpicWpAgentCommand | null
    /** The lowest role that may send it (the check `role`, #432). */
    level: SvtUserRole
    /**
     * The role that the check `role` asks for, when it depends on the state of that moment (`TakeOverSession`: `Expert`
     * only for the session of another user, #459); without it, {@link level}.
     */
    levelOf?: (state: Readonly<SvtWpAgentNextStateBody>, userId: number) => SvtUserRole
    /** `sessionId` of the request (#459): the session that it is for; `null` for a manual request. Only `session` reads it. */
    sessionId: number | null
    context: SvtWpAgentNextRequestContext
}

/** What the checks found, for the run after them. */
export type SvtWpAgentNextChecked = {
    /** The sender, from `user`; `null` only when no check of `user` ran. */
    userId: number | null
    /** The sender as the DB agent has it, from `user` (`role` checks it), or `null` when no check of `user` ran. */
    user: SvtUser | null
    /** The slot that `idle` took: the run frees it. */
    slot: SvtWpAgentNextSlotHolder | null
    /** The record that `machineRecord` read now: for this one request, kept nowhere else (A3). */
    record: EpicWpAgentStateMachine | null
}

/**
 * The check of one requirement key: a function of the request, the state of this moment and what the checks before it
 * found. It passes (`null`) or gives the refusal (its status, the code of that status, and a message that says what
 * to do next). A check that needs no `await` returns at once, so that nothing changes between such checks (`session`,
 * `toolRunning` and `idle` run in one step); one that reads the DB returns a promise.
 */
export type SvtWpAgentNextCheck = (
    input: SvtWpAgentNextCheckInput,
    state: Readonly<SvtWpAgentNextStateBody>,
    found: SvtWpAgentNextChecked,
) => SvtWpAgentNextRequestError | null | Promise<SvtWpAgentNextRequestError | null>

function failure(status: EpicWpAgentReplyStatus, message: string): SvtWpAgentNextRequestError {
    return new SvtWpAgentNextRequestError(status, message)
}

/**
 * The requirement checks (the plan, "Requirements"): a registry with one check per key. {@link check} runs the checks of
 * a request's `requires` in their order and refuses with the first one that fails. Every key of the contract has a check
 * (#433); a key without one never passes: the request is refused as an error of the agent (500), and the agent says so in
 * its log at its start.
 *
 * Registered here: `user` (the header `svt_userId` names a user that the DB agent has), `role` (the user is switched on
 * and has the level; #432), `session` (the sender owns the open session of the state, and the request is for it; #432,
 * #459), `toolRunning`, `idle` (it takes the operation slot), `machineRecord` (a read of the DB now), `connected` (#430),
 * `waferLoaded` (the setup of the state has a wafer with a load record) and `aligned` (the state has an alignment of the
 * current load; #433). #431
 * registers `noOldAgent` ({@link register}).
 */
@Injectable()
export class SvtWpAgentNextRequirements implements OnApplicationBootstrap {

    private readonly logger = new Logger(SvtWpAgentNextRequirements.name)
    private readonly checks = new Map<EpicWpAgentRequirement, SvtWpAgentNextCheck>()
    private readonly machineName: string

    constructor(
        configService: ConfigService<SvtWpAgentNextConfig, true>,
        private readonly state: SvtWpAgentNextStateService,
        private readonly slot: SvtWpAgentNextOperationSlot,
        @Inject(SvtWpAgentNextDbReader) private readonly reader: Pick<SvtWpAgentNextDbReader, 'readNow'>,
        @Inject(SvtWpAgentNextToolProcess) private readonly tool: Pick<SvtWpAgentNextToolProcess, 'running'>,
        @Inject(SvtWpAgentNextUsers) private readonly users: Pick<SvtWpAgentNextUsers, 'find'>,
    ) {
        this.machineName = configService.get('machineName', { infer: true })
        this.register(EpicWpAgentRequirement.User, (input, _state, found) => this.checkUser(input, found))
        this.register(EpicWpAgentRequirement.Role, (input, state, found) => this.checkRole(input, state, found))
        this.register(EpicWpAgentRequirement.Session, (input, state, found) => svtWpAgentNextSessionRefusal(
            input.what,
            state.session,
            found.userId,
            input.sessionId,
        ))
        this.register(EpicWpAgentRequirement.ToolRunning, (_input, state) => this.checkToolRunning(state))
        this.register(EpicWpAgentRequirement.Idle, (input, _state, found) => this.takeSlot(input, found))
        this.register(EpicWpAgentRequirement.MachineRecord, (_input, _state, found) => this.readRecord(found))
        this.register(EpicWpAgentRequirement.Connected, (_input, state) => state.connection.connected
            ? null
            : failure(EpicWpAgentReplyStatus.Unavailable, TEXT.notConnected))
        this.register(EpicWpAgentRequirement.WaferLoaded, (_input, state) => this.checkWaferLoaded(state))
        this.register(EpicWpAgentRequirement.Aligned, (_input, state) => state.alignment === null
            ? failure(EpicWpAgentReplyStatus.Conflict, TEXT.notAligned)
            : null)
    }

    /** The keys that have a check, in the order of the contract. */
    get enforced(): EpicWpAgentRequirement[] {
        return Object.values(EpicWpAgentRequirement).filter((key) => this.checks.has(key))
    }

    /** Sets the check of a key; a later ticket may replace the one of an earlier one. */
    register(key: EpicWpAgentRequirement, check: SvtWpAgentNextCheck): void {
        this.checks.set(key, check)
    }

    /** The keys of the contract that have no check: none in the agent (#433). */
    get missing(): EpicWpAgentRequirement[] {
        return Object.values(EpicWpAgentRequirement).filter((key) => !this.checks.has(key))
    }

    /**
     * Once at the start, after every module registered its checks: a key without a check is an error of the agent (a
     * request that needs it is refused with 500). It is logged; the agent starts anyway (A15).
     */
    onApplicationBootstrap(): void {
        const missing = this.missing
        if (missing.length) {
            this.logger.error(`These requirements have no check, so every request that needs one is refused: ${missing.join(', ')}`)
        }
    }

    /**
     * The checks of `requires`, in their order. The first that fails is thrown (a `SvtWpAgentNextRequestError`); when the
     * slot was taken by `idle`, it is freed first. Only a check that returns a promise is waited for. A key without a check
     * throws an `Error` (the dispatcher answers 500): it never passes.
     */
    async check(input: SvtWpAgentNextCheckInput, requires: readonly EpicWpAgentRequirement[]): Promise<SvtWpAgentNextChecked> {
        const found: SvtWpAgentNextChecked = { userId: null, user: null, slot: null, record: null }
        try {
            for (const key of requires) {
                const check = this.checks.get(key)
                if (!check) {
                    throw new Error(`The requirement ${key} of ${input.what} has no check`)
                }
                const result = check(input, this.state.current, found)
                const refusal = result instanceof Promise ? await result : result
                if (refusal) {
                    throw refusal
                }
            }
        }
        catch (error) {
            this.slot.free(found.slot)
            throw error
        }
        return found
    }

    /**
     * `idle` for a session message that checks the session itself before it (`CloseSession`, #432): tests and takes the
     * slot in one step, or throws the 409 of `idle`. The caller frees it.
     */
    takeIdle(what: string): SvtWpAgentNextSlotHolder {
        const found: SvtWpAgentNextChecked = { userId: null, user: null, slot: null, record: null }
        const refusal = this.takeSlot({ what }, found)
        if (refusal) {
            throw refusal
        }
        return found.slot!
    }

    // THE CHECKS

    /**
     * `user` (#430, #432): the header must be there (401), be a user id (401), and name a user that the DB agent has
     * (401), or one that was read before while the DB agent does not answer (else 503). Only the read of the user returns
     * a promise.
     */
    private checkUser(
        input: SvtWpAgentNextCheckInput,
        found: SvtWpAgentNextChecked,
    ): SvtWpAgentNextRequestError | null | Promise<SvtWpAgentNextRequestError | null> {
        const header = input.context.userId
        if (header === undefined) {
            return failure(EpicWpAgentReplyStatus.Unauthorized, TEXT.needsUser(input.type))
        }
        const id = header === null ? null : svtWpAgentNextUserIdOf(header)
        if (id === null) {
            return failure(EpicWpAgentReplyStatus.Unauthorized, TEXT.badHeader)
        }
        return this.users.find(id).then((read) => {
            switch (read.kind) {
                case 'unknown':
                    return failure(EpicWpAgentReplyStatus.Unauthorized, TEXT.unknownUser(id))
                case 'failed':
                    return failure(EpicWpAgentReplyStatus.Unavailable, TEXT.userNotChecked(id))
                case 'user':
                    found.userId = id
                    found.user = read.user
                    return null
            }
        })
    }

    /**
     * `role` (#432, A9): the user that `user` found is switched on, and its role is at least the level of what it sends
     * (`Admin` is above `Developer`: `isSvtUserRoleAtLeast`, the one order of the roles). The level is `levelOf` of the
     * state of this moment when the request has one (`TakeOverSession`, #459), else `level`.
     */
    private checkRole(
        input: SvtWpAgentNextCheckInput,
        state: Readonly<SvtWpAgentNextStateBody>,
        found: SvtWpAgentNextChecked,
    ): SvtWpAgentNextRequestError | null {
        const user = found.user
        if (!user) {
            // `user` comes before `role` in every `requires`; without it there is nobody to check.
            return failure(EpicWpAgentReplyStatus.Unauthorized, TEXT.needsUser(input.type))
        }
        if (!user.isActive) {
            return failure(EpicWpAgentReplyStatus.Forbidden, TEXT.switchedOff(user.id))
        }
        const level = input.levelOf ? input.levelOf(state, user.id) : input.level
        if (!isSvtUserRoleAtLeast(user.role, level)) {
            return failure(EpicWpAgentReplyStatus.Forbidden, TEXT.needsRole(input.what, level, user.id, String(user.role)))
        }
        return null
    }

    private checkToolRunning(state: Readonly<SvtWpAgentNextStateBody>): SvtWpAgentNextRequestError | null {
        if (this.tool.running) {
            return null
        }
        const exit = state.tool.lastExit
        return failure(
            EpicWpAgentReplyStatus.Unavailable,
            exit ? TEXT.toolNotRunningSince(svtWpAgentNextExitText(exit), exit.at) : TEXT.toolNotRunning,
        )
    }

    /** `idle`: tests and takes the slot in one step. */
    private takeSlot(input: Pick<SvtWpAgentNextCheckInput, 'what'>, found: SvtWpAgentNextChecked): SvtWpAgentNextRequestError | null {
        const holder = this.slot.holder
        if (holder) {
            return failure(EpicWpAgentReplyStatus.Conflict, TEXT.running(holder.what, holder.since))
        }
        found.slot = this.slot.take(input.what)
        return null
    }

    /**
     * `waferLoaded` (#433, A12): the setup of the state (the last read of the DB, or the agent's own last write) has a
     * wafer with a load record. Without one an alignment cannot be recorded (#427). `setup` null: the DB was never read
     * (503).
     */
    private checkWaferLoaded(state: Readonly<SvtWpAgentNextStateBody>): SvtWpAgentNextRequestError | null {
        const setup = state.setup
        if (setup === null) {
            return failure(EpicWpAgentReplyStatus.Unavailable, TEXT.setupUnknown(this.machineName))
        }
        if (setup.wafer === null) {
            return failure(EpicWpAgentReplyStatus.Conflict, TEXT.noWafer(this.machineName))
        }
        if (setup.wafer.loadId === null) {
            return failure(EpicWpAgentReplyStatus.Conflict, TEXT.noLoadRecord(this.machineName))
        }
        return null
    }

    /** `machineRecord`: a read of the DB now, not the copy of the state; the record must have an address. */
    private async readRecord(found: SvtWpAgentNextChecked): Promise<SvtWpAgentNextRequestError | null> {
        const read = await this.reader.readNow()
        switch (read.kind) {
            case 'none':
                return failure(EpicWpAgentReplyStatus.NotFound, TEXT.noRecord(this.machineName))
            case 'failed':
                // An answer of another status says itself what is wrong (`The DB agent answered <status>: <message>`).
                return failure(EpicWpAgentReplyStatus.Unavailable, read.answered ? read.reason : TEXT.dbDoesNotAnswer(read.reason))
            case 'record': {
                const { address, port } = read.machine
                if (!address.trim() || !Number.isInteger(port) || port < 1 || port > 65535) {
                    return failure(EpicWpAgentReplyStatus.Conflict, TEXT.noAddress(this.machineName))
                }
                found.record = read.machine
                return null
            }
        }
    }

}

/** The name of the owner of a session as the state has it, or `user <id>` while the agent could not read it. */
export function svtWpAgentNextOwnerName(session: Readonly<EpicWpAgentStateSession>): string {
    return session.userName ?? `user ${session.userId}`
}

/** `The machine is held by <name> (<process>) since <time>`, for a session of another user. */
export function svtWpAgentNextHeldBy(session: Readonly<EpicWpAgentStateSession>): string {
    return TEXT.heldBy(svtWpAgentNextOwnerName(session), session.process, session.openedAt)
}

/**
 * The check `session` (#432, A10; #459): the sender owns the open session, as the state has it (the last read of the DB,
 * or the last write of the agent), and the request is for it: no `sessionId` for a manual session, or the id of the
 * session (the table of `svtWpAgentNextCheckSession`). It reads nothing, so that it runs in one step with `toolRunning` and
 * `idle`; while the DB agent does not answer, the commands of an open session keep running. `CloseSession` uses it too,
 * after its own 409.
 */
export function svtWpAgentNextSessionRefusal(
    what: string,
    session: Readonly<EpicWpAgentStateSession> | null,
    userId: number | null,
    sessionId: number | null,
): SvtWpAgentNextRequestError | null {
    const outcome = svtWpAgentNextCheckSession(session, userId, sessionId)
    if (outcome === 'passes') {
        return null
    }
    if (outcome === 'none' || !session) {
        return failure(EpicWpAgentReplyStatus.Locked, TEXT.needsSession(what))
    }
    const name = svtWpAgentNextOwnerName(session)
    switch (outcome) {
        case 'otherUser':
            return failure(EpicWpAgentReplyStatus.Locked, svtWpAgentNextHeldBy(session))
        case 'otherId':
            return failure(EpicWpAgentReplyStatus.Locked, TEXT.notOpenSession(sessionId!, name, session.process, session.openedAt))
        case 'needsId':
            return failure(EpicWpAgentReplyStatus.Locked, TEXT.needsSessionId(name, session.process, session.openedAt))
    }
}
