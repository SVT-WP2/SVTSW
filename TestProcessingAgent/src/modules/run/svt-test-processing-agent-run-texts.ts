/** The sentence that every outcome ends with when the agent does not know what the tool left behind on the setup. */
const UNKNOWN_STATE = 'The state of the setup is unknown: a person must look at it'

/**
 * The texts of `StartTest` and `AbortTest` (their refusals, in the order of the checks of the contract) and of the
 * outcomes that the agent records itself. Every refusal says what is wrong and what to do next.
 */
export const SVT_TEST_PROCESSING_AGENT_RUN_TEXT = {
    // Step 1 of StartTest and AbortTest (400).
    badTestId: 'data.testId must be the id of a test: an integer from 1 to 2147483647',
    unknownKey: (type: string, key: string) => `data has a key that ${type} does not take: ${key}. Send only testSetupId and testId`,

    // StartTest, step 3 (503).
    setupNotRead: (setupId: number, why: string) =>
        `Test setup ${setupId} cannot be checked: the agent has not read it from the database yet (${why}). `
        + 'Try again when the DB agent answers',
    setupNotFound: (setupId: number) =>
        `Test setup ${setupId} is not in the database: create it, or give its agent the id of a test setup that is there `
        + '(SVT_TEST_PROCESSING_AGENT_SETUP_ID)',

    // StartTest, step 4 (503, 423).
    stopping: (setupId: number) => `The agent of test setup ${setupId} is stopping: send the test again when it runs`,
    notServing: (setupId: number) => `This instance does not serve test setup ${setupId} now: send the test again`,
    busy: (setupId: number, testId: number) => `Test setup ${setupId} runs test ${testId}: wait until it has ended, or abort it`,

    // StartTest, step 5 (404, 503).
    testNotFound: (testId: number) => `Test ${testId} is not in the database: check the id of the test`,
    testNotRead: (testId: number, why: string) => `Test ${testId} cannot be read: ${why}. Try again later`,

    // StartTest, steps 6 to 11 (409: this test will not start as it is; noTool, toolNotOk and folderExists are 503: a person
    // corrects them at the setup, and the test can be started again).
    otherSetup: (testId: number, other: number) =>
        `Test ${testId} belongs to test setup ${other}: send it to the agent of test setup ${other}`,
    started: (testId: number) => `Test ${testId} was started already: a test runs once; create a new test to run it again`,
    hasResult: (testId: number) => `Test ${testId} has a result already: a test runs once; create a new test to run it again`,
    noFamily: (testTypeName: string) =>
        `The test type ${JSON.stringify(testTypeName)} has no family: no tool can run it. Set its family and familyTestType`,
    noTool: (setupId: number, family: string) =>
        `Test setup ${setupId} has no tool of the family ${JSON.stringify(family)}: add it to SVT_TEST_PROCESSING_AGENT_TOOLS of its agent`,
    toolNotOk: (family: string, error: string) =>
        `The tool of the family ${JSON.stringify(family)} cannot run tests: ${error}. Correct the tool or SVT_TEST_PROCESSING_AGENT_TOOLS, `
        + 'then start the test again',
    noTestType: (family: string, familyTestType: string, testTypeName: string, testTypes: string[]) =>
        `The tool of the family ${JSON.stringify(family)} has no test type ${JSON.stringify(familyTestType)} (it has `
        + `${testTypes.length ? testTypes.join(', ') : 'none'}): correct familyTestType of the test type ${JSON.stringify(testTypeName)}`,
    folderExists: (testId: number, path: string) =>
        `The folder of test ${testId} exists already: ${path}. Move it away, then start the test again`,

    // StartTest, steps 11 and 12 (503): the files of the agent, the record of the start.
    folderNotChecked: (testId: number, path: string, why: string) =>
        `The folder of test ${testId} cannot be checked: ${path} (${why}). Check SVT_TEST_PROCESSING_AGENT_RESULTS_DIR of the agent`,
    noCurrentFile: (path: string, why: string) =>
        `The agent cannot write ${path} (${why}): the test does not run. Check SVT_TEST_PROCESSING_AGENT_RESULTS_DIR of the agent`,
    startRefused: (testId: number, status: string, message: string) =>
        `The DB agent refused the start of test ${testId} (${status}${message ? `: ${message}` : ''}): the test does not run`,
    startNotConfirmed: (testId: number) => `The start of test ${testId} could not be confirmed: the test does not run`,
    startNotSent: (testId: number) =>
        `The DB agent cannot be reached now: the start of test ${testId} was not sent, and the test does not run. Send it again`,

    // AbortTest, step 2 (409).
    notRunning: (testId: number, setupId: number) =>
        `Test ${testId} does not run on test setup ${setupId}: it has ended, or it was never started here. See the state of the setup`,

    // The outcomes that the agent records itself.
    notStarted: (family: string, reason: string) => `The tool of family ${family} did not start: ${reason}`,
    errorReply: (code: number, message: string) => `${code}: ${message}`,
    cancelledBeforeStart: 'Cancelled before the test started',
    endedWithoutReply: (family: string, testId: number, exit: string) =>
        `The tool of family ${family} ended during test ${testId} without a reply (${exit}). ${UNKNOWN_STATE}`,
    didNotStop: (testId: number, seconds: number) =>
        `Test ${testId} did not stop within ${seconds} s after the abort and its tool was ended. ${UNKNOWN_STATE}`,
    agentStopped: (testId: number) => `The agent stopped during test ${testId}. ${UNKNOWN_STATE}`,
    agentFailed: (testId: number, why: string) => `The agent failed during test ${testId} (${why}). ${UNKNOWN_STATE}`,
    outcomeNotStored: (testId: number, why: string, outputDir: string, original: string) =>
        `The outcome of test ${testId} could not be stored (${why}): its files are in ${outputDir}, and a person must look at `
        + `them. It was ${original}`,
    unknownResultStatus: (value: string, message: string | null) =>
        `The tool replied with a result status that the agent does not know (${value})${message ? `: ${message}` : ''}. ${UNKNOWN_STATE}`,
} as const
