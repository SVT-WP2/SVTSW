/**
 * The status of a reply of the agent of a test setup (TestProcessingAgent,
 * `Documentation/Kafka/svt.test-processing-agent.kafka.yaml`). Every status has one `error.code`:
 * {@link EPIC_TEST_PROCESSING_REPLY_CODE}. The list is the one of the WP agent (`EpicWpAgentReplyStatus`), in an enum of
 * this agent.
 */
export enum EpicTestProcessingReplyStatus {
    /** Done. `error` is `{ code: 0, message: '' }`. */
    Success = 'Success',
    /** The request is wrong: an unknown type, `data` that is not an object, a wrong or an unknown key. */
    BadRequest = 'BadRequest',
    /** No `svt_userId`, a header that is not a user id, an unknown user. */
    Unauthorized = 'Unauthorized',
    /** The user is switched off, or the role is below the level of the message. */
    Forbidden = 'Forbidden',
    /** The test does not exist. */
    NotFound = 'NotFound',
    /** The test cannot run on this setup, or does not run on it. */
    Conflict = 'Conflict',
    /** The setup runs a test. */
    Locked = 'Locked',
    /** A failure in the agent that it did not expect. */
    UnexpectedError = 'UnexpectedError',
    /** The DB agent does not answer, the setup of the instance is not in the DB, the request is too old. */
    Unavailable = 'Unavailable',
}

/** The `error.code` of each status: `0` for `Success`, the HTTP code of its meaning for the others. */
export const EPIC_TEST_PROCESSING_REPLY_CODE: Readonly<Record<EpicTestProcessingReplyStatus, number>> = {
    [EpicTestProcessingReplyStatus.Success]: 0,
    [EpicTestProcessingReplyStatus.BadRequest]: 400,
    [EpicTestProcessingReplyStatus.Unauthorized]: 401,
    [EpicTestProcessingReplyStatus.Forbidden]: 403,
    [EpicTestProcessingReplyStatus.NotFound]: 404,
    [EpicTestProcessingReplyStatus.Conflict]: 409,
    [EpicTestProcessingReplyStatus.Locked]: 423,
    [EpicTestProcessingReplyStatus.UnexpectedError]: 500,
    [EpicTestProcessingReplyStatus.Unavailable]: 503,
}
