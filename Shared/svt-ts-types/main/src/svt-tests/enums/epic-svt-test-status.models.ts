/**
 * The status the UI shows for an SVT test. It is synthetic — derived by the API from the stored
 * `EpicSvtTestResultStatus`, the start of the test and the request of its run, never stored itself: a result gives
 * Completed, Failed or Cancelled; no result and a start gives Running; no result, no start and a request of a run
 * (`queuedAt`) gives Queued (the test waits in the queue of its test setup, the state `QUEUED`); none of them gives
 * Pending. The live progress of a running test comes from the state events of the agents of the test setups.
 */
export enum EpicSvtTestStatus {
    Pending = 'Pending',
    Queued = 'Queued',
    Running = 'Running',
    Completed = 'Completed',
    Failed = 'Failed',
    Cancelled = 'Cancelled',
}
