import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import {
    EpicUser,
    EpicUserRole,
    EpicWpAgentCommand,
    EpicWpAgentReplyStatus,
    EpicWpAgentRequirement,
    EpicWpAgentStateMachine,
} from 'svt-ts-types'

import { SvtWpAgentNextConfig } from '../../../config'
import { SvtWpAgentNextDbReader } from '../../db'
import { SvtWpAgentNextRequestContext, SvtWpAgentNextRequestError } from '../../dispatch'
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
    level: EpicUserRole
    context: SvtWpAgentNextRequestContext
}

/** What the checks found, for the run after them. */
export type SvtWpAgentNextChecked = {
    /** The sender, from `user`: `null` for a request without `svt_userId` (until #432), or when no check of `user` ran. */
    userId: number | null
    /** The sender as the DB agent has it, from `user` (#432 checks its role), or `null`. */
    user: EpicUser | null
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

/** The header `svt_userId`: a positive integer up to 2147483647 in plain decimal form (the rule of the request log). */
const USER_ID = /^[1-9][0-9]{0,9}$/
const MAX_USER_ID = 2147483647

/** A user id of the header `svt_userId`, or `null` when the text is not one. */
export function svtWpAgentNextUserIdOf(header: string): number | null {
    return USER_ID.test(header) && Number(header) <= MAX_USER_ID ? Number(header) : null
}

function failure(status: EpicWpAgentReplyStatus, message: string): SvtWpAgentNextRequestError {
    return new SvtWpAgentNextRequestError(status, message)
}

/**
 * The requirement checks (the plan, "Requirements"): a registry with one check per key. {@link check} runs the checks of
 * a request's `requires` in their order and refuses with the first one that fails. A key without a check passes; the
 * agent says once at its start which keys are not enforced yet.
 *
 * This ticket (#430) registers `user` (a header that is there names a user that exists; a request without it passes
 * with no user, the owner's answer on #448), `toolRunning`, `idle` (it takes the operation slot), `machineRecord` (a read
 * of the DB now) and `connected`. #432 adds the permissions (`role`, and `user` for a request without the header) and
 * `session`; #431 `noOldAgent`; #433 `waferLoaded` and `aligned` ({@link register}).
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
        this.register(EpicWpAgentRequirement.ToolRunning, (_input, state) => this.checkToolRunning(state))
        this.register(EpicWpAgentRequirement.Idle, (input, _state, found) => this.takeSlot(input, found))
        this.register(EpicWpAgentRequirement.MachineRecord, (_input, _state, found) => this.readRecord(found))
        this.register(EpicWpAgentRequirement.Connected, (_input, state) => state.connection.connected
            ? null
            : failure(EpicWpAgentReplyStatus.Unavailable, TEXT.notConnected))
    }

    /** The keys that have a check, in the order of the contract. */
    get enforced(): EpicWpAgentRequirement[] {
        return Object.values(EpicWpAgentRequirement).filter((key) => this.checks.has(key))
    }

    /** Sets the check of a key; a later ticket replaces the one of an earlier one (`user` of #432). */
    register(key: EpicWpAgentRequirement, check: SvtWpAgentNextCheck): void {
        this.checks.set(key, check)
    }

    /** Once at the start, after every module registered its checks: which keys pass because they have none yet. */
    onApplicationBootstrap(): void {
        const open = Object.values(EpicWpAgentRequirement).filter((key) => !this.checks.has(key))
        if (open.length) {
            this.logger.warn(`Not enforced yet (they pass): ${open.join(', ')}; a request without svt_userId runs with no user`)
        }
    }

    /**
     * The checks of `requires`, in their order. The first that fails is thrown (a `SvtWpAgentNextRequestError`); when the
     * slot was taken by `idle`, it is freed first. Only a check that returns a promise is waited for.
     */
    async check(input: SvtWpAgentNextCheckInput, requires: readonly EpicWpAgentRequirement[]): Promise<SvtWpAgentNextChecked> {
        const found: SvtWpAgentNextChecked = { userId: null, user: null, slot: null, record: null }
        try {
            for (const key of requires) {
                const check = this.checks.get(key)
                if (!check) {
                    continue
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

    // THE CHECKS OF #430

    /**
     * `user`, until #432: a request without the header passes with no user; a header that is there must be a user id of a
     * user that the DB agent has (401), or one that was read before while the DB agent does not answer (else 503). Only
     * the read of the user returns a promise.
     */
    private checkUser(
        input: SvtWpAgentNextCheckInput,
        found: SvtWpAgentNextChecked,
    ): SvtWpAgentNextRequestError | null | Promise<SvtWpAgentNextRequestError | null> {
        const header = input.context.userId
        if (header === undefined) {
            return null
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
    private takeSlot(input: SvtWpAgentNextCheckInput, found: SvtWpAgentNextChecked): SvtWpAgentNextRequestError | null {
        const holder = this.slot.holder
        if (holder) {
            return failure(EpicWpAgentReplyStatus.Conflict, TEXT.running(holder.what, holder.since))
        }
        found.slot = this.slot.take(input.what)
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
