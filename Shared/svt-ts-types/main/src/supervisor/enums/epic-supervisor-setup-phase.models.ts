/** What the Supervisor does with a test setup now (`phase` of `EpicSupervisorSetup`). */
export enum EpicSupervisorSetupPhase {
    /** Nothing runs, and nothing waits or the next test is about to start. */
    Idle = 'idle',
    /** The Supervisor sent `StartTest` for `testId` and waits for the answer. */
    Starting = 'starting',
    /**
     * The agent of the setup shows a test in its state (`testId`): one of the queue, or one that somebody started directly;
     * or a `StartTest` of the Supervisor was just accepted and the agent does not show the test yet.
     */
    Running = 'running',
    /** Tests wait and the first one cannot start now: `hold` says why. */
    Waiting = 'waiting',
}
