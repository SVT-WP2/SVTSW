import { Inject, Injectable, Logger, OnApplicationShutdown, Optional } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { EpicWpAgentStateConnection } from 'svt-ts-types'

import { SvtWpAgentNextConfig } from '../../config'
import { SvtWpAgentNextStateService } from '../state'

import { SvtWpAgentNextToolClient, SvtWpAgentNextToolClientOptions } from './svt-wp-agent-next-tool-client'
import { SVT_WP_AGENT_NEXT_WINDOWS, svtWpAgentNextToolEnv } from './svt-wp-agent-next-tool-spawn'
import {
    SVT_WP_AGENT_NEXT_TOOL_DEFAULT_SETTINGS,
    SVT_WP_AGENT_NEXT_TOOL_SETTINGS,
    SVT_WP_AGENT_NEXT_TOOL_TEXT,
    svtWpAgentNextExitText,
    svtWpAgentNextIsRemoteModeWarning,
    SvtWpAgentNextToolCommandName,
    SvtWpAgentNextToolEndedError,
    SvtWpAgentNextToolExit,
    SvtWpAgentNextToolReady,
    SvtWpAgentNextToolReply,
    SvtWpAgentNextToolRequestOptions,
    SvtWpAgentNextToolSettings,
    SvtWpAgentNextToolStatus,
} from './svt-wp-agent-next-tool.models'


/** The connection after the end of the tool or of the connection (`lastError` aside). */
const NOT_CONNECTED: EpicWpAgentStateConnection = {
    connected: false,
    address: null,
    port: null,
    since: null,
    addressChanged: false,
    lastError: null,
}

/**
 * The process of the tool, `wptool serve` (A4): it starts it, keeps it running, gives it the requests of the agent, and
 * stops it. The state shows it (`tool`, and `connection` from the tool's `status` events).
 *
 * - **The start**: `<SVT_WP_AGENT_NEXT_TOOL_COMMAND> serve [--mock] --no-log-file --log-level <level>`, no `--config`: the
 *   tool gets the address with each `Initialize` (A3). It never connects by itself, and the agent sends no `Initialize`
 *   by itself (A15).
 * - **An exit that the agent did not ask for** (any code, any signal): the requests are rejected, the state says that the
 *   tool does not run and is not connected, and the tool is started again after 1 s, 2 s, 5 s, 10 s, then every 30 s; a
 *   run of 60 s starts the schedule again.
 * - **The stop** ({@link stop}): `Shutdown` (or only the end of the input while a request runs), 20 s, then
 *   {@link terminate}: `SIGTERM` to the process group and 10 s (Linux), then the kill (`SIGKILL` to the group; on
 *   Windows `taskkill /T /F`).
 */
@Injectable()
export class SvtWpAgentNextToolProcess implements OnApplicationShutdown {

    private readonly logger = new Logger(SvtWpAgentNextToolProcess.name)
    private readonly settings: SvtWpAgentNextToolSettings
    private readonly words: string[]
    private readonly args: string[]
    private readonly testing: boolean
    private readonly readyListeners = new Set<(ready: SvtWpAgentNextToolReady, start: number) => void>()
    private readonly statusListeners = new Set<(status: SvtWpAgentNextToolStatus, after: string | null) => void>()
    private client: SvtWpAgentNextToolClient | null = null
    /** The client whose end the agent asked for (`stop`, `terminate`): no automatic start after it. */
    private endAsked: SvtWpAgentNextToolClient | null = null
    private starts = 0
    /** How many starts in a row followed an exit: the place in the schedule of the restarts. */
    private restartsInRow = 0
    private readyAt: number | null = null
    private restartTimer?: NodeJS.Timeout
    private stopped = true
    /** {@link stop} was called, and no {@link start} after it. */
    private stopAsked = false

