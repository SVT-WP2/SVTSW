/**
 * The status of a reply of the Supervisor (SVTSupervisor, `Documentation/Kafka/svt.supervisor.kafka.yaml`). Every
 * status has one `error.code`: {@link EPIC_SUPERVISOR_REPLY_CODE}. The list is the one of the agent of a test setup
 * (`EpicTestProcessingReplyStatus`), in an enum of this service.
 */
export enum EpicSupervisorReplyStatus {
    /** Done. `error` is `{ code: 0, message: '' }`. A `RunTests` or `CancelTests` that changed nothing is a `Success` too. */
    Success = 'Success',
    /** The request is wrong: an unknown type, `data` that is not an object, a wrong or an unknown key. */
    BadRequest = 'BadRequest',
    /** No `svt_userId`, a header that is not a user id, an unknown user. */
    Unauthorized = 'Unauthorized',
    /** The user is switched off, or the role is below the level of the message. */
    Forbidden = 'Forbidden',
    /** No message of the Supervisor answers it today: a test that cannot be queued or cancelled is an item `refused` (D12). */
    NotFound = 'NotFound',
    /** No message of the Supervisor answers it today: a test that cannot be queued or cancelled is an item `refused` (D12). */
    Conflict = 'Conflict',
    /** No message of the Supervisor answers it today: a test that cannot be queued or cancelled is an item `refused` (D12). */
    Locked = 'Locked',
    /** A failure in the Supervisor that it did not expect. */
    UnexpectedError = 'UnexpectedError',
    /** The DB agent does not answer, the request is too old. */
    Unavailable = 'Unavailable',
}

/** The `error.code` of each status: `0` for `Success`, the HTTP code of its meaning for the others. */
export const EPIC_SUPERVISOR_REPLY_CODE: Readonly<Record<EpicSupervisorReplyStatus, number>> = {
    [EpicSupervisorReplyStatus.Success]: 0,
    [EpicSupervisorReplyStatus.BadRequest]: 400,
    [EpicSupervisorReplyStatus.Unauthorized]: 401,
    [EpicSupervisorReplyStatus.Forbidden]: 403,
    [EpicSupervisorReplyStatus.NotFound]: 404,
    [EpicSupervisorReplyStatus.Conflict]: 409,
    [EpicSupervisorReplyStatus.Locked]: 423,
    [EpicSupervisorReplyStatus.UnexpectedError]: 500,
    [EpicSupervisorReplyStatus.Unavailable]: 503,
}
