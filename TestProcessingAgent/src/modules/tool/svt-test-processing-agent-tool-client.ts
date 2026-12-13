import { ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'

import {
    SVT_TEST_PROCESSING_AGENT_MAX_LINE_BYTES,
    SvtTestProcessingAgentLineSplitter,
    SvtTestProcessingAgentLongLine,
} from './svt-test-processing-agent-line-splitter'
import {
    killSvtTestProcessingAgentToolTree,
    signalSvtTestProcessingAgentToolGroup,
    spawnSvtTestProcessingAgentToolChild,
    svtTestProcessingAgentToolGroupAlive,
} from './svt-test-processing-agent-tool-spawn'
import {
    svtTestProcessingAgentExitText,
    SvtTestProcessingAgentToolCommandName,
    SvtTestProcessingAgentToolEndedError,
    SvtTestProcessingAgentToolExit,
    SvtTestProcessingAgentToolLogger,
    SvtTestProcessingAgentToolProgress,
    SvtTestProcessingAgentToolReady,
    SvtTestProcessingAgentToolReply,
    SvtTestProcessingAgentToolRequestOptions,
    SvtTestProcessingAgentToolStartError,
} from './svt-test-processing-agent-tool.models'


export type SvtTestProcessingAgentToolClientOptions = {
    /** The family of the tool: the mark of its lines in the log of the agent. */
    family: string
    /** The program and its first words (`SVT_TEST_PROCESSING_AGENT_TOOLS`). */
    words: readonly string[]
    /** What follows them: `serve` and its options. */
    args: readonly string[]
    /** The working directory of the tool: the output folder of the test. */
    cwd: string
    env: NodeJS.ProcessEnv
    logger: SvtTestProcessingAgentToolLogger
    /** How long the start waits for `ready`. */
    readyTimeoutMs: number
    /** After the `exit` event: how long the output may still run. */
    endWaitMs: number
    /** The profile that the `ready` event must name (`test/0.1`); without it the start fails. */
    profile: string
}

type Request = {
    id: string
    command: string
    resolve: (reply: SvtTestProcessingAgentToolReply) => void
    reject: (error: SvtTestProcessingAgentToolEndedError) => void
    onProgress?: (progress: SvtTestProcessingAgentToolProgress) => void
}

/** The tool's log level at the start of its log line (`<date> <time> <LEVEL> <logger>: <message>`). */
const LOG_LEVEL = /^\S+ \S+ (DEBUG|INFO|WARNING|ERROR|CRITICAL) /
const SHORT = 300

function short(text: string): string {
    return text.length <= SHORT ? text : `${text.slice(0, SHORT)}...`
}

function longLineText(long: SvtTestProcessingAgentLongLine): string {
    return `${long.bytes} bytes, more than ${SVT_TEST_PROCESSING_AGENT_MAX_LINE_BYTES}: ${short(long.head)}...`
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * One run of `<tool> serve` for one test (#475, D13): the child process and its JSON lines
 * (`Documentation/Tools/tool-contract.md`), the client of WPAgentNext made to serve one test. The run of a test makes
 * one for each test, and never starts it again.
 *
 * - **Reading.** The output is split at `\n` into whole lines; a line that is not a JSON object is logged and dropped,
 *   and the reader never stops because of a line. A line with `event` is an event (`ready`, `status`, `progress`); else
 *   one with `status` `Success` or `Error` is a reply. The error output is always read, line by line, into the log of
 *   the agent, marked with the family (`[Dummy] ...`) at the level of the tool's line. Every stream and the process have
 *   an `error` listener: a broken pipe never ends the agent.
 * - **The start** waits for `ready`, at most `readyTimeoutMs`, and checks that it names `profile`; without it the tool
 *   is killed and the start fails.
 * - **One request in flight**: a second one while one runs is refused. A reply with the id of the request in flight, or
 *   without an id (the tool could not read the line), is its reply; one with another id is logged and dropped. A
 *   `progress` event with its id goes to its listener; a `status` event is logged at debug. No time limit for a reply.
 * - **The abort** ({@link abort}) writes the control line at once, beside the request in flight: it gets no reply.
 * - **The end of the tool** is the end of its output (`close`), or `endWaitMs` after the `exit` event when the output
 *   does not end. Only then is the request in flight rejected: the last reply is written just before the exit, and the
 *   `exit` event can come before the last data. On Linux, what still runs of the tool's process group then is killed.
 */
export class SvtTestProcessingAgentToolClient {

    /** Resolves with the `ready` event; rejects (`SvtTestProcessingAgentToolStartError`) when the start failed. */
    readonly ready: Promise<SvtTestProcessingAgentToolReady>
    /** Resolves with the exit once the tool has ended. Never rejects. */
    readonly ended: Promise<SvtTestProcessingAgentToolExit>

    private readonly child: ChildProcess
    private readonly logger: SvtTestProcessingAgentToolLogger
    private readonly mark: string
    private readonly output: SvtTestProcessingAgentLineSplitter
    private readonly errorOutput: SvtTestProcessingAgentLineSplitter
    private inflight: Request | null = null
    private readyEvent: SvtTestProcessingAgentToolReady | null = null
    private exitEvent: SvtTestProcessingAgentToolExit | null = null
    private endOfTool: SvtTestProcessingAgentToolExit | null = null
    private startError: string | null = null
    private inputClosed = false
    private readyTimer?: NodeJS.Timeout
    private endTimer?: NodeJS.Timeout
    private resolveReady!: (ready: SvtTestProcessingAgentToolReady) => void
    private rejectReady!: (error: SvtTestProcessingAgentToolStartError) => void
    private resolveEnded!: (exit: SvtTestProcessingAgentToolExit) => void

    private constructor(private readonly options: SvtTestProcessingAgentToolClientOptions) {
        this.logger = options.logger
        this.mark = `[${options.family}]`
        this.ready = new Promise((resolve, reject) => {
            this.resolveReady = resolve
            this.rejectReady = reject
        })
        // Handled here: a start that failed is also told by the end of the tool, and a caller may never wait for it.
        this.ready.catch(() => undefined)
        this.ended = new Promise((resolve) => {
            this.resolveEnded = resolve
        })
        this.output = new SvtTestProcessingAgentLineSplitter(
            (line) => this.takeLine(line),
            (long) => this.logger.error(`${this.mark} A line of the tool that is too long, dropped: ${longLineText(long)}`),
        )
        this.errorOutput = new SvtTestProcessingAgentLineSplitter(
            (line) => this.logToolLine(line),
            (long) => this.logger.warn(`${this.mark} A line of the log of the tool that is too long, dropped: ${longLineText(long)}`),
        )
        this.child = spawnSvtTestProcessingAgentToolChild(options.words, options.args, options.cwd, options.env)
        this.listen()
        this.readyTimer = setTimeout(() => this.notReadyInTime(), options.readyTimeoutMs)
    }

    /**
     * Starts the tool. It returns at once; `ready` tells how the start went. Throws when `spawn` refuses the command at
     * once (a word that the system cannot take).
     */
    static start(options: SvtTestProcessingAgentToolClientOptions): SvtTestProcessingAgentToolClient {
        return new SvtTestProcessingAgentToolClient(options)
    }

    get pid(): number | undefined {
        return this.child.pid
    }

    /** The `ready` event came with the profile, and the tool has not ended. */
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

    /** Why the start failed (no process, no `ready` in time or without the profile, or an end before it). */
    startReason(): string {
        const exit = this.endOfTool ?? { code: null, signal: null }
        return this.startError
            ?? `it ended before it was ready (${svtTestProcessingAgentExitText(exit)}): its lines in the log of the agent `
            + `(${this.mark}) say why`
    }

    /**
     * Sends one request and resolves with its reply: `{ status: 'Success', data }` or `{ status: 'Error', error }`.
     * Rejects only with `SvtTestProcessingAgentToolEndedError`: the tool is not running (not ready, ended, its input
     * closed), a request is in flight, or the tool ends before the reply.
     */
    request(
        command: string,
        params: Record<string, unknown> = {},
        options: SvtTestProcessingAgentToolRequestOptions = {},
    ): Promise<SvtTestProcessingAgentToolReply> {
        return new Promise((resolve, reject) => {
            const refused = this.refused(command)
            if (refused) {
                reject(refused)
                return
            }
            const id = options.id ?? randomUUID()
            const request: Request = { id, command, resolve, reject, onProgress: options.onProgress }
            this.inflight = request
            this.logger.debug(`${this.mark} → ${command} ${id}`)
            this.write(`${JSON.stringify({ id, command, params })}\n`, command)
        })
    }

    /** `Shutdown`, when no request is in flight: the tool gives the setup back, replies and ends. */
    sendShutdown(): Promise<SvtTestProcessingAgentToolReply> {
        return this.request(SvtTestProcessingAgentToolCommandName.Shutdown)
    }

    /**
     * The control line `{"control": "abort", "id": <id>}`, written at once: it does not wait for the reply of the request
     * in flight, and gets no reply (rule 8 of the tool contract). Nothing happens when the input is closed.
     */
    abort(id: string): void {
        if (this.inputClosed || this.endOfTool) {
            this.logger.warn(`${this.mark} The abort of ${id} was not written: the input of the tool is closed`)
            return
        }
        this.logger.debug(`${this.mark} → abort ${id}`)
        this.write(`${JSON.stringify({ control: 'abort', id })}\n`, 'the abort')
    }

    /**
     * The end of the input. The tool runs with `--abort-at-end-of-input`: a running test is asked to stop, and the tool
     * ends after its reply, as after `Shutdown`.
     */
    closeInput(): void {
        if (this.inputClosed) {
            return
        }
        this.inputClosed = true
        try {
            this.child.stdin?.end()
        }
        catch (error) {
            const why = error instanceof Error ? error.message : String(error)
            this.logger.debug(`${this.mark} The input of the tool could not be closed: ${why}`)
        }
    }

    /** Linux: `SIGTERM` to the process group of the tool (it leaves its setup safe and ends). False on Windows. */
    terminate(): boolean {
        return signalSvtTestProcessingAgentToolGroup(this.child, 'SIGTERM')
    }

    /** Kills the tool and everything it started: `SIGKILL` to its group (Linux), `taskkill /T /F` (Windows). */
    async kill(): Promise<void> {
        if (!this.endOfTool) {
            await killSvtTestProcessingAgentToolTree(this.child)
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
        child.stdin?.on('error', (error: Error) => this.logger.warn(`${this.mark} The input of the tool: ${error.message}`))
        child.stdout?.on('error', (error: Error) => this.logger.warn(`${this.mark} The output of the tool: ${error.message}`))
        child.stderr?.on('error', (error: Error) => this.logger.warn(`${this.mark} The error output of the tool: ${error.message}`))
        child.on('error', (error: Error) => {
            if (child.pid === undefined) {
                // The program cannot run (`spawn dummytool ENOENT`): no process, no `exit` to wait for.
                this.startError = svtTestProcessingAgentCannotRun(error, this.options.words[0])
                this.finish(null)
                return
            }
            this.logger.warn(`${this.mark} The tool process: ${error.message}`)
        })
        child.on('exit', (code: number | null, signal: NodeJS.Signals | null) => {
            this.exitEvent = { code, signal, at: new Date().toISOString() }
            // The output can end later than the process (or never, when a child of the tool holds the pipe).
            this.endTimer = setTimeout(() => this.finish(null), this.options.endWaitMs)
        })
        child.on('close', (code: number | null, signal: NodeJS.Signals | null) => this.finish({ code, signal }))
    }

    private write(line: string, what: string): void {
        const stdin = this.child.stdin
        if (!stdin || this.inputClosed) {
            this.logger.warn(`${this.mark} ${what} was not written: the input of the tool is closed`)
            return
        }
        stdin.write(line, (error?: Error | null) => {
            if (error) {
                // A broken pipe: the tool is ending. The end of the tool answers a request in flight.
                this.logger.warn(`${this.mark} ${what} could not be written to the tool (${error.message})`)
            }
        })
    }

    private notReadyInTime(): void {
        if (this.readyEvent || this.endOfTool || this.startError) {
            return
        }
        const seconds = this.options.readyTimeoutMs / 1000
        this.failStart(`it sent no ready event within ${seconds} s`)
    }

    /** The start failed although the process runs: the reason, and the kill. */
    private failStart(reason: string): void {
        this.startError = reason
        clearTimeout(this.readyTimer)
        this.logger.warn(`${this.mark} The tool did not start: ${reason}. It is killed`)
        this.rejectReady(new SvtTestProcessingAgentToolStartError(reason))
        void this.kill()
    }

    /** The end of the tool: what is left of the output is read, then the request in flight is rejected. */
    private finish(closed: { code: number | null; signal: string | null } | null): void {
        if (this.endOfTool) {
            return
        }
        clearTimeout(this.readyTimer)
        clearTimeout(this.endTimer)
        this.output.end()
        this.errorOutput.end()
        const exit: SvtTestProcessingAgentToolExit = {
            code: this.exitEvent?.code ?? closed?.code ?? null,
            signal: this.exitEvent?.signal ?? closed?.signal ?? null,
            at: this.exitEvent?.at ?? new Date().toISOString(),
        }
        this.endOfTool = exit
        const ended = svtTestProcessingAgentExitText(exit)
        if (svtTestProcessingAgentToolGroupAlive(this.child)) {
            // Linux: the tool has ended, but a process that it started still runs in its group (it may hold the output,
            // and so the end came by the rule of endWaitMs). Nothing of a test may live on beside the next one.
            this.logger.warn(`${this.mark} Processes of the tool's group still run after its end (${ended}): they are killed`)
            signalSvtTestProcessingAgentToolGroup(this.child, 'SIGKILL')
        }
        const request = this.inflight
        this.inflight = null
        request?.reject(new SvtTestProcessingAgentToolEndedError(
            request.command,
            exit,
            `The tool ended before the reply to ${request.command} (${ended})`,
        ))
        if (!this.readyEvent) {
            this.rejectReady(new SvtTestProcessingAgentToolStartError(this.startReason()))
        }
        this.resolveEnded(exit)
    }

    private refused(command: string): SvtTestProcessingAgentToolEndedError | null {
        const exit = this.endOfTool
        if (exit) {
            const ended = svtTestProcessingAgentExitText(exit)
            return new SvtTestProcessingAgentToolEndedError(command, exit, `The tool is not running (it ended: ${ended})`)
        }
        if (!this.readyEvent) {
            return new SvtTestProcessingAgentToolEndedError(command, null, 'The tool is not running: it has not started')
        }
        if (this.inputClosed) {
            return new SvtTestProcessingAgentToolEndedError(command, null, 'The tool is not running: it is ending')
        }
        if (this.inflight) {
            const busy = this.inflight.command
            return new SvtTestProcessingAgentToolEndedError(command, null, `The tool runs ${busy}: ${command} was not sent`)
        }
        return null
    }

    // THE LINES

    private takeLine(line: string): void {
        try {
            this.readLine(line)
        }
        catch (error) {
            const why = error instanceof Error ? error.message : String(error)
            this.logger.error(`${this.mark} A line of the tool could not be taken, dropped (${why}): ${short(line)}`)
        }
    }

    private readLine(line: string): void {
        let message: unknown
        try {
            message = JSON.parse(line)
        }
        catch {
            this.logger.error(`${this.mark} A line of the tool that is not JSON, dropped: ${short(line)}`)
            return
        }
        if (!isRecord(message)) {
            this.logger.error(`${this.mark} A line of the tool that is not a JSON object, dropped: ${short(line)}`)
        }
        else if ('event' in message) {
            this.takeEvent(message, line)
        }
        else if (message['status'] === 'Success' || message['status'] === 'Error') {
            this.takeReply(message, line)
        }
        else {
            this.logger.error(`${this.mark} A line of the tool that is neither an event nor a reply, dropped: ${short(line)}`)
        }
    }

    private takeEvent(event: Record<string, unknown>, line: string): void {
        switch (event['event']) {
            case 'ready':
                this.takeReady(event, line)
                return
            case 'status':
                this.logger.debug(`${this.mark} status: ${short(line)}`)
                return
            case 'progress': {
                const request = this.inflight
                if (request && event['id'] === request.id && isRecord(event['data'])) {
                    try {
                        request.onProgress?.(event['data'])
                    }
                    catch (error) {
                        this.logger.error(`${this.mark} A listener of the progress of ${request.command} failed: ${
                            error instanceof Error ? error.message : String(error)}`)
                    }
                }
                else {
                    this.logger.debug(`${this.mark} A progress event of no request in flight, dropped: ${short(line)}`)
                }
                return
            }
            default:
                this.logger.warn(`${this.mark} An event of the tool that the agent does not know, dropped: ${short(line)}`)
        }
    }

    private takeReady(event: Record<string, unknown>, line: string): void {
        if (this.readyEvent) {
            this.logger.warn(`${this.mark} A second ready event of the tool, dropped: ${short(line)}`)
            return
        }
        if (this.endOfTool || this.startError) {
            // Too late: the start counts as failed and the process is killed.
            return
        }
        const text = (key: string) => typeof event[key] === 'string' ? event[key] : ''
        const profiles = Array.isArray(event['profiles'])
            ? event['profiles'].filter((profile): profile is string => typeof profile === 'string')
            : []
        if (!profiles.includes(this.options.profile)) {
            this.failStart(`its ready event does not name the profile ${this.options.profile} (it names ${
                profiles.length ? profiles.join(', ') : 'none'})`)
            return
        }
        const ready: SvtTestProcessingAgentToolReady = {
            tool: text('tool'),
            version: text('version'),
            contract: text('contract'),
            profiles,
        }
        this.readyEvent = ready
        clearTimeout(this.readyTimer)
        this.resolveReady(ready)
    }

    private takeReply(message: Record<string, unknown>, line: string): void {
        const id = message['id']
        const request = this.inflight
        if (!request || (id !== undefined && id !== null && id !== request.id)) {
            this.logger.error(`${this.mark} A reply of the tool to no request in flight, dropped: ${short(line)}`)
            return
        }
        const reply = replyOf(message)
        if (id === undefined || id === null) {
            const why = reply.status === 'Error' ? reply.error.message : 'no text'
            this.logger.error(`${this.mark} The tool could not read the request ${request.id} (${request.command}): ${why}`)
        }
        this.inflight = null
        this.logger.debug(`${this.mark} ← ${request.command} ${request.id} ${reply.status}`)
        request.resolve(reply)
    }

    /** One line of the tool's error output, at the level of its log line when it has one. */
    private logToolLine(line: string): void {
        const text = `${this.mark} ${line}`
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

}

/** Why the program of the tool cannot run, in plain words and with what to do (`spawn dummytool ENOENT` says little). */
export function svtTestProcessingAgentCannotRun(error: NodeJS.ErrnoException, program: string): string {
    switch (error.code) {
        case 'ENOENT':
            return `the program ${program} was not found: check SVT_TEST_PROCESSING_AGENT_TOOLS`
        case 'EACCES':
            return `the program ${program} may not be run (no permission): check SVT_TEST_PROCESSING_AGENT_TOOLS`
        default:
            return `the program ${program} cannot be run (${error.message}): check SVT_TEST_PROCESSING_AGENT_TOOLS`
    }
}

/** The reply of a line: `data` of a `Success` (null when it has none), `error` of an `Error` as the tool wrote it. */
function replyOf(message: Record<string, unknown>): SvtTestProcessingAgentToolReply {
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
