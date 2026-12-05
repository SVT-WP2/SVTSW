/**
 * A session of the WP agent that holds a wafer probe machine (table `WpAgentSession` of the DB agent). A session is
 * open while `closedAt` is `null`; a machine has at most one open session. Times are ISO 8601 date-times in UTC.
 */
export type EpicWpAgentSession = {
    id: number
    wpMachineId: number
    /** The owner: the user who opened the session. */
    userId: number
    /** What the owner runs, for example `Manual`. */
    process: string
    openedAt: string
    /** `null` while the session is open. */
    closedAt: string | null
    /** Enum value of `wpAgentSessionCloseReason`: `Closed`, `TakenOver` or `AgentRestart`; `null` while open. */
    closeReason: string | null
    /** The user who closed the session or took it over; `null` while open, and for a close without a user. */
    closedByUserId: number | null
}
