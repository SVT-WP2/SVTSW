import { EpicDateTimeString, EpicSvtTestResultStatus } from 'svt-ts-types'


/** How a test ended, as the agent records it with `UpdateSvtTestFinish` (#475, the outcome table of D9). */
export type SvtTestProcessingAgentOutcome = {
    resultStatus: EpicSvtTestResultStatus
    /** `resultMessage`: at most 2000 characters (cut by the agent). */
    message: string | null
    finishedAt: EpicDateTimeString
}

/**
 * `<results dir>/current.json`: the note of the test that runs (D14), written before its start is recorded and removed
 * after its finish is recorded. A later start of the agent finds a test that was left with it. `outcome` is added as
 * soon as the agent knows how the test ended: an agent that dies, stops or gives its setup up before the finish is in
 * the DB records that outcome later.
 */
export type SvtTestProcessingAgentCurrentFile = {
    testId: number
    family: string
    /** The name of the test type inside the tool (`familyTestType`). */
    testType: string
    /** The output folder of the test: `<results dir>/test-<testId>`. */
    outputDir: string
    acceptedAt: EpicDateTimeString
    userId: number
    /**
     * How long the test may take to end after an abort, in ms: `abortGraceSeconds` of its test type plus `abortExtraMs`.
     * A later start of the agent waits at least this long for `result.json`, also when the tool's `describe` fails
     * then. Missing in the file of an agent before #482.
     */
    abortLimitMs?: number
    outcome?: SvtTestProcessingAgentOutcome
}

/** The longest delay of a Node timer, 2^31 - 1 ms (about 24.8 days): Node fires a longer one after 1 ms. */
export const SVT_TEST_PROCESSING_AGENT_MAX_TIMER_MS = 2_147_483_647

/**
 * The time of an abort of a test, in ms: `abortGraceSeconds` of its test type plus `abortExtraMs`, in whole ms, and at
 * most the longest delay of a timer (a tool may declare any grace of 0 or more).
 */
export function svtTestProcessingAgentAbortLimitMs(abortGraceSeconds: number, abortExtraMs: number): number {
    return Math.min(Math.ceil(abortGraceSeconds * 1000) + abortExtraMs, SVT_TEST_PROCESSING_AGENT_MAX_TIMER_MS)
}

/** The id of the `RunTest` request of a test: each test has its own tool process, so the id is used once. */
export function svtTestProcessingAgentRequestIdOf(testId: number): string {
    return `test-${testId}`
}
