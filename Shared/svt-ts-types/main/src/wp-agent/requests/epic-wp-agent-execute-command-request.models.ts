/**
 * Body of `POST /api/wp-agent/machines/:wpMachineName/commands`: one command of the command list
 * (`GET .../commands`), sent to the WP agent as `ExecuteCommand`.
 */
export type EpicWpAgentExecuteCommandRequest = {
    /** The `name` of a command of the command list. */
    command: string
    /** The parameters of the command, as its `params` describe them; absent or `{}` for none. */
    params?: Record<string, unknown>
    /**
     * Names this one request in the reply and in `operation` and `lastResult` of the state; never used twice. 1 to 64
     * characters of `A-Z a-z 0-9 . _ -` ({@link EPIC_WP_AGENT_REQUEST_ID_PATTERN}); a UUID fits. Without it the BFF
     * makes a UUID. The answer gives it back, also when the command is still running (`202`).
     */
    requestId?: string
}
