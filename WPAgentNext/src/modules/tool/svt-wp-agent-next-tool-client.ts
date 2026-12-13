import { ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'

import {
    SVT_WP_AGENT_NEXT_MAX_LINE_BYTES,
    SvtWpAgentNextLineSplitter,
    SvtWpAgentNextLongLine,
} from './svt-wp-agent-next-line-splitter'
import {
    killSvtWpAgentNextToolTree,
    signalSvtWpAgentNextToolGroup,
    spawnSvtWpAgentNextToolChild,
    svtWpAgentNextToolGroupAlive,
} from './svt-wp-agent-next-tool-spawn'
import {
    svtWpAgentNextExitText,
    SvtWpAgentNextToolCommandName,
    SvtWpAgentNextToolEndedError,
    SvtWpAgentNextToolExit,
    SvtWpAgentNextToolLogger,
    SvtWpAgentNextToolProgress,
    SvtWpAgentNextToolReady,
    SvtWpAgentNextToolReply,
    SvtWpAgentNextToolRequestOptions,
    SvtWpAgentNextToolStartError,
    SvtWpAgentNextToolStatus,
} from './svt-wp-agent-next-tool.models'


export type SvtWpAgentNextToolClientOptions = {
    /** The program and its first words (`SVT_WP_AGENT_NEXT_TOOL_COMMAND`). */
    words: readonly string[]
    /** What follows them: `serve` and its options. */
    args: readonly string[]
    env: NodeJS.ProcessEnv
    logger: SvtWpAgentNextToolLogger
    /** How long the start waits for `ready`. */
    readyTimeoutMs: number
    /** After the `exit` event: how long the output may still run. */
    endWaitMs: number
}

type Request = {
    id: string
    command: string
    line: string
    resolve: (reply: SvtWpAgentNextToolReply) => void
    reject: (error: SvtWpAgentNextToolEndedError) => void
    onProgress?: (progress: SvtWpAgentNextToolProgress) => void
}

/** The tool's log level at the start of its log line (`<date> <time> <LEVEL> <logger>: <message>`). */
const LOG_LEVEL = /^\S+ \S+ (DEBUG|INFO|WARNING|ERROR|CRITICAL) /
const SHORT = 300

function short(text: string): string {
    return text.length <= SHORT ? text : `${text.slice(0, SHORT)}...`
}

function longLineText(long: SvtWpAgentNextLongLine): string {
    return `${long.bytes} bytes, more than ${SVT_WP_AGENT_NEXT_MAX_LINE_BYTES}: ${short(long.head)}...`
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * One run of `wptool serve`: the child process and its JSON lines (`Documentation/Tools/tool-contract.md`), with the
 * rules of the Python client (`WPTool/wptool/client.py`) in Node. `SvtWpAgentNextToolProcess` makes one for each start.
 *
 * - **Reading.** The output is split at `\n` into whole lines (`SvtWpAgentNextLineSplitter`); a line that is not a JSON
 *   object is logged and dropped, and the reader never stops because of a line. A line with `event` is an event
 *   (`ready`, `status`, `progress`); else one with `status` `Success` or `Error` is a reply. The error output is always
 *   read, line by line, into the log of the agent with the prefix `[wptool]`. A line of either longer than
 *   `SVT_WP_AGENT_NEXT_MAX_LINE_BYTES` (16 MiB) is dropped and logged with its length and its start: an error for the
 *   output, a warning for the error output. Every stream and the process have an `error` listener: a broken pipe never
 *   ends the agent.
 * - **The end of the tool** is the end of its output (`close`), or `endWaitMs` (2 s) after the `exit` event when the
 *   output does not end. Only then is the request in flight rejected: the reply of `Shutdown`, and of the last command
 *   after the input was closed, are written just before the exit, and the `exit` event can come before the last data.
 *   On Linux, what still runs of the tool's process group then (a process that it started) is killed.
 * - **The start** waits for `ready`, at most `readyTimeoutMs` (30 s); without it the process is killed.
 * - **One request in flight.** A request is written when every earlier one has been answered; callers that come early
 *   wait in order. A reply with the id of the request in flight, or without an id (the tool could not read the line),
 *   is its reply; one with another id is logged and dropped. No time limit for a reply, and no retry.
 */
export class SvtWpAgentNextToolClient {

    /** Resolves with the `ready` event; rejects (`SvtWpAgentNextToolStartError`) when the start failed. */
    readonly ready: Promise<SvtWpAgentNextToolReady>
    /** Resolves with the exit once the tool has ended. Never rejects. */
    readonly ended: Promise<SvtWpAgentNextToolExit>

    private readonly child: ChildProcess
    private readonly logger: SvtWpAgentNextToolLogger
    private readonly output: SvtWpAgentNextLineSplitter
    private readonly errorOutput: SvtWpAgentNextLineSplitter
    private readonly readyListeners = new Set<(ready: SvtWpAgentNextToolReady) => void>()
    private readonly statusListeners = new Set<(status: SvtWpAgentNextToolStatus, after: string | null) => void>()
    private readonly exitListeners = new Set<(exit: SvtWpAgentNextToolExit) => void>()
    private readonly waiting: Request[] = []
    private inflight: Request | null = null
    /** The command of the last reply that was read: a `status` event follows the reply of the request that made it. */
    private lastReplyCommand: string | null = null
    private readyEvent: SvtWpAgentNextToolReady | null = null
    private exitEvent: { code: number | null; signal: string | null; at: string } | null = null
    private endOfTool: SvtWpAgentNextToolExit | null = null
    private startError: string | null = null
    private refusal: ((command: string) => string) | null = null
    private inputClosed = false
    private readyTimer?: NodeJS.Timeout
    private endTimer?: NodeJS.Timeout
    private resolveReady!: (ready: SvtWpAgentNextToolReady) => void
    private rejectReady!: (error: SvtWpAgentNextToolStartError) => void
    private resolveEnded!: (exit: SvtWpAgentNextToolExit) => void

    private constructor(private readonly options: SvtWpAgentNextToolClientOptions) {
        this.logger = options.logger
        this.ready = new Promise((resolve, reject) => {
            this.resolveReady = resolve
            this.rejectReady = reject
        })
        // Handled here: a start that failed is also told by the end of the tool, and a caller may never wait for it.
        this.ready.catch(() => undefined)
        this.ended = new Promise((resolve) => {
            this.resolveEnded = resolve
        })
        this.output = new SvtWpAgentNextLineSplitter(
            (line) => this.takeLine(line),
            (long) => this.logger.error(`A line of the tool that is too long, dropped: ${longLineText(long)}`),
        )
        this.errorOutput = new SvtWpAgentNextLineSplitter(
            (line) => this.logToolLine(line),
            (long) => this.logger.warn(`A line of the log of the tool that is too long, dropped: ${longLineText(long)}`),
        )
        this.child = spawnSvtWpAgentNextToolChild(options.words, options.args, options.env)
        this.listen()
        this.readyTimer = setTimeout(() => this.notReadyInTime(), options.readyTimeoutMs)
    }

    /** Starts the tool. It returns at once; `ready` tells how the start went. */
    static start(options: SvtWpAgentNextToolClientOptions): SvtWpAgentNextToolClient {
        return new SvtWpAgentNextToolClient(options)
    }

    get pid(): number | undefined {
        return this.child.pid
    }

    /** The `ready` event came and the tool has not ended. */
    get isReady(): boolean {
        return this.readyEvent !== null && this.endOfTool === null
    }

    get hasEnded(): boolean {
        return this.endOfTool !== null
    }

    /** The command of the request in flight, or `null`. */
    get busyWith(): string | null {
        return this.inflight?.command ?? null
    }

    /** Why the start failed (no process, no `ready` in time, or an end before it), for the log and the state. */
    startReason(): string {
        const exit = this.endOfTool ?? { code: null, signal: null }
        return this.startError
            ?? `it ended before it was ready (${svtWpAgentNextExitText(exit)}): its lines in the log of the agent ([wptool]) say why`
    }

    /** Called once with the `ready` event. Returns the function that removes the listener. */
    onReady(listener: (ready: SvtWpAgentNextToolReady) => void): () => void {
        this.readyListeners.add(listener)
        return () => this.readyListeners.delete(listener)
    }

    /**
     * Called with every `status` event, and the command whose reply came just before it (`null` for the one after the
     * start): the tool sends the event after the reply of the request that changed its state.
     */
    onStatus(listener: (status: SvtWpAgentNextToolStatus, after: string | null) => void): () => void {
        this.statusListeners.add(listener)
        return () => this.statusListeners.delete(listener)
    }

    /** Called once when the tool has ended. Returns the function that removes the listener. */
    onExit(listener: (exit: SvtWpAgentNextToolExit) => void): () => void {
        this.exitListeners.add(listener)
        return () => this.exitListeners.delete(listener)
    }

    /**
     * Sends one request and resolves with its reply: `{ status: 'Success', data }` or `{ status: 'Error', error }`.
     * Rejects only with `SvtWpAgentNextToolEndedError`: the tool is not running (not ready, ended, its input closed, the
     * agent stops), or it ends before the reply.
     */
    request(
        command: string,
        params: Record<string, unknown> = {},
        options: SvtWpAgentNextToolRequestOptions = {},
    ): Promise<SvtWpAgentNextToolReply> {
        return this.enqueue(command, params, options, false)
    }

    /**
     * The first step of a stop: the requests that wait are rejected with `message` (the one in flight is not), and every
     * later request is refused with it. `sendShutdown` still works.
     */
    refuseRequests(message: (command: string) => string): void {
        this.refusal = message
        for (const request of this.waiting.splice(0)) {
            request.reject(new SvtWpAgentNextToolEndedError(request.command, null, message(request.command)))
        }
    }

    /** `Shutdown`, when no request is in flight: the tool gives the machine back, replies and ends. */
    sendShutdown(): Promise<SvtWpAgentNextToolReply> {
        return this.enqueue(SvtWpAgentNextToolCommandName.Shutdown, {}, {}, true)
    }

    /** The end of the input: the tool ends after the request that it runs, as after `Shutdown` (with no reply). */
    closeInput(): void {
        if (this.inputClosed) {
            return
        }
        this.inputClosed = true
        try {
            this.child.stdin?.end()
        }
        catch (error) {
            this.logger.debug(`The input of the tool could not be closed: ${error instanceof Error ? error.message : String(error)}`)
        }
    }

    /** Linux: `SIGTERM` to the process group of the tool (it cuts its command and gives the machine back). False on Windows. */
    terminate(): boolean {
        return signalSvtWpAgentNextToolGroup(this.child, 'SIGTERM')
    }

    /** Kills the tool and everything it started: `SIGKILL` to its group (Linux), `taskkill /T /F` (Windows). */
    async kill(): Promise<void> {
        if (!this.endOfTool) {
            await killSvtWpAgentNextToolTree(this.child)
        }
    }

    /** True once the tool has ended, false when it still runs after `ms`. */
    async waitForEnd(ms: number): Promise<boolean> {
        if (this.endOfTool) {
            return true
        }
        let timer: NodeJS.Timeout | undefined
        const timeout = new Promise<false>((resolve) => {
            timer = setTimeout(() => resolve(false), ms)
        })
        const ended = await Promise.race([this.ended.then(() => true), timeout])
        clearTimeout(timer)
        return ended
    }

    // THE PROCESS

    private listen(): void {
        const child = this.child
        child.stdout?.on('data', (chunk: Buffer) => this.output.push(chunk))
        child.stderr?.on('data', (chunk: Buffer) => this.errorOutput.push(chunk))
        child.stdin?.on('error', (error: Error) => this.logger.warn(`The input of the tool: ${error.message}`))
        child.stdout?.on('error', (error: Error) => this.logger.warn(`The output of the tool: ${error.message}`))
        child.stderr?.on('error', (error: Error) => this.logger.warn(`The error output of the tool: ${error.message}`))
        child.on('error', (error: Error) => {
            if (child.pid === undefined) {
                // The program cannot run (`spawn python3 ENOENT`): no process, no `exit` to wait for.
                this.startError = cannotRun(error, this.options.words[0])
                this.finish(null)
                return
            }
            this.logger.warn(`The tool process: ${error.message}`)
        })
        child.on('exit', (code: number | null, signal: NodeJS.Signals | null) => {
            this.exitEvent = { code, signal, at: new Date().toISOString() }
            // The output can end later than the process (or never, when a child of the tool holds the pipe).
            this.endTimer = setTimeout(() => this.finish(null), this.options.endWaitMs)
        })
        child.on('close', (code: number | null, signal: NodeJS.Signals | null) => this.finish({ code, signal }))
    }

    private notReadyInTime(): void {
        if (this.readyEvent || this.endOfTool) {
            return
        }
        const seconds = this.options.readyTimeoutMs / 1000
        this.startError = `it sent no ready event within ${seconds} s`
        this.logger.warn(`The tool sent no ready event within ${seconds} s: it is killed`)
        this.rejectReady(new SvtWpAgentNextToolStartError(`The tool was not ready within ${seconds} s`))
        void this.kill()
    }

    /** The end of the tool: what is left of the output is read, then every request that waits is rejected. */
    private finish(closed: { code: number | null; signal: string | null } | null): void {
        if (this.endOfTool) {
            return
        }
        clearTimeout(this.readyTimer)
        clearTimeout(this.endTimer)
        this.output.end()
        this.errorOutput.end()
        const exit: SvtWpAgentNextToolExit = {
            code: this.exitEvent?.code ?? closed?.code ?? null,
            signal: this.exitEvent?.signal ?? closed?.signal ?? null,
            at: this.exitEvent?.at ?? new Date().toISOString(),
        }
        this.endOfTool = exit
        const ended = svtWpAgentNextExitText(exit)
        if (svtWpAgentNextToolGroupAlive(this.child)) {
            // Linux: the tool has ended, but a process that it started still runs in its group (it may hold the output,
            // and so the end came by the 2 s rule). Nothing of a run may live on beside the next one.
            this.logger.warn(`Processes of the tool's group still run after its end (${ended}): they are killed`)
            signalSvtWpAgentNextToolGroup(this.child, 'SIGKILL')
        }
        const requests = [...(this.inflight ? [this.inflight] : []), ...this.waiting.splice(0)]
        this.inflight = null
        for (const request of requests) {
            request.reject(new SvtWpAgentNextToolEndedError(
                request.command,
                exit,
                `The tool ended before the reply to ${request.command} (${ended})`,
            ))
        }
        if (!this.readyEvent) {
            this.rejectReady(new SvtWpAgentNextToolStartError(`The tool did not start: ${this.startReason()}`))
        }
        this.resolveEnded(exit)
        this.notify(this.exitListeners, (listener) => listener(exit))
    }

    // THE REQUESTS

    private enqueue(
        command: string,
        params: Record<string, unknown>,
        options: SvtWpAgentNextToolRequestOptions,
        shutdown: boolean,
    ): Promise<SvtWpAgentNextToolReply> {
        return new Promise((resolve, reject) => {
            const refused = this.refused(command, shutdown)
            if (refused) {
                reject(refused)
                return
            }
            const id = randomUUID()
            const line = `${JSON.stringify({ id, command, params })}\n`
            this.waiting.push({ id, command, line, resolve, reject, onProgress: options.onProgress })
            this.next()
        })
    }

    private refused(command: string, shutdown: boolean): SvtWpAgentNextToolEndedError | null {
        const exit = this.endOfTool
        if (exit) {
            return new SvtWpAgentNextToolEndedError(command, exit, `The tool is not running (it ended: ${svtWpAgentNextExitText(exit)})`)
        }
        if (!this.readyEvent) {
            return new SvtWpAgentNextToolEndedError(command, null, 'The tool is not running: it has not started yet')
        }
        if (this.inputClosed) {
            return new SvtWpAgentNextToolEndedError(command, null, 'The tool is not running: it is ending')
        }
        if (this.refusal !== null && !shutdown) {
            return new SvtWpAgentNextToolEndedError(command, null, this.refusal(command))
        }
        if (shutdown && (this.inflight || this.waiting.length)) {
            return new SvtWpAgentNextToolEndedError(command, null, `The tool runs ${this.busyWith ?? 'a request'}: Shutdown was not sent`)
        }
        return null
    }

    /** Writes the next request once none is in flight. */
    private next(): void {
        if (this.inflight || this.endOfTool) {
            return
        }
        const request = this.waiting.shift()
        if (!request) {
            return
        }
        this.inflight = request
        this.logger.debug(`→ ${request.command} ${request.id}`)
        const stdin = this.child.stdin
        if (!stdin || this.inputClosed) {
            // Only a refusal above keeps a request out after the input closed; this is the last guard.
            this.logger.warn(`${request.command} was not written: the input of the tool is closed; it is answered when the tool ends`)
            return
        }
        stdin.write(request.line, (error?: Error | null) => {
            if (error) {
                // A broken pipe: the tool is ending. The end of the tool answers the request.
                this.logger.warn(`${request.command} could not be written to the tool (${error.message}): the end of the tool answers it`)
            }
        })
    }

    // THE LINES

    private takeLine(line: string): void {
        try {
            this.readLine(line)
        }
        catch (error) {
            const why = error instanceof Error ? error.message : String(error)
            this.logger.error(`A line of the tool could not be taken, dropped (${why}): ${short(line)}`)
        }
    }

    private readLine(line: string): void {
        let message: unknown
        try {
            message = JSON.parse(line)
        }
        catch {
            this.logger.error(`A line of the tool that is not JSON, dropped: ${short(line)}`)
            return
        }
        if (!isRecord(message)) {
            this.logger.error(`A line of the tool that is not a JSON object, dropped: ${short(line)}`)
        }
        else if ('event' in message) {
            this.takeEvent(message, line)
        }
        else if (message['status'] === 'Success' || message['status'] === 'Error') {
            this.takeReply(message, line)
        }
        else {
            this.logger.error(`A line of the tool that is neither an event nor a reply, dropped: ${short(line)}`)
        }
    }

    private takeEvent(event: Record<string, unknown>, line: string): void {
        switch (event['event']) {
            case 'ready':
                this.takeReady(event, line)
                return
            case 'status':
                this.takeStatus(event, line)
                return
            case 'progress': {
                const request = this.inflight
                if (request && event['id'] === request.id && isRecord(event['data'])) {
                    try {
                        request.onProgress?.(event['data'])
                    }
                    catch (error) {
                        this.logger.error(`A listener of the progress of ${request.command} failed: ${
                            error instanceof Error ? error.message : String(error)}`)
                    }
                }
                else {
                    this.logger.debug(`A progress event of no request in flight, dropped: ${short(line)}`)
                }
                return
            }
            default:
                this.logger.warn(`An event of the tool that the agent does not know, dropped: ${short(line)}`)
        }
    }

    private takeReady(event: Record<string, unknown>, line: string): void {
        if (this.readyEvent) {
            this.logger.warn(`A second ready event of the tool, dropped: ${short(line)}`)
            return
        }
        if (this.endOfTool || this.startError) {
            // Too late: the start counts as failed and the process is killed.
            return
        }
        const text = (key: string) => typeof event[key] === 'string' ? event[key] : ''
        const ready: SvtWpAgentNextToolReady = { tool: text('tool'), version: text('version'), contract: text('contract') }
        this.readyEvent = ready
        clearTimeout(this.readyTimer)
        this.resolveReady(ready)
        this.notify(this.readyListeners, (listener) => listener(ready))
    }

    private takeStatus(event: Record<string, unknown>, line: string): void {
        const data = event['data']
        const machine = isRecord(data) ? data['machine'] : undefined
        const validMachine = machine === null
            || (isRecord(machine) && typeof machine['address'] === 'string' && typeof machine['port'] === 'number')
        if (!isRecord(data) || typeof data['proberConnected'] !== 'boolean' || !validMachine) {
            this.logger.error(`A status event of the tool that the agent cannot read, dropped: ${short(line)}`)
            return
        }
        const status: SvtWpAgentNextToolStatus = {
            machine: isRecord(machine) ? { address: machine['address'] as string, port: machine['port'] as number } : null,
            proberConnected: data['proberConnected'],
        }
        const after = this.lastReplyCommand
        this.notify(this.statusListeners, (listener) => listener(status, after))
    }

    private takeReply(message: Record<string, unknown>, line: string): void {
        const id = message['id']
        const request = this.inflight
        if (!request || (id !== undefined && id !== null && id !== request.id)) {
            this.logger.error(`A reply of the tool to no request in flight, dropped: ${short(line)}`)
            return
        }
        const reply = replyOf(message)
        if (id === undefined || id === null) {
            const why = reply.status === 'Error' ? reply.error.message : 'no text'
            this.logger.error(`The tool could not read the request ${request.id} (${request.command}): ${why}`)
        }
        this.inflight = null
        this.lastReplyCommand = request.command
        this.logger.debug(`← ${request.command} ${request.id} ${reply.status}`)
        request.resolve(reply)
        this.next()
    }

    /** One line of the tool's error output, at the level of its log line when it has one. */
    private logToolLine(line: string): void {
        const text = `[wptool] ${line}`
        switch (LOG_LEVEL.exec(line)?.[1]) {
            case 'ERROR':
            case 'CRITICAL':
                this.logger.error(text)
                return
            case 'WARNING':
                this.logger.warn(text)
                return
            case 'DEBUG':
                this.logger.debug(text)
                return
            default:
                this.logger.log(text)
        }
    }

    private notify<T>(listeners: Set<T>, call: (listener: T) => void): void {
        for (const listener of [...listeners]) {
            try {
                call(listener)
            }
            catch (error) {
                this.logger.error(`A listener of the tool failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
            }
        }
    }

}

/** Why the program of the tool cannot run, in plain words and with what to do (`spawn python3 ENOENT` says little). */
function cannotRun(error: NodeJS.ErrnoException, program: string): string {
    switch (error.code) {
        case 'ENOENT':
            return `the program ${program} was not found: check SVT_WP_AGENT_NEXT_TOOL_COMMAND`
        case 'EACCES':
            return `the program ${program} may not be run (no permission): check SVT_WP_AGENT_NEXT_TOOL_COMMAND`
        default:
            return `the program ${program} cannot be run (${error.message}): check SVT_WP_AGENT_NEXT_TOOL_COMMAND`
    }
}

/** The reply of a line: `data` of a `Success` (null when it has none), `error` of an `Error` as the tool wrote it. */
function replyOf(message: Record<string, unknown>): SvtWpAgentNextToolReply {
    if (message['status'] === 'Success') {
        return { status: 'Success', data: message['data'] ?? null }
    }
    const error = isRecord(message['error']) ? message['error'] : {}
    return {
        status: 'Error',
        error: {
            code: typeof error['code'] === 'number' ? error['code'] : 500,
            message: typeof error['message'] === 'string' ? error['message'] : 'The tool gave no text for this error',
        },
    }
}