    constructor(
        configService: ConfigService<SvtWpAgentNextConfig, true>,
        private readonly state: SvtWpAgentNextStateService,
        @Optional() @Inject(SVT_WP_AGENT_NEXT_TOOL_SETTINGS) settings?: SvtWpAgentNextToolSettings,
    ) {
        this.settings = settings ?? SVT_WP_AGENT_NEXT_TOOL_DEFAULT_SETTINGS
        this.words = configService.get('toolCommand', { infer: true })
        this.testing = configService.get('toolTesting', { infer: true })
        this.args = [
            'serve',
            ...(configService.get('toolMock', { infer: true }) ? ['--mock'] : []),
            '--no-log-file',
            '--log-level',
            configService.get('toolLogLevel', { infer: true }),
        ]
    }

    /** The tool runs and has sent `ready`. */
    get running(): boolean {
        return this.client?.isReady ?? false
    }

    /** The process id of the tool while it runs (for a test that kills it). */
    get pid(): number | undefined {
        return this.client?.hasEnded === false ? this.client.pid : undefined
    }

    /** The command of the request in flight, or `null`. */
    get busyWith(): string | null {
        return this.client?.busyWith ?? null
    }

    /** How many times the tool was started in this run of the agent. */
    get startCount(): number {
        return this.starts
    }

    /**
     * The stop of the agent has begun ({@link stop}): whoever ends the tool now (`RestartTool`, #430) must not start it
     * again, or a new run of the tool would outlive the stop.
     */
    get stopping(): boolean {
        return this.stopAsked
    }

    /**
     * Called after each start with the `ready` event and the number of the start (1 for the first). Returns the function
     * that removes the listener.
     */
    onReady(listener: (ready: SvtWpAgentNextToolReady, start: number) => void): () => void {
        this.readyListeners.add(listener)
        return () => this.readyListeners.delete(listener)
    }

    /** Called with every `status` event of the tool, after the state took it. Returns the function that removes it. */
    onStatus(listener: (status: SvtWpAgentNextToolStatus, after: string | null) => void): () => void {
        this.statusListeners.add(listener)
        return () => this.statusListeners.delete(listener)
    }

    /** Starts the tool, when it does not run already. It returns at once: the start, and every restart, run on their own. */
    start(): void {
        this.stopped = false
        this.stopAsked = false
        if (this.client && !this.client.hasEnded) {
            return
        }
        this.spawn()
    }

    /**
     * Sends one request to the tool (one at a time; see `SvtWpAgentNextToolClient.request`). Rejects with
     * `SvtWpAgentNextToolEndedError` when the tool does not run, or ends before the reply.
     */
    request(
        command: string,
        params: Record<string, unknown> = {},
        options: SvtWpAgentNextToolRequestOptions = {},
    ): Promise<SvtWpAgentNextToolReply> {
        const client = this.client
        if (!client?.isReady) {
            const exit = this.state.current.tool.lastExit
            return Promise.reject(new SvtWpAgentNextToolEndedError(command, exit, 'The tool is not running'))
        }
        return client.request(command, params, options)
    }

    /**
     * The stop of the tool at the stop of the agent, after the consumer of requests stopped. The requests that wait are
     * rejected (the one in flight is not). Then, while a request runs, only the input is closed (the tool ends after
     * it); else `Shutdown` (the tool gives the machine back) and the end of the input. After 20 s: {@link terminate}.
     * Resolves when the tool has ended, or could not be ended.
     */
    async stop(): Promise<void> {
        this.stopped = true
        this.stopAsked = true
        clearTimeout(this.restartTimer)
        const client = this.client
        if (!client || client.hasEnded) {
            return
        }
        this.endAsked = client
        client.refuseRequests((command) => `The agent stops: ${command} was not sent to the tool`)
        const busy = client.busyWith
        if (busy) {
            this.logger.log(`The tool runs ${busy}: its input is closed, so that it ends after it`)
        }
        else if (client.isReady) {
            this.logger.log('Stopping the tool: Shutdown, so that it gives the machine back')
            client.sendShutdown()
                .then((reply) => {
                    if (reply.status === 'Error') {
                        this.logger.warn(`Shutdown of the tool: ${reply.error.code} ${reply.error.message}`)
                    }
                })
                .catch(() => undefined)
        }
        client.closeInput()
        if (await client.waitForEnd(this.settings.stopWaitMs)) {
            return
        }
        this.logger.warn(`The tool did not end within ${this.settings.stopWaitMs / 1000} s`)
        await this.terminate()
    }

