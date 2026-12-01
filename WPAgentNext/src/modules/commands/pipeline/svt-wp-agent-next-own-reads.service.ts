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


/** The two reads of the agent's own of this ticket: the facts after a failed command, and the check of the connection. */
export type SvtWpAgentNextOwnReadKind = 'facts' | 'connection'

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
 * by the tool and shows as `connected: false`). #432 adds the read during a session.
 *
 * - They do not hold the operation slot and do not set `operation`; none starts while the slot is held, while another
 *   one waits for its reply, nor while the instance is not active (it may keep the connection for 30 s after its
 *   consumer of requests lost the partition, and runs nothing then).
 * - A command waits for one that waits for the tool, at most until it is `ownReadLimitMs` (30 s) old ({@link waitFor}).
 * - One that has no reply after `ownReadLimitMs`: `connection.lastError` is `The machine does not answer since <time>`,
 *   until the reply comes (then the text it replaced is back).
 * - **The check of the connection** goes out at every tick of the state timer while the tool is connected and no session
 *   is open (until #432: always while connected), so that the page does not say "connected" for a machine that was
 *   switched off while nobody held it.
 */
@Injectable()
export class SvtWpAgentNextOwnReads implements OnModuleInit, OnApplicationShutdown {

    private readonly logger = new Logger(SvtWpAgentNextOwnReads.name)
    private readonly settings: SvtWpAgentNextCommandSettings
    private pending: OwnRead | null = null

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
    }

    onApplicationShutdown(): void {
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

    private start(kind: SvtWpAgentNextOwnReadKind): boolean {
        if (!this.instance.isActive || this.slot.held || this.pending || !this.tool.running) {
            return false
        }
        const startedAt = Date.now()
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
        if (read.kind === 'facts' && typeof facts === 'object' && facts !== null) {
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
