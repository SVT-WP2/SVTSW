/**
 * The times of the run of a command (#430) and of the reads of the agent's own (#430, #432). The defaults are those of
 * the tickets; the module takes `machineReadMs` from the configuration (`SVT_WP_AGENT_NEXT_MACHINE_READ_MS`), and a spec
 * gives shorter ones (the token `SVT_WP_AGENT_NEXT_COMMAND_SETTINGS`).
 */
export type SvtWpAgentNextCommandSettings = {
    /**
     * A read of the agent's own that has no reply after this long: the state says that the machine does not answer, and
     * a command that waits for it is refused (it waits at most until the read is this old).
     */
    ownReadLimitMs: number
    /** `RestartTool`: how long it waits for the `ready` of the new run of the tool. */
    restartReadyMs: number
    /** The read during a session (#432): the machine is read when the copy of the facts is older than this. */
    machineReadMs: number
    /** How often the agent looks whether the read during a session is due (#432: once a second). */
    sessionReadCheckMs: number
    /** `OpenSession` and `TakeOverSession` that open a session wait at most this long for their read of the machine. */
    sessionStartReadMs: number
}

export const SVT_WP_AGENT_NEXT_COMMAND_DEFAULT_SETTINGS: SvtWpAgentNextCommandSettings = {
    ownReadLimitMs: 30_000,
    restartReadyMs: 30_000,
    machineReadMs: 5000,
    sessionReadCheckMs: 1000,
    sessionStartReadMs: 5000,
}

/** The injection token of the settings: the pipeline module provides the defaults. */
export const SVT_WP_AGENT_NEXT_COMMAND_SETTINGS = Symbol('SVT_WP_AGENT_NEXT_COMMAND_SETTINGS')
