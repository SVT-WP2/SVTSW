import { EpicDateTimeString } from '../../common'
import { EpicSvtTestResultStatus } from '../../svt-tests'
import { EpicTestProcessingPhase } from '../enums'


/**
 * The state document of the agent of one test setup (TestProcessingAgent): the answer to `GetState` and the body of
 * every state event on `svt.test-processing-agent.state`. Every key is always present, in this order; a part that the
 * agent does not know yet is `null` or its empty value. Times are ISO 8601 date-times in UTC.
 * `Documentation/Kafka/svt.test-processing-agent.kafka.yaml` is the authority.
 */
export type EpicTestProcessingState = {
    /** The `SvtTestSetup.id` that this instance serves, as its configuration says it. */
    testSetupId: number
    /**
     * 1 with the first event of a run of the agent, plus 1 with each event; `GetState` gives the current value (0 before
     * the first event).
     */
    seq: number
    /** When this document left the agent: the time of the event, or of the reply of `GetState`. */
    sentAt: EpicDateTimeString
    agent: EpicTestProcessingStateAgent
    db: EpicTestProcessingStateDb
    setup: EpicTestProcessingStateSetup
    /** The tools of this instance, one per family (#475); `[]` until then. */
    tools: EpicTestProcessingTool[]
    /** The test that runs on the setup now; `null` when the setup is free. */
    current: EpicTestProcessingCurrentTest | null
    /** The last test of this run of the agent whose finish is in the DB; `null` before the first one. */
    last: EpicTestProcessingLastTest | null
}

export type EpicTestProcessingStateAgent = {
    version: string
    startedAt: EpicDateTimeString
}

/** The last read of the DB agent. */
export type EpicTestProcessingStateDb = {
    /**
     * The last read got a `Success` whose data the agent could read. False before the first read, and after a read that
     * got no reply, another status, or data that the agent cannot read (`lastError` says which).
     */
    reachable: boolean
    /** The time of the last read, answered or not; `null` before the first one. */
    checkedAt: EpicDateTimeString | null
    /** Why the last read failed; `null` after a read that succeeded (`reachable`). */
    lastError: string | null
}

/** The record of the setup (`SvtTestSetup`) as the last answered read gave it. */
export type EpicTestProcessingStateSetup = {
    /** The DB has a test setup with this id (also one without a name or a location). False before the first answered read. */
    found: boolean
    /** Its name as the DB has it (it can be empty); `null` while it is not found, or when the DB has none. */
    name: string | null
    /** Its `generalLocation`; `null` while it is not found, or when the DB has none. */
    generalLocation: string | null
    /** The time of the last read that the DB agent answered, found or not; `null` before the first one. */
    readAt: EpicDateTimeString | null
}

/** One tool of the instance: the tool of one test family (#475). */
export type EpicTestProcessingTool = {
    family: string
    /** The name of the tool, from its `describe`. */
    tool: string | null
    version: string | null
    /** The tool can run a test. */
    ok: boolean
    /** Why the tool cannot be used; `null` when it can. */
    error: string | null
    testTypes: EpicTestProcessingToolTestType[]
}

/** A test type that a tool has, from its `describe`. */
export type EpicTestProcessingToolTestType = {
    /** The name of the test type inside the tool (`SvtTestType.familyTestType`). */
    name: string
    summary: string
    /** How long the tool may take to end a test of this type after an abort, in seconds. */
    abortGraceSeconds: number
}

/** The test that runs on the setup now. */
export type EpicTestProcessingCurrentTest = {
    testId: number
    /** The user who started it (the header `svt_userId` of `StartTest`). */
    userId: number
    family: string
    /** The name of the test type inside the tool. */
    testType: string
    phase: EpicTestProcessingPhase
    acceptedAt: EpicDateTimeString
    /** The last progress event of the tool; `null` before the first one. */
    progress: EpicTestProcessingProgress | null
}

/** A progress event of the tool. */
export type EpicTestProcessingProgress = {
    step: number | null
    totalSteps: number | null
    percent: number | null
    message: string | null
    /** When the agent got it. */
    at: EpicDateTimeString
}

/** The last test whose finish is in the DB: `last` is set only after the finish of the test is written. */
export type EpicTestProcessingLastTest = {
    testId: number
    resultStatus: EpicSvtTestResultStatus
    /** The one line that says how the test ended (`SvtTestList.resultMessage`). */
    message: string | null
    finishedAt: EpicDateTimeString
}
