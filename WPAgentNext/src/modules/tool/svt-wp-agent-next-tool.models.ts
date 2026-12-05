/**
 * The shapes of the JSON lines of `wptool serve` (`Documentation/Tools/tool-contract.md`), the errors of the client, the
 * timings of the tool process and the texts that the state shows.
 */

/** How the tool process ended: its exit code or the signal that ended it, and when (`tool.lastExit` of the state). */
export type SvtWpAgentNextToolExit = {
    code: number | null
    signal: string | null
    at: string
}

/** The `ready` event: the first line of the tool. */
export type SvtWpAgentNextToolReady = {
    tool: string
    version: string
    contract: string
}

/** The `status` event: the connection of the tool (the WP tool keeps nothing else). */
export type SvtWpAgentNextToolStatus = {
    machine: { address: string; port: number } | null
    proberConnected: boolean
}

/** The reply to a request: an `Error` reply is a value, not an exception. */
export type SvtWpAgentNextToolReply =
    | { status: 'Success'; data: unknown }
    | { status: 'Error'; error: { code: number; message: string } }

/** The `data` of a `progress` event of the request in flight. */
export type SvtWpAgentNextToolProgress = Record<string, unknown>

export type SvtWpAgentNextToolRequestOptions = {
    /** Gets the `data` of every `progress` event of this request. */
    onProgress?: (progress: SvtWpAgentNextToolProgress) => void
}

/** Where the client writes: the agent gives a Nest `Logger`, a test its own. */
export type SvtWpAgentNextToolLogger = {
    log(message: string): void
    warn(message: string): void
    error(message: string): void
    debug(message: string): void
}

/**
 * The times of the tool process. The defaults are those of the ticket (#429); a test gives shorter ones (the token
 * `SVT_WP_AGENT_NEXT_TOOL_SETTINGS`).
 */
export type SvtWpAgentNextToolSettings = {
    /** How long the start waits for `ready` before the process is killed. */
    readyTimeoutMs: number
    /** After the `exit` event: how long the output may still run before the tool counts as ended. */
    endWaitMs: number
    /** The stop: how long the tool gets to end after `Shutdown` or the end of its input. */
    stopWaitMs: number
    /** Linux: how long the tool gets after `SIGTERM` to its process group. */
    termWaitMs: number
    /** How long the agent waits for the end after the kill, before it says that the tool could not be ended. */
    killWaitMs: number
    /** The waits before each start after an exit that the agent did not ask for; the last one repeats. */
    restartDelaysMs: readonly number[]
    /** A run of the tool at least this long starts the schedule of the restarts again. */
    stableRunMs: number
    /** The limit of one run of `describe`. */
    describeTimeoutMs: number
}

export const SVT_WP_AGENT_NEXT_TOOL_DEFAULT_SETTINGS: SvtWpAgentNextToolSettings = {
    readyTimeoutMs: 30_000,
    endWaitMs: 2_000,
    stopWaitMs: 20_000,
    termWaitMs: 10_000,
    killWaitMs: 10_000,
    restartDelaysMs: [1_000, 2_000, 5_000, 10_000, 30_000],
    stableRunMs: 60_000,
    describeTimeoutMs: 10_000,
}

/** The injection token of the settings: the tool module provides the defaults. */
export const SVT_WP_AGENT_NEXT_TOOL_SETTINGS = Symbol('SVT_WP_AGENT_NEXT_TOOL_SETTINGS')

/** The commands of the tool that the agent sends by itself or watches. */
export enum SvtWpAgentNextToolCommandName {
    Shutdown = 'Shutdown',
    Disconnect = 'Disconnect',
}

/** `<exit>` of the texts: `signal SIGKILL`, `exit code 3`. */
export function svtWpAgentNextExitText(exit: { code: number | null; signal: string | null }): string {
    return exit.signal ? `signal ${exit.signal}` : `exit code ${exit.code ?? 'unknown'}`
}

/** The texts of `connection.lastError` that the tool process sets (#429; the mock of #441 has the same). */
export const SVT_WP_AGENT_NEXT_TOOL_TEXT = {
    endedWhileConnected: (exit: string) =>
        `The tool ended while connected (${exit}): SENTIO may be left in remote mode. Connect again, or give it back on its own screen.`,
    ended: (exit: string) => `The tool ended (${exit})`,
    notStarted: (reason: string) => `The tool did not start: ${reason}`,
    connectionLost: 'The connection to the machine was lost',
} as const

const REMOTE_MODE_WARNING = /^The tool ended while connected \(.*\): SENTIO may be left in remote mode\./

/**
 * The text is the warning of `endedWhileConnected`. It stays in `connection.lastError` until a new connection clears
 * it: a later end of the tool, or a start that fails, does not replace it (the owner's answer of 2026-11-30, #447).
 */
export function svtWpAgentNextIsRemoteModeWarning(text: string | null): boolean {
    return text !== null && REMOTE_MODE_WARNING.test(text)
}

/**
 * A request that the tool did not answer: the tool is not running, it ended before the reply, or the agent stops and
 * the request was not sent. It names the command, and the exit of the tool when the tool ended.
 */
export class SvtWpAgentNextToolEndedError extends Error {

    constructor(
        readonly command: string,
        readonly exit: SvtWpAgentNextToolExit | null,
        message: string,
    ) {
        super(message)
        this.name = 'SvtWpAgentNextToolEndedError'
    }

}

/** The tool did not start: the program cannot run, it ended before `ready`, or `ready` did not come in time. */
export class SvtWpAgentNextToolStartError extends Error {

    constructor(message: string) {
        super(message)
        this.name = 'SvtWpAgentNextToolStartError'
    }

}
