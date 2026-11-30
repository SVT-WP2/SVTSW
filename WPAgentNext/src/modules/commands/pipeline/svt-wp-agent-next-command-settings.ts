/**
 * The times of the run of a command (#430). The defaults are those of the ticket; a spec gives shorter ones (the token
 * `SVT_WP_AGENT_NEXT_COMMAND_SETTINGS`).
 */
export type SvtWpAgentNextCommandSettings = {
    /**
     * A read of the agent's own that has no reply after this long: the state says that the machine does not answer, and
     * a command that waits for it is refused (it waits at most until the read is this old).
     */
    ownReadLimitMs: number
    /** `RestartTool`: how long it waits for the `ready` of the new run of the tool. */
    restartReadyMs: number
}

export const SVT_WP_AGENT_NEXT_COMMAND_DEFAULT_SETTINGS: SvtWpAgentNextCommandSettings = {
    ownReadLimitMs: 30_000,
    restartReadyMs: 30_000,
}

/** The injection token of the settings: the pipeline module provides the defaults. */
export const SVT_WP_AGENT_NEXT_COMMAND_SETTINGS = Symbol('SVT_WP_AGENT_NEXT_COMMAND_SETTINGS')
