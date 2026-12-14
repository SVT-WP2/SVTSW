import { EpicSvtTestResultStatus, EpicSvtTestState, EpicSvtTestStatus } from 'svt-ts-types'


/** The state of a test with a result is that result (the values are the same words). */
const EPIC_SVT_TEST_STATE_OF_RESULT_STATUS: Record<EpicSvtTestResultStatus, EpicSvtTestState> = {
    [EpicSvtTestResultStatus.Success]: EpicSvtTestState.Success,
    [EpicSvtTestResultStatus.PartialSuccess]: EpicSvtTestState.PartialSuccess,
    [EpicSvtTestResultStatus.Failure]: EpicSvtTestState.Failure,
    [EpicSvtTestResultStatus.Error]: EpicSvtTestState.Error,
    [EpicSvtTestResultStatus.Cancelled]: EpicSvtTestState.Cancelled,
}

/**
 * The one table between the state of a test (`EpicSvtTestState`, what the DB agent filters by) and the status the UI
 * shows (`EpicSvtTestStatus`). Both functions below read it, one in each direction.
 */
const EPIC_SVT_TEST_STATUS_OF_STATE: Record<EpicSvtTestState, EpicSvtTestStatus> = {
    [EpicSvtTestState.Pending]: EpicSvtTestStatus.Pending,
    [EpicSvtTestState.Queued]: EpicSvtTestStatus.Queued,
    [EpicSvtTestState.Running]: EpicSvtTestStatus.Running,
    [EpicSvtTestState.Success]: EpicSvtTestStatus.Completed,
    [EpicSvtTestState.PartialSuccess]: EpicSvtTestStatus.Completed,
    [EpicSvtTestState.Failure]: EpicSvtTestStatus.Failed,
    [EpicSvtTestState.Error]: EpicSvtTestStatus.Failed,
    [EpicSvtTestState.Cancelled]: EpicSvtTestStatus.Cancelled,
}

/**
 * The state of a test, as the DB agent derives it for the filter `testStates` (`DbAgentNext/docs/messages.md`, §3.16):
 * its result status when it has one; else `RUNNING` when it has a start; else `QUEUED` when a run of it was requested
 * (`queuedAt`); else `PENDING`. A finish time without a result status changes nothing.
 */
export function resolveEpicSvtTestState(
    testResultStatus: EpicSvtTestResultStatus | null, startedAt: string | null, queuedAt: string | null): EpicSvtTestState {

    if (testResultStatus) {
        return EPIC_SVT_TEST_STATE_OF_RESULT_STATUS[testResultStatus]
    }

    if (startedAt) {
        return EpicSvtTestState.Running
    }

    return queuedAt ? EpicSvtTestState.Queued : EpicSvtTestState.Pending
}

/**
 * `status` is synthetic: it is not stored in the DB, the BFF derives it from the three columns the DB agent returns.
 *
 * | The test has | Status |
 * | --- | --- |
 * | a result `SUCCESS` or `PARTIAL_SUCCESS` | Completed |
 * | a result `FAILURE` or `ERROR` | Failed |
 * | a result `CANCELLED` | Cancelled |
 * | no result, and a `startedAt` | Running |
 * | no result, no `startedAt`, and a `queuedAt` | Queued |
 * | none of them | Pending |
 *
 * The live progress of a running test is not here: the state events of the agents of the test setups carry it.
 */
export function resolveEpicSvtTestStatus(
    testResultStatus: EpicSvtTestResultStatus | null, startedAt: string | null, queuedAt: string | null): EpicSvtTestStatus {

    return EPIC_SVT_TEST_STATUS_OF_STATE[resolveEpicSvtTestState(testResultStatus, startedAt, queuedAt)]
}

/**
 * The other direction of `resolveEpicSvtTestStatus`: a filter written in the statuses the UI shows, as the states of the
 * filter `testStates` of the DB agent (a test matches when its state is in the list). Every status has at least one
 * state, so a list with a status gives a list with a state: Pending gives `PENDING`, Queued gives `QUEUED`. The states
 * come in the order of `EpicSvtTestState`.
 */
export function resolveEpicSvtTestStates(statuses: EpicSvtTestStatus[]): EpicSvtTestState[] {
    return Object.values(EpicSvtTestState)
        .filter(state => statuses.includes(EPIC_SVT_TEST_STATUS_OF_STATE[state]))
}
