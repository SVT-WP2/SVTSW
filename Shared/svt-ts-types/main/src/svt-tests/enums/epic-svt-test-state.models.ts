/**
 * The state of an SVT test, as the filter `testStates` of `GetAllSvtTests` takes it. It is not stored: the DB agent
 * derives it from three columns. A test with a result status is in that state (the five values of
 * `EpicSvtTestResultStatus`); a test without one is `RUNNING` when it has a start time, else `QUEUED` when a run of it
 * was requested (`queuedAt`), else `PENDING`: nobody asked to run it.
 */
export enum EpicSvtTestState {
    Pending = 'PENDING',
    Queued = 'QUEUED',
    Running = 'RUNNING',
    Success = 'SUCCESS',
    PartialSuccess = 'PARTIAL_SUCCESS',
    Failure = 'FAILURE',
    Error = 'ERROR',
    Cancelled = 'CANCELLED',
}
