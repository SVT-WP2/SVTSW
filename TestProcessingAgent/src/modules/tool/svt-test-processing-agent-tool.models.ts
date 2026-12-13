/**
 * The shapes of the JSON lines of a test tool in `serve` mode (`Documentation/Tools/tool-contract.md`, the profile
 * `test/0.1`), the errors of the client, and the waits of the agent around its tools.
 */

/** The profile of the tool contract that a test tool names in its `ready` event and in its `describe`. */
export const SVT_TEST_PROCESSING_AGENT_TEST_PROFILE = 'test/0.1'

/** How the tool process ended: its exit code or the signal that ended it, and when. */
export type SvtTestProcessingAgentToolExit = {
    code: number | null
    signal: string | null
    at: string
}

/** The `ready` event: the first line of the tool. */
export type SvtTestProcessingAgentToolReady = {
    tool: string
    version: string
    contract: string
    profiles: string[]
}

/** The reply to a request: an `Error` reply is a value, not an exception. */
export type SvtTestProcessingAgentToolReply =
    | { status: 'Success'; data: unknown }
    | { status: 'Error'; error: { code: number; message: string } }

/** The `data` of a `progress` event of the request in flight. */
export type SvtTestProcessingAgentToolProgress = Record<string, unknown>

export type SvtTestProcessingAgentToolRequestOptions = {
    /** The id of the request; the client makes one when it is not given. Each id once while the tool runs. */
    id?: string
    /** Gets the `data` of every `progress` event of this request. */
    onProgress?: (progress: SvtTestProcessingAgentToolProgress) => void
}

/** Where the client writes: the agent gives a Nest `Logger`, a test its own. */
export type SvtTestProcessingAgentToolLogger = {
    log(message: string): void
    warn(message: string): void
    error(message: string): void
    debug(message: string): void
}

/**
 * The waits of the agent around its tools (#475). The defaults are those of the ticket; a spec gives shorter ones
 * through the token {@link SVT_TEST_PROCESSING_AGENT_TOOL_SETTINGS}.
 */
export type SvtTestProcessingAgentToolSettings = {
    /** The limit of one run of `describe`. */
    describeTimeoutMs: number
    /** How long the start of `serve` waits for `ready` before the tool is killed. */
    readyTimeoutMs: number
    /** Added to `abortGraceSeconds` of the test type: the time a test gets to end after an abort. */
    abortExtraMs: number
    /** After the `exit` event: how long the output may still run before the tool counts as ended. */
    endWaitMs: number
    /** The stop of the tool: how long it gets to end after `Shutdown` or the end of its input. */
    stopWaitMs: number
    /** Linux: how long the tool gets after `SIGTERM` to its process group. */
    termWaitMs: number
    /** How long the agent waits for the end after the kill, before it says that the tool could not be ended. */
    killWaitMs: number
    /** The wait before the agent tries again to record the finish of a test. */
    dbRetryMs: number
    /** The period of the new `describe` of every tool. */
    describeRefreshMs: number
}

export const SVT_TEST_PROCESSING_AGENT_TOOL_DEFAULT_SETTINGS: Readonly<SvtTestProcessingAgentToolSettings> = {
    describeTimeoutMs: 10_000,
    readyTimeoutMs: 30_000,
    abortExtraMs: 5_000,
    endWaitMs: 2_000,
    stopWaitMs: 20_000,
    termWaitMs: 10_000,
    killWaitMs: 10_000,
    dbRetryMs: 5_000,
    describeRefreshMs: 600_000,
}

/** The injection token of the settings: the tool module provides the defaults. */
export const SVT_TEST_PROCESSING_AGENT_TOOL_SETTINGS = Symbol('SVT_TEST_PROCESSING_AGENT_TOOL_SETTINGS')

/** The commands of a tool that the agent sends. */
export enum SvtTestProcessingAgentToolCommandName {
    RunTest = 'RunTest',
    Shutdown = 'Shutdown',
}

/** `<exit>` of the texts: `signal SIGKILL`, `exit code 3`. */
export function svtTestProcessingAgentExitText(exit: { code: number | null; signal: string | null }): string {
    return exit.signal ? `signal ${exit.signal}` : `exit code ${exit.code ?? 'unknown'}`
}

/**
 * A request that the tool did not answer: the tool is not running, or it ended before the reply. It names the command,
 * and the exit of the tool when the tool ended.
 */
export class SvtTestProcessingAgentToolEndedError extends Error {

    constructor(
        readonly command: string,
        readonly exit: SvtTestProcessingAgentToolExit | null,
        message: string,
    ) {
        super(message)
        this.name = 'SvtTestProcessingAgentToolEndedError'
    }

}

/** The tool did not start: the program cannot run, it ended before `ready`, `ready` did not come in time or without the profile. */
export class SvtTestProcessingAgentToolStartError extends Error {

    constructor(message: string) {
        super(message)
        this.name = 'SvtTestProcessingAgentToolStartError'
    }

}
