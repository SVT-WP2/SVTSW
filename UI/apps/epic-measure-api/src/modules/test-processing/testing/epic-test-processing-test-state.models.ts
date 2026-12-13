import {
    EPIC_TEST_PROCESSING_REPLY_CODE,
    EpicSvtTestResultStatus,
    EpicTestProcessingCurrentTest,
    EpicTestProcessingLastTest,
    EpicTestProcessingPhase,
    EpicTestProcessingReplyStatus,
    EpicTestProcessingState,
} from 'svt-ts-types'
import { SvtTestProcessingAgentKafka } from 'svt-ts-types/kafka'


/** The start of the run of the test agent: the states of one run share it (`agent.startedAt`). */
export const EPIC_TEST_PROCESSING_TEST_STARTED_AT = '2026-12-12T08:00:00.000Z'

/**
 * A whole state document of the contract for the specs, as an active agent of a Dummy setup that runs no test sends it:
 * the setup found in the DB, one tool that is `ok`.
 */
export function epicTestProcessingTestState(
    testSetupId: number,
    seq = 1,
    change: Partial<EpicTestProcessingState> = {},
): EpicTestProcessingState {
    return {
        testSetupId,
        seq,
        sentAt: new Date(Date.parse(EPIC_TEST_PROCESSING_TEST_STARTED_AT) + seq * 5_000).toISOString(),
        agent: { version: '0.1.0', startedAt: EPIC_TEST_PROCESSING_TEST_STARTED_AT },
        db: { reachable: true, checkedAt: EPIC_TEST_PROCESSING_TEST_STARTED_AT, lastError: null },
        setup: { found: true, name: `Dummy bench ${testSetupId}`, generalLocation: 'CERN', readAt: EPIC_TEST_PROCESSING_TEST_STARTED_AT },
        tools: [{
            family: 'Dummy',
            tool: 'dummytool',
            version: '0.1.0',
            ok: true,
            error: null,
            testTypes: [{ name: 'VoltageSweep', summary: 'A sweep of the bias voltage', abortGraceSeconds: 5 }],
        }],
        current: null,
        last: null,
        ...change,
    }
}

/** A test that runs on the setup, as `current` of the state shows it. */
export function epicTestProcessingTestCurrent(
    testId: number,
    phase = EpicTestProcessingPhase.Running,
    userId = 2,
): EpicTestProcessingCurrentTest {
    return {
        testId,
        userId,
        family: 'Dummy',
        testType: 'VoltageSweep',
        phase,
        acceptedAt: EPIC_TEST_PROCESSING_TEST_STARTED_AT,
        progress: phase === EpicTestProcessingPhase.Starting
            ? null
            : { step: 3, totalSteps: 10, percent: 30, message: 'Point 3 of 10: 30 V', at: EPIC_TEST_PROCESSING_TEST_STARTED_AT },
    }
}

/** A test whose finish is in the DB, as `last` of the state shows it. */
export function epicTestProcessingTestLast(testId: number): EpicTestProcessingLastTest {
    return {
        testId,
        resultStatus: EpicSvtTestResultStatus.Success,
        message: 'VoltageSweep SUCCESS: 10 of 10 points',
        finishedAt: EPIC_TEST_PROCESSING_TEST_STARTED_AT,
    }
}

/** A reply of the agent on the wire: the four keys in their order; any status but `Success` has `data: null`. */
export function epicTestProcessingTestReply<TData extends Record<string, any>>(
    type: string,
    status: EpicTestProcessingReplyStatus,
    data: TData | null,
    message = '',
): SvtTestProcessingAgentKafka.ReplyMessage<TData> {
    return {
        type: `${type}Reply`,
        status,
        data: status === EpicTestProcessingReplyStatus.Success ? data : null,
        error: { code: EPIC_TEST_PROCESSING_REPLY_CODE[status], message },
    }
}
