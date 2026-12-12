/**
 * The phase of the test that runs on a test setup (`current.phase` of `EpicTestProcessingState`), in the order of a
 * run. A setup that runs no test has `current: null`.
 */
export enum EpicTestProcessingPhase {
    /** The test was accepted and its start recorded; the tool is starting. */
    Starting = 'starting',
    /** The tool runs the test. */
    Running = 'running',
    /** An abort was sent to the tool; the agent waits for the tool to end the test. */
    Aborting = 'aborting',
    /** The tool has ended the test; the agent writes its finish to the DB. */
    Recording = 'recording',
}
