import {
    EPIC_SUPERVISOR_REPLY_CODE,
    EpicSupervisorReplyStatus,
    EpicSupervisorSetup,
    EpicSupervisorSetupPhase,
    EpicSupervisorState,
    EpicSupervisorTestOutcome,
    EpicSupervisorTestResult,
} from 'svt-ts-types'
import { SvtSupervisorKafka } from 'svt-ts-types/kafka'


/** The start of the run of the test Supervisor: the states of one run share it (`supervisor.startedAt`). */
export const EPIC_SUPERVISOR_TEST_STARTED_AT = '2026-12-13T08:00:00.000Z'

/** One setup of the state of the test Supervisor: its agent online, nothing running, nothing waiting. */
export function epicSupervisorTestSetup(testSetupId: number, change: Partial<EpicSupervisorSetup> = {}): EpicSupervisorSetup {
    return {
        testSetupId,
        agent: { seen: true, online: true, lastSeenAt: EPIC_SUPERVISOR_TEST_STARTED_AT },
        phase: EpicSupervisorSetupPhase.Idle,
        testId: null,
        waiting: 0,
        next: [],
        hold: null,
        ...change,
    }
}

/**
 * A whole state document of the contract for the specs, as an active Supervisor of two Dummy setups sends it: the
 * queue read, nothing waiting. `seq` sets `sentAt` (5 s per event from the start of the run); `startedAt` names another
 * run.
 */
export function epicSupervisorTestState(
    seq = 1,
    change: Partial<EpicSupervisorState> = {},
    startedAt = EPIC_SUPERVISOR_TEST_STARTED_AT,
): EpicSupervisorState {
    return {
        seq,
        sentAt: new Date(Date.parse(startedAt) + seq * 5_000).toISOString(),
        supervisor: { version: '0.1.0', startedAt },
        db: { reachable: true, checkedAt: startedAt, lastError: null },
        queue: { readAt: startedAt, waiting: 0 },
        setups: [epicSupervisorTestSetup(1), epicSupervisorTestSetup(2)],
        ...change,
    }
}

/** An item of the answer of `RunTests` or `CancelTests`: `message` only for `refused`. */
export function epicSupervisorTestResult(
    testId: number,
    outcome: EpicSupervisorTestOutcome,
    testSetupId: number | null = 1,
    message: string | null = null,
): EpicSupervisorTestResult {
    return { testId, outcome, testSetupId, message }
}

/** A reply of the Supervisor on the wire: the four keys in their order; any status but `Success` has `data: null`. */
export function epicSupervisorTestReply<TData extends Record<string, any>>(
    type: string,
    status: EpicSupervisorReplyStatus,
    data: TData | null,
    message = '',
): SvtSupervisorKafka.ReplyMessage<TData> {
    return {
        type: `${type}Reply`,
        status,
        data: status === EpicSupervisorReplyStatus.Success ? data : null,
        error: { code: EPIC_SUPERVISOR_REPLY_CODE[status], message },
    }
}
