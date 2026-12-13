/** The most characters of `resultMessage` of `FinishQueuedSvtTests` (the DB agent refuses a longer one). */
export const SVT_SUPERVISOR_RESULT_MESSAGE_MAX = 2000

/**
 * The texts of the loops of the setups: why the first waiting test of a setup is not started (`hold.reason` of the
 * state), and the result of a test that its agent refused. Each says what is wrong; the state of the setup says since
 * when.
 */
export const SVT_SUPERVISOR_SETUPS_TEXT = {
    noAgent: (setupId: number) => `No agent of test setup ${setupId} was seen since the Supervisor started`,
    agentSilent: (setupId: number, since: string) => `The agent of test setup ${setupId} sent no state since ${since}`,
    dbAway: 'The DB agent does not answer: the queue cannot be read',
    notConnected: 'The Supervisor is not connected to the agents yet',
    noAnswer: (setupId: number, testId: number) => `The agent of test setup ${setupId} did not answer the start of test ${testId}`,
    /** The `resultMessage` of a test that its agent refused for a reason that will not change. */
    refused: (setupId: number, message: string) => `The agent of test setup ${setupId} refused the test: ${message}`,
    errorNotRecorded: (testId: number, why: string) =>
        `The agent refused test ${testId}, and its end with ERROR could not be recorded (${why}): the Supervisor tries again `
        + 'before it starts another test of this setup',
} as const

/**
 * A text as `resultMessage` of the DB agent takes it: without the character NUL (a PostgreSQL `text` cannot hold it), at
 * most 2000 characters, never half of a character of two UTF-16 units at the cut.
 */
export function svtSupervisorResultMessage(text: string): string {
    const clean = text.replaceAll('\u0000', '')
    if (clean.length <= SVT_SUPERVISOR_RESULT_MESSAGE_MAX) {
        return clean
    }
    const cut = clean.slice(0, SVT_SUPERVISOR_RESULT_MESSAGE_MAX)
    const last = cut.charCodeAt(cut.length - 1)
    return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut
}
