/**
 * The status of a reply of the WP agent (WPAgentNext, `Documentation/Kafka/svt.wp-agent-next.kafka.yaml`). Every
 * status has one `error.code`: {@link EPIC_WP_AGENT_REPLY_CODE}. `Success`, `BadRequest`, `NotFound` and
 * `UnexpectedError` are the statuses of the DB agent too; the other five are the WP agent's own.
 */
export enum EpicWpAgentReplyStatus {
    /** Done. `error` is `{ code: 0, message: '' }`. */
    Success = 'Success',
    /** The request, a parameter or an orientation is wrong (also from the tool). */
    BadRequest = 'BadRequest',
    /** No `svt_userId`, a header that is not a user id, an unknown user. */
    Unauthorized = 'Unauthorized',
    /** The user is switched off, or the role is below the level of the command. */
    Forbidden = 'Forbidden',
    /** An unknown command, or the machine has no record in the DB. */
    NotFound = 'NotFound',
    /** A command is running, a state rule of the agent is not met, or the tool refused at the machine. */
    Conflict = 'Conflict',
    /** The machine is held by another session, or the command needs a session and the sender has none. */
    Locked = 'Locked',
    /** The command failed on the machine, in the tool or in the agent. */
    UnexpectedError = 'UnexpectedError',
    /** The tool is not running, the machine is not connected or not reachable, the DB agent does not answer. */
    Unavailable = 'Unavailable',
}

/** The `error.code` of each status: `0` for `Success`, the HTTP code of its meaning for the others. */
export const EPIC_WP_AGENT_REPLY_CODE: Readonly<Record<EpicWpAgentReplyStatus, number>> = {
    [EpicWpAgentReplyStatus.Success]: 0,
    [EpicWpAgentReplyStatus.BadRequest]: 400,
    [EpicWpAgentReplyStatus.Unauthorized]: 401,
    [EpicWpAgentReplyStatus.Forbidden]: 403,
    [EpicWpAgentReplyStatus.NotFound]: 404,
    [EpicWpAgentReplyStatus.Conflict]: 409,
    [EpicWpAgentReplyStatus.Locked]: 423,
    [EpicWpAgentReplyStatus.UnexpectedError]: 500,
    [EpicWpAgentReplyStatus.Unavailable]: 503,
}