    /**
     * Ends the tool from the signal on: on Linux `SIGTERM` to its process group (the tool cuts its command and gives the
     * machine back) and 10 s, then `SIGKILL` to the group; on Windows the two are one, `taskkill /T /F`. The stop of the
     * agent uses it after its 20 s, and `RestartTool` (#430) as it is, followed by {@link start}. The end that it asks
     * for starts nothing by itself. Resolves when the tool has ended, or could not be ended.
     */
    async terminate(): Promise<void> {
        clearTimeout(this.restartTimer)
        const client = this.client
        if (!client || client.hasEnded) {
            return
        }
        this.endAsked = client
        if (!SVT_WP_AGENT_NEXT_WINDOWS) {
            this.logger.warn('SIGTERM to the process group of the tool, so that it gives the machine back and ends')
            client.terminate()
            if (await client.waitForEnd(this.settings.termWaitMs)) {
                return
            }
        }
        this.logger.warn(
            `The tool is killed${SVT_WP_AGENT_NEXT_WINDOWS ? '' : ` (it did not end ${this.settings.termWaitMs / 1000} s after SIGTERM)`}: `
            + 'SENTIO may be left in remote mode. Connect again, or give it back on its own screen (local mode).',
        )
        await client.kill()
        if (!(await client.waitForEnd(this.settings.killWaitMs))) {
            this.logger.error(`The tool (process ${client.pid ?? '?'}) did not end after the kill`)
        }
    }

    onApplicationShutdown(): void {
        this.stopped = true
        clearTimeout(this.restartTimer)
    }

    // THE PROCESS

    /** Starts one run of the tool; a spec gives a fake client here. */
    protected createClient(options: SvtWpAgentNextToolClientOptions): SvtWpAgentNextToolClient {
        return SvtWpAgentNextToolClient.start(options)
    }

    private spawn(): void {
        clearTimeout(this.restartTimer)
        this.starts += 1
        this.logger.log(`Starting the tool: ${[...this.words, ...this.args].join(' ')}`)
        this.state.update({ tool: { ...this.state.current.tool, restarts: this.starts - 1 } })
        let client: SvtWpAgentNextToolClient
        try {
            client = this.createClient({
                words: this.words,
                args: this.args,
                env: svtWpAgentNextToolEnv(this.testing),
                logger: this.logger,
                readyTimeoutMs: this.settings.readyTimeoutMs,
                endWaitMs: this.settings.endWaitMs,
            })
        }
        catch (error) {
            // `spawn` itself refused the command (a word it cannot pass to the system).
            const reason = error instanceof Error ? error.message : String(error)
            this.client = null
            this.ended(null, { code: null, signal: null, at: new Date().toISOString() }, reason)
            return
        }
        this.client = client
        const start = this.starts
        client.onReady((ready) => this.ready(client, ready, start))
        client.onStatus((status, after) => this.status(client, status, after))
        client.onExit((exit) => this.ended(client, exit, client.startReason()))
    }

    private ready(client: SvtWpAgentNextToolClient, ready: SvtWpAgentNextToolReady, start: number): void {
        if (client !== this.client) {
            return
        }
        this.readyAt = Date.now()
        this.logger.log(`The tool runs: ${ready.tool} ${ready.version} (tool contract ${ready.contract}), process ${client.pid ?? '?'}`)
        this.state.update({
            tool: {
                running: true,
                version: ready.version,
                startedAt: new Date(this.readyAt).toISOString(),
                restarts: start - 1,
                lastExit: this.state.current.tool.lastExit,
            },
        })
        for (const listener of [...this.readyListeners]) {
            try {
                listener(ready, start)
            }
            catch (error) {
                this.logger.error('A listener of the start of the tool failed', error instanceof Error ? error.stack : String(error))
            }
        }
    }

