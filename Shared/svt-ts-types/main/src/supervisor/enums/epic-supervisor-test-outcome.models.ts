/** What `RunTests` or `CancelTests` did with one test (`outcome` of `EpicSupervisorTestResult`). */
export enum EpicSupervisorTestOutcome {
    /** `RunTests`: the test is in the queue of its setup. */
    Queued = 'queued',
    /** `CancelTests`: the test waited, and has the result `CANCELLED` now. */
    Cancelled = 'cancelled',
    /** `CancelTests`: the test runs, and its agent accepted the abort. */
    Aborting = 'aborting',
    /** Nothing changed for this test: `message` says why. */
    Refused = 'refused',
}
