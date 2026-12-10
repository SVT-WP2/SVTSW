/**
 * The texts of the session messages (#432) that the texts of the commands do not have, word for word as the ticket gives
 * them where it does; the mock agent (#441) has the same ones. Every refusal says what to do next.
 */
export const SVT_WP_AGENT_NEXT_SESSION_TEXT = {
    badProcess: 'process must be a text of 1 to 50 characters',
    noSessionOpen: 'No session is open',
    /** `OpenSession` while the sender's own session is open, and it or the request is not `Manual` (#459). */
    ownSessionHeld: (name: string, process: string, since: string) =>
        `The machine is held by ${name} (${process}) since ${since}: wait until that session is closed, or take it over (TakeOverSession)`,
    closingLastRun: 'The agent is closing the session of its last run: try again',
    /** The reason of `The DB agent does not answer: <reason>` before the first read of the DB. */
    notReadYet: 'the machine was not read from the DB yet',
} as const

/** How the agent's own close of a session is given up at its stop (#432, A10): it waits at most this long. */
export const SVT_WP_AGENT_NEXT_SESSION_STOP_CLOSE_MS = 3000

/** The times of the sessions; a spec gives shorter ones (the token `SVT_WP_AGENT_NEXT_SESSION_SETTINGS`). */
export type SvtWpAgentNextSessionSettings = {
    /** The stop of the agent waits at most this long for the close of the open session (`AgentRestart`). */
    stopCloseMs: number
}

export const SVT_WP_AGENT_NEXT_SESSION_SETTINGS = Symbol('SVT_WP_AGENT_NEXT_SESSION_SETTINGS')
