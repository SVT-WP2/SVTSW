/**
 * The status of a reply of the agent of a test setup (TestProcessingAgent,
 * `Documentation/Kafka/svt.test-processing-agent.kafka.yaml`). Every status has one `error.code`:
 * {@link EPIC_TEST_PROCESSING_REPLY_CODE}. The list is the one of the WP agent (`EpicWpAgentReplyStatus`), in an enum of
 * this agent.
 *
 * What a refusal of `StartTest` means to a client (D14 of #471; the Supervisor acts on it): `401`, `403`, `404`, `409`:
 * this test will not start as it is; `423`: the setup is busy; `400`, `500`, `503`: later.
 */
export enum EpicTestProcessingReplyStatus {
    /** Done. `error` is `{ code: 0, message: '' }`. */
    Success = 'Success',
    /** The request is wrong: an unknown type, `data` that is not an object, a wrong or an unknown key. For `StartTest`: later. */
    BadRequest = 'BadRequest',
    /** No `svt_userId`, a header that is not a user id, an unknown user. For `StartTest`: this test will not start as it is. */
    Unauthorized = 'Unauthorized',
    /**
     * The user is switched off, or the role is below the level of the message. For `StartTest`: this test will not start
     * as it is.
     */
    Forbidden = 'Forbidden',
    /** The test does not exist. For `StartTest`: this test will not start as it is. */
    NotFound = 'NotFound',
    /**
     * The test cannot run on this setup as it is (`StartTest`: this test will not start as it is), or does not run on it
     * (`AbortTest`).
     */
    Conflict = 'Conflict',
    /** The setup runs a test. For `StartTest`: the setup is busy. */
    Locked = 'Locked',
    /** A failure in the agent that it did not expect. For `StartTest`: later. */
    UnexpectedError = 'UnexpectedError',
    /**
     * The DB agent does not answer, the setup of the instance is not in the DB, the setup has no working tool of the
     * family of the test, the output folder of the test exists already, the request is too old. For `StartTest`: later
     * (the three refusals that a person corrects at the setup, without a new test, are 503 too).
     */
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
