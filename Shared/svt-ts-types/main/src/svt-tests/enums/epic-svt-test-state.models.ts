/**
 * The state of an SVT test, as the filter `testStates` of `GetAllSvtTests` takes it. It is not stored: the DB agent
 * derives it from two columns. A test with a result status is in that state (the five values of
 * `EpicSvtTestResultStatus`); a test without one is `RUNNING` when it has a start time, else `PENDING`.
 */
export enum EpicSvtTestState {
    Pending = 'PENDING',
    Running = 'RUNNING',
    Success = 'SUCCESS',
    PartialSuccess = 'PARTIAL_SUCCESS',
    Failure = 'FAILURE',
    Error = 'ERROR',
    Cancelled = 'CANCELLED',
}
