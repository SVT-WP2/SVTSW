/**
 * The texts of `RunTests` and `CancelTests`: the refusals of a whole request, and the messages of the items that were
 * `refused`. Each says what is wrong and what to do next.
 */
export const SVT_SUPERVISOR_TESTS_TEXT = {
    // Step 1 (400).
    badTestIds: 'data.testIds must be a list of 1 to 100 different test ids',
    unknownKey: (type: string, key: string) => `data has a key that ${type} does not take: ${key}. Send only testIds`,

    // RunTests, step 3 (503).
    queueNoAnswer: 'The DB agent did not answer: the tests may be in the queue or not. Look at the list of the tests, and send the '
        + 'request again for those that are still pending',
    queueRefused: (status: string, message: string) =>
        `The DB agent answered ${status}${message ? ` (${message})` : ''}: the tests were not queued. Send the request again`,
    queueUnreadable: 'The DB agent sent an answer that the Supervisor cannot read: the tests may be in the queue or not. Look at '
        + 'the list of the tests, and send the request again for those that are still pending',

    // CancelTests, step 5 (503).
    cancelNoAnswer: 'The DB agent did not answer: the tests may be cancelled or not. Look at the list of the tests, and cancel '
        + 'again those that still wait',
    cancelRefused: (status: string, message: string) =>
        `The DB agent answered ${status}${message ? ` (${message})` : ''}: the tests may be cancelled or not. Look at the list of `
        + 'the tests, and cancel again those that still wait',
    cancelUnreadable: 'The DB agent sent an answer that the Supervisor cannot read: the tests may be cancelled or not. Look at the '
        + 'list of the tests, and cancel again those that still wait',
    /** The `resultMessage` of a test that `CancelTests` ended in the queue. */
    cancelledBy: (userId: number) => `Cancelled in the queue by user ${userId}`,

    // The items.
    notFound: (testId: number) => `Test ${testId} is not in the database: check the id of the test`,
    inQueue: (testId: number) => `Test ${testId} is in the queue already`,
    runs: (testId: number) => `Test ${testId} runs already`,
    ended: (testId: number, state: string) => `Test ${testId} has ended (${state}): a test runs once; create a new test to run it again`,
    notQueuedNow: (testId: number) => `Test ${testId} is not in the queue: nothing to cancel`,
    endedAlready: (testId: number, state: string) => `Test ${testId} has ended already (${state})`,
    noAgent: (setupId: number, testId: number) => `No agent serves test setup ${setupId} now: test ${testId} cannot be aborted`,
    abortNoAnswer: (setupId: number, testId: number) =>
        `The agent of test setup ${setupId} does not answer: test ${testId} may be aborting or not; see the state of the setup`,
    abortNotConnected: (testId: number) =>
        `The Supervisor is not connected to the agents yet: test ${testId} cannot be aborted now. Send the request again`,
    /** An outcome of the DB agent that its contract does not have for this message (a fault of the DB agent). */
    unexpected: (testId: number, outcome: string, state: string) =>
        `The DB agent answered ${outcome} (${state}) for test ${testId}, which the Supervisor does not expect: look at the test, and `
        + 'send the request again',
} as const
