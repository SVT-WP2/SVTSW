/**
 * What `QueueSvtTests` and `FinishQueuedSvtTests` of the DB agent did with one test of the request
 * (`EpicSvtTestQueueResult`).
 */
export enum EpicSvtTestQueueOutcome {
    /** `QueueSvtTests`: the test was `PENDING`; it has its place in the queue now (`QUEUED`). */
    Queued = 'queued',
    /** `FinishQueuedSvtTests`: the test was `QUEUED`; it has its result now. */
    Finished = 'finished',
    /** `QueueSvtTests`: the test is not `PENDING` (queued already, running or ended); nothing was written. */
    NotPending = 'notPending',
    /** `FinishQueuedSvtTests`: the test is not `QUEUED` (pending, running or ended); nothing was written. */
    NotQueued = 'notQueued',
    /** No test has this id. */
    NotFound = 'notFound',
}