    /**
     * A `status` event: `connection.connected`, and `since` when it turns true. `address` and `port` are taken from the
     * event only while they are null: they say what the agent asked for (#430 sets them with `Initialize`); the simulator
     * reports `mock:0`. When the connection turns false and the event did not follow the reply of `Disconnect`, the
     * connection was lost.
     */
    private status(client: SvtWpAgentNextToolClient, status: SvtWpAgentNextToolStatus, after: string | null): void {
        if (client !== this.client) {
            return
        }
        const connection = this.state.current.connection
        if (status.proberConnected && !connection.connected) {
            this.logger.log(`The tool is connected to ${status.machine ? `${status.machine.address}:${status.machine.port}` : 'a machine'}`)
            this.state.update({
                connection: {
                    ...connection,
                    connected: true,
                    address: connection.address ?? status.machine?.address ?? null,
                    port: connection.port ?? status.machine?.port ?? null,
                    since: new Date().toISOString(),
                    lastError: null,
                },
            })
        }
        else if (!status.proberConnected && connection.connected) {
            const asked = after === SvtWpAgentNextToolCommandName.Disconnect
            if (asked) {
                this.logger.log('The tool is not connected any more (Disconnect)')
            }
            else {
                this.logger.warn(`${SVT_WP_AGENT_NEXT_TOOL_TEXT.connectionLost}${after ? ` (found by ${after})` : ''}`)
            }
            this.state.update({
                connection: { ...NOT_CONNECTED, lastError: asked ? connection.lastError : SVT_WP_AGENT_NEXT_TOOL_TEXT.connectionLost },
            })
        }
        for (const listener of [...this.statusListeners]) {
            try {
                listener(status, after)
            }
            catch (error) {
                this.logger.error('A listener of the status of the tool failed', error instanceof Error ? error.stack : String(error))
            }
        }
    }

    /**
     * The tool has ended, or did not start: the state says so, and when the agent did not ask for it, the tool is started
     * again by the schedule. `connection.lastError` says why, except that a warning that SENTIO may be left in remote mode
     * stays there until a new connection.
     */
    private ended(client: SvtWpAgentNextToolClient | null, exit: SvtWpAgentNextToolExit, startReason: string): void {
        if (client !== this.client) {
            return
        }
        const started = this.readyAt !== null
        const asked = this.stopped || (client !== null && this.endAsked === client)
        const ranMs = this.readyAt === null ? 0 : Date.now() - this.readyAt
        this.readyAt = null
        this.client = null
        const exitText = svtWpAgentNextExitText(exit)
        const wasConnected = this.state.current.connection.connected
        const clean = exit.code === 0 && exit.signal === null
        const previous = this.state.current.connection.lastError
        const fresh = !started
            ? SVT_WP_AGENT_NEXT_TOOL_TEXT.notStarted(startReason)
            : wasConnected && !clean
                ? SVT_WP_AGENT_NEXT_TOOL_TEXT.endedWhileConnected(exitText)
                : SVT_WP_AGENT_NEXT_TOOL_TEXT.ended(exitText)
        // The warning that SENTIO may be left in remote mode stays until a new connection (the owner, 2026-11-30): a
        // later end, or a start that fails, is told by the log and by `tool`.
        const lastError = !wasConnected && svtWpAgentNextIsRemoteModeWarning(previous) ? previous : fresh
        this.state.update({
            tool: { ...this.state.current.tool, running: false, lastExit: exit },
            connection: { ...NOT_CONNECTED, lastError },
        })
        const what = started ? `The tool ended (${exitText})` : SVT_WP_AGENT_NEXT_TOOL_TEXT.notStarted(startReason)
        if (asked) {
            this.logger.log(what)
            return
        }
        if (ranMs >= this.settings.stableRunMs) {
            this.restartsInRow = 0
        }
        const delays = this.settings.restartDelaysMs
        const delayMs = delays[Math.min(this.restartsInRow, delays.length - 1)]
        this.restartsInRow += 1
        this.logger.warn(`${what}: it is started again in ${delayMs / 1000} s`)
        if (wasConnected) {
            this.logger.warn(lastError)
        }
        this.restartTimer = setTimeout(() => {
            if (!this.stopped) {
                this.spawn()
            }
        }, delayMs)
    }

}
