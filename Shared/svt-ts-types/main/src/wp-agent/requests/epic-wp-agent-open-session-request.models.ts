/**
 * Body of `POST /api/wp-agent/machines/:wpMachineName/session`: `OpenSession`, or `TakeOverSession` with
 * `takeOver: true` (the role `Expert` or higher; the agent checks it).
 */
export type EpicWpAgentOpenSessionRequest = {
    /** What the owner runs: 1 to 50 characters after trimming, checked by the agent; `Manual` when absent. */
    process?: string
    /** Take the machine from the owner of the open session. Absent or `false`: open a session. */
    takeOver?: boolean
}
