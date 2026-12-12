import { SvtUserRole } from 'svt-ts-types'
import { SvtWpAgentNextKafka } from 'svt-ts-types/kafka'


/**
 * The rules of manual and exclusive sessions (#459), each one pure function, so that the agent and the mock agent cannot
 * drift. Each keeps its own texts.
 *
 * - **A manual session** is an open session whose `process` is exactly `Manual` (`DEFAULT_SESSION_PROCESS`): every client
 *   of its owner may use it, with no session id.
 * - **An exclusive session** has any other `process` (the comparison is exact, after the trimming of `OpenSession`:
 *   `manual` is exclusive). A request for it carries its `sessionId`.
 * - **A manual request** carries no `sessionId` (absent or `null`). It never passes inside an exclusive session.
 */

/** The one shared process (the default of `OpenSession`). */
export const SVT_WP_AGENT_NEXT_MANUAL_PROCESS: string = SvtWpAgentNextKafka.DEFAULT_SESSION_PROCESS

/** The largest `sessionId`: a PostgreSQL `integer`. */
export const SVT_WP_AGENT_NEXT_MAX_SESSION_ID = 2147483647

/** The role that `TakeOverSession` needs for the session of another user (for one's own, and with none open: `User`). */
export const SVT_WP_AGENT_NEXT_TAKE_OVER_OTHER_LEVEL = SvtUserRole.Expert

/** What the rules need of a session. */
export type SvtWpAgentNextSessionOwner = {
    id: number
    userId: number
    process: string
}

/** A session (or the process of a request) is manual: its process is exactly `Manual`. */
export function svtWpAgentNextIsManualProcess(process: string): boolean {
    return process === SVT_WP_AGENT_NEXT_MANUAL_PROCESS
}

/** `sessionId` of a request: its value (`null`: none), or `ok: false` for a value that is not a session id. */
export type SvtWpAgentNextSessionIdForm = { ok: true; sessionId: number | null } | { ok: false }

/**
 * `sessionId` of a request (`ExecuteCommand`, `CloseSession`, `SetLoadedWafer`, `SetInstalledProbeCard`): a JSON integer
 * from 1 to 2147483647; absent or `null` is none (a manual request). Any other value (`0`, `-1`, `1.5`, `"7"`, `true`, an
 * object) is not a session id: the caller refuses it with 400.
 */
export function svtWpAgentNextSessionIdOf(data: Record<string, unknown>): SvtWpAgentNextSessionIdForm {
    const value = data['sessionId']
    if (value === undefined || value === null) {
        return { ok: true, sessionId: null }
    }
    if (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= SVT_WP_AGENT_NEXT_MAX_SESSION_ID) {
        return { ok: true, sessionId: value }
    }
    return { ok: false }
}

/**
 * The outcome of the check `session` (#459):
 *
 * | The state has | The request has | Outcome |
 * |---|---|---|
 * | no session | anything | `none` (423: take control first) |
 * | the session of another user | anything | `otherUser` (423: held by) |
 * | the sender's manual session | no `sessionId` | `passes` |
 * | the sender's session, manual or exclusive | its id | `passes` |
 * | the sender's session, manual or exclusive | another id | `otherId` (423: that session is not the open one) |
 * | the sender's exclusive session | no `sessionId` | `needsId` (423: a request for it carries its id) |
 */
export type SvtWpAgentNextSessionCheck = 'passes' | 'none' | 'otherUser' | 'otherId' | 'needsId'

/** The table of the check `session`: the session of the state, the sender, the `sessionId` of the request. */
export function svtWpAgentNextCheckSession(
    session: Readonly<SvtWpAgentNextSessionOwner> | null,
    userId: number | null,
    sessionId: number | null,
): SvtWpAgentNextSessionCheck {
    if (!session) {
        return 'none'
    }
    if (session.userId !== userId) {
        return 'otherUser'
    }
    if (sessionId !== null) {
        return sessionId === session.id ? 'passes' : 'otherId'
    }
    return svtWpAgentNextIsManualProcess(session.process) ? 'passes' : 'needsId'
}

/**
 * What `OpenSession` and `TakeOverSession` do with the session of the state (#459):
 *
 * - `open`: no session is open: open one;
 * - `return`: the sender's manual session, and the request's process is `Manual`: the session as it is, nothing written;
 * - `own`: the sender's session in any other case (the session or the request is not `Manual`): `OpenSession` 423,
 *   `TakeOverSession` a real take-over (a new session with a new id), with the role `User`;
 * - `otherUser`: the session of another user: `OpenSession` 423, `TakeOverSession` a take-over with the role `Expert`.
 */
export type SvtWpAgentNextOpenOutcome = 'open' | 'return' | 'own' | 'otherUser'

/** The table of `OpenSession` and `TakeOverSession`: the session of the state, the sender, the process of the request. */
export function svtWpAgentNextOpenOutcome(
    session: Readonly<SvtWpAgentNextSessionOwner> | null,
    userId: number,
    process: string,
): SvtWpAgentNextOpenOutcome {
    if (!session) {
        return 'open'
    }
    if (session.userId !== userId) {
        return 'otherUser'
    }
    return svtWpAgentNextIsManualProcess(session.process) && svtWpAgentNextIsManualProcess(process) ? 'return' : 'own'
}

/**
 * The lowest role of `TakeOverSession` for the session of the state (#459, decision 6): `Expert` to take the session of
 * another user; `User` for the sender's own session and with no session open.
 */
export function svtWpAgentNextTakeOverLevel(session: Readonly<SvtWpAgentNextSessionOwner> | null, userId: number | null): SvtUserRole {
    return session && session.userId !== userId ? SVT_WP_AGENT_NEXT_TAKE_OVER_OTHER_LEVEL : SvtUserRole.User
}
