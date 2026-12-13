import { EpicSvtTestResultStatus, EpicTestProcessingPhase, EpicTestProcessingState } from 'svt-ts-types'


/**
 * A state document of the agent of a test setup as it publishes it (made-up names): setup `testSetupId`, free, the
 * first event of a run that started at `2026-12-13T09:00:00.000Z`. `changes` replaces whole keys. For the specs, which
 * play the agents.
 */
export function fakeAgentState(testSetupId: number, changes: Partial<EpicTestProcessingState> = {}): EpicTestProcessingState {
    return {
        testSetupId,
        seq: 1,
        sentAt: '2026-12-13T10:00:00.000Z',
        agent: { version: '0.1.0', startedAt: '2026-12-13T09:00:00.000Z' },
        db: { reachable: true, checkedAt: '2026-12-13T10:00:00.000Z', lastError: null },
        setup: { found: true, name: `Dummy bench ${testSetupId}`, generalLocation: 'Lab 1', readAt: '2026-12-13T10:00:00.000Z' },
        tools: [],
        current: null,
        last: null,
        ...changes,
    }
}

/** The `current` of an agent that runs the test `testId` (the phase `running`). */
export function fakeCurrentTest(testId: number): NonNullable<EpicTestProcessingState['current']> {
    return {
        testId,
        userId: 2,
        family: 'Dummy',
        testType: 'SelfCheck',
        phase: EpicTestProcessingPhase.Running,
        acceptedAt: '2026-12-13T10:00:00.000Z',
        progress: null,
    }
}

/** The `last` of an agent whose last test was `testId`, ended with `resultStatus`. */
export function fakeLastTest(
    testId: number,
    resultStatus = EpicSvtTestResultStatus.Success,
): NonNullable<EpicTestProcessingState['last']> {
    return {
        testId,
        resultStatus,
        message: `SelfCheck ${resultStatus}`,
        finishedAt: '2026-12-13T10:00:05.000Z',
    }
}

/** The value of a record of `svt.test-processing-agent.state` with this state, as an agent writes it. */
export function fakeAgentStateEvent(state: EpicTestProcessingState): string {
    return JSON.stringify({ type: 'TestSetupState', data: { state } })
}
