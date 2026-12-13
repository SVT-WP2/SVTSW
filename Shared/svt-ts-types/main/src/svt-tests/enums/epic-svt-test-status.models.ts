/**
 * The status the UI shows for an SVT test. It is synthetic — derived by the API from the stored
 * `EpicSvtTestResultStatus` and the start of the test, never stored itself: a result gives Completed, Failed or
 * Cancelled; no result and a start gives Running; no result and no start gives Pending. The live progress of a running
 * test comes from the state events of the agents of the test setups.
 */
export enum EpicSvtTestStatus {
    Pending = 'Pending',
    Running = 'Running',
    Completed = 'Completed',
    Failed = 'Failed',
    Cancelled = 'Cancelled',
}
