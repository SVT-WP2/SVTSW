import { Inject, Injectable, Logger, OnApplicationShutdown, OnModuleInit, Optional } from '@nestjs/common'

import { SvtWpAgentNextInstanceService } from '../../kafka'
import { SvtWpAgentNextStatePublisher, SvtWpAgentNextStateService } from '../../state'
import { SvtWpAgentNextToolProcess, SvtWpAgentNextToolReply } from '../../tool'

import {
    SVT_WP_AGENT_NEXT_COMMAND_DEFAULT_SETTINGS,
    SVT_WP_AGENT_NEXT_COMMAND_SETTINGS,
    SvtWpAgentNextCommandSettings,
} from './svt-wp-agent-next-command-settings'
import { SVT_WP_AGENT_NEXT_COMMAND_TEXT as TEXT } from './svt-wp-agent-next-command-texts'
import { svtWpAgentNextFactsOf } from './svt-wp-agent-next-facts'
import { SvtWpAgentNextOperationSlot } from './svt-wp-agent-next-operation-slot.service'


/**
 * The reads of the agent's own: the facts after a failed command and the check of the connection (#430), and the read of
 * the machine during a session (#432).
 */
export type SvtWpAgentNextOwnReadKind = 'facts' | 'connection' | 'session'

type OwnRead = {
    kind: SvtWpAgentNextOwnReadKind
    /** `Date.now()` when it was sent. */
    startedAt: number
    /** Resolves when it has its reply, or the tool ended. Never rejects. */
    done: Promise<void>
    timer?: NodeJS.Timeout
    /** The text that it put into `connection.lastError` after the limit, and the one it replaced. */
    noAnswer?: { text: string; replaced: string | null }
}

/** What a command learns when it waits for a read of the agent's own (step 2 of "Running a command"). */
export type SvtWpAgentNextOwnReadWait = { ok: true } | { ok: false; since: string }

/**
 * The requests that the agent sends the tool by itself (#430): `ShowStatus` to read the facts after a failed command,
 * and `ShowStatus { facts: false }`, the check of the connection (it sends nothing to SENTIO; a dead connection is closed
 * by the tool and shows as `connected: false`); and the read during a session (#432, A14), `ShowStatus`.
 *
 * - They do not hold the operation slot and do not set `operation`; none starts while the slot is held, while another
 *   one waits for its reply, nor while the instance is not active (it may keep the connection for 30 s after its
 *   consumer of requests lost the partition, and runs nothing then).
 * - A command waits for one that waits for the tool, at most until it is `ownReadLimitMs` (30 s) old ({@link waitFor}).
 * - One that has no reply after `ownReadLimitMs`: `connection.lastError` is `The machine does not answer since <time>`,
 *   until the reply comes (then the text it replaced is back).
 * - **The check of the connection** goes out at every tick of the state timer while the tool is connected and no session
 *   is open, so that the page does not say "connected" for a machine that was switched off while nobody held it.
 * - **The read during a session** (#432) takes its place while a session is open: once a second ({@link readDuringSession})
 *   the agent reads the machine when the session is open, the tool connected, nothing runs, and the copy of the facts is
 *   older than `machineReadMs` (`SVT_WP_AGENT_NEXT_MACHINE_READ_MS`). Without a session the agent never reads the
 *   machine by itself (but after a failed command). A read that failed is tried again after `machineReadMs`, not every
 *   second. A session that opens reads the machine once ({@link readAtSessionStart}).
 */
@Injectable()
export class SvtWpAgentNextOwnReads implements OnModuleInit, OnApplicationShutdown {

    private readonly logger = new Logger(SvtWpAgentNextOwnReads.name)
    private readonly settings: SvtWpAgentNextCommandSettings
    private pending: OwnRead | null = null
    private sessionTimer?: NodeJS.Timeout
    /** `Date.now()` when the last read of the machine (a full `ShowStatus`) was sent: a failed one is not repeated at once. */
    private lastFullReadAt = 0

    constructor(
        private readonly state: SvtWpAgentNextStateService,
        private readonly slot: SvtWpAgentNextOperationSlot,
        @Inject(SvtWpAgentNextToolProcess) private readonly tool: Pick<SvtWpAgentNextToolProcess, 'running' | 'request'>,
        @Inject(SvtWpAgentNextStatePublisher) private readonly publisher: Pick<SvtWpAgentNextStatePublisher, 'onTick'>,
        @Inject(SvtWpAgentNextInstanceService) private readonly instance: Pick<SvtWpAgentNextInstanceService, 'isActive'>,
        @Optional() @Inject(SVT_WP_AGENT_NEXT_COMMAND_SETTINGS) settings?: SvtWpAgentNextCommandSettings,
    ) {
        this.settings = settings ?? SVT_WP_AGENT_NEXT_COMMAND_DEFAULT_SETTINGS
    }

    /** The read that waits for its reply, if one does: its kind and when it was sent. */
    get waiting(): { kind: SvtWpAgentNextOwnReadKind; startedAt: number } | null {
        return this.pending ? { kind: this.pending.kind, startedAt: this.pending.startedAt } : null
    }

    onModuleInit(): void {
        this.publisher.onTick(() => this.checkConnection())
        this.sessionTimer = setInterval(() => this.readDuringSession(), this.settings.sessionReadCheckMs)
        this.sessionTimer.unref()
    }

    onApplicationShutdown(): void {
        clearInterval(this.sessionTimer)
        clearTimeout(this.pending?.timer)
    }

    /** The check of the connection, when the tool is connected and no session is open. Returns whether it was sent. */
    checkConnection(): boolean {
        const state = this.state.current
        if (!state.connection.connected || state.session !== null) {
            return false
        }
        return this.start('connection')
    }

    /** The read of the facts after a failed command, when the state says connected. Returns whether it was sent. */
    readFacts(): boolean {
        if (!this.state.current.connection.connected) {
            return false
        }
        return this.start('facts')
    }

    /**
     * The read during a session (#432): when a session is open, the tool connected, nothing runs, and the copy of the facts
     * (and the last read that was sent) is older than `machineReadMs`. Returns whether it was sent. The timer calls it
     * once a second.
     */
    readDuringSession(): boolean {
        const state = this.state.current
        if (state.session === null || !state.connection.connected || state.operation !== null) {
            return false
        }
        const readAt = state.facts ? Date.parse(state.facts.readAt) : 0
        if (Date.now() - Math.max(readAt, this.lastFullReadAt) < this.settings.machineReadMs) {
            return false
        }
        return this.start('session')
    }

    /**
     * The read of the machine when a session opens (#432, A14), so that the copy is true from the first moment of the
     * session: when the tool is connected, after the read that waits now (if one does), one `ShowStatus`. Resolves when
     * its facts are in the state, or after `sessionStartReadMs` (5 s) at most: a SENTIO that does not answer keeps the
     * tool waiting, and the message must not wait for it (the facts go into the state when they come). Resolves `false`
     * when nothing was read in that time; a failure of the read fails nothing.
     */
    async readAtSessionStart(): Promise<boolean> {
        if (!this.state.current.connection.connected) {
            return false
        }
        const deadline = Date.now() + this.settings.sessionStartReadMs
        const before = this.pending
        if (before && !(await this.within(before.done, deadline))) {
            return false
        }
        if (!this.start('session')) {
            return false
        }
        const read = this.pending
        return read ? this.within(read.done, deadline) : false
    }

    /**
     * For a command: waits for the read that waits for the tool, at most until it is `ownReadLimitMs` old. `ok` when
     * none waits (any more); else the time when the read was sent, for the refusal.
     */
    async waitFor(): Promise<SvtWpAgentNextOwnReadWait> {
        const read = this.pending
        if (!read) {
            return { ok: true }
        }
        const leftMs = read.startedAt + this.settings.ownReadLimitMs - Date.now()
        let timer: NodeJS.Timeout | undefined
        const limit = new Promise<false>((resolve) => {
            timer = setTimeout(() => resolve(false), Math.max(0, leftMs))
        })
        const answered = await Promise.race([read.done.then(() => true), limit])
        clearTimeout(timer)
        if (answered) {
            return { ok: true }
        }
        // The limit is reached: the state says so before the command is refused, whichever of the two timers (this
        // one and the read's own) came first.
        this.noAnswer(read)
        return { ok: false, since: new Date(read.startedAt).toISOString() }
    }

    /** Waits for `done` until `deadline` (`Date.now()`); true when it came first. */
    private async within(done: Promise<void>, deadline: number): Promise<boolean> {
        let timer: NodeJS.Timeout | undefined
        const late = new Promise<false>((resolve) => {
            timer = setTimeout(() => resolve(false), Math.max(0, deadline - Date.now()))
        })
        const result = await Promise.race([done.then(() => true), late])
        clearTimeout(timer)
        return result
    }

    private start(kind: SvtWpAgentNextOwnReadKind): boolean {
        if (!this.instance.isActive || this.slot.held || this.pending || !this.tool.running) {
            return false
        }
        const startedAt = Date.now()
        if (kind !== 'connection') {
            this.lastFullReadAt = startedAt
        }
        const reply = this.tool.request('ShowStatus', kind === 'connection' ? { facts: false } : {})
        const read: OwnRead = {
            kind,
            startedAt,
            done: reply.then(() => undefined, () => undefined),
        }
        read.timer = setTimeout(() => this.noAnswer(read), this.settings.ownReadLimitMs)
        this.pending = read
        reply
            .then((answer) => this.answered(read, answer))
            .catch((error: unknown) => this.logger.debug(`The ${kind} read of the agent got no reply: ${
                error instanceof Error ? error.message : String(error)}`))
            .finally(() => this.end(read))
        return true
    }

    private answered(read: OwnRead, reply: SvtWpAgentNextToolReply): void {
        if (reply.status === 'Error') {
            this.logger.warn(`The ${read.kind} read of the agent: ${reply.error.code} ${reply.error.message}`)
            return
        }
        const data = reply.data
        const facts = typeof data === 'object' && data !== null ? (data as Record<string, unknown>)['facts'] : undefined
        if (read.kind !== 'connection' && typeof facts === 'object' && facts !== null) {
            this.state.update({ facts: svtWpAgentNextFactsOf(facts, 'ShowStatus') })
        }
    }

    /** The read has no reply after the limit: the state says so (once), and commands are refused until it has one. */
    private noAnswer(read: OwnRead): void {
        if (this.pending !== read || read.noAnswer) {
            return
        }
        const text = TEXT.noAnswerSince(new Date(read.startedAt).toISOString())
        const connection = this.state.current.connection
        read.noAnswer = { text, replaced: connection.lastError }
        this.logger.warn(`${text} (ShowStatus${read.kind === 'connection' ? ' { facts: false }' : ''}): wait, or send RestartTool`)
        this.state.update({ connection: { ...connection, lastError: text } })
    }

    private end(read: OwnRead): void {
        clearTimeout(read.timer)
        if (this.pending === read) {
            this.pending = null
        }
        const connection = this.state.current.connection
        if (read.noAnswer?.text === connection.lastError && connection.lastError !== null) {
            this.logger.log('The machine answers again')
            this.state.update({ connection: { ...connection, lastError: read.noAnswer.replaced } })
        }
    }

}
