import {
    EPIC_WP_AGENT_REPLY_CODE,
    EpicWpAgentReplyStatus,
    EpicWpAgentRequirement,
    EpicWpAgentState,
    EpicWpAgentStateSession,
    EpicWpAgentStateSetup,
} from 'svt-ts-types'
import { SvtWpAgentNextKafka } from 'svt-ts-types/kafka'


/** The start of the run of the test agent: the states of one run share it (`agent.startedAt`). */
export const EPIC_WP_AGENT_TEST_STARTED_AT = '2026-12-02T08:00:00.000Z'

/**
 * A whole state document of the contract for the specs, as an agent that runs and is not connected sends it. The
 * address is a documentation address.
 */
export function epicWpAgentTestState(wpMachineName: string, seq = 1, change: Partial<EpicWpAgentState> = {}): EpicWpAgentState {
    return {
        wpMachineName,
        seq,
        sentAt: new Date(Date.parse(EPIC_WP_AGENT_TEST_STARTED_AT) + seq * 5_000).toISOString(),
        agent: { version: '0.1.0', startedAt: EPIC_WP_AGENT_TEST_STARTED_AT, mock: true },
        db: { ok: true, lastError: null, checkedAt: EPIC_WP_AGENT_TEST_STARTED_AT },
        machine: { id: 1, address: '192.0.2.10', port: 35555 },
        oldAgent: { active: false, seenAt: null },
        tool: { running: true, version: '0.1.0', startedAt: EPIC_WP_AGENT_TEST_STARTED_AT, restarts: 0, lastExit: null },
        connection: { connected: false, address: null, port: null, since: null, addressChanged: false, lastError: null },
        session: null,
        operation: null,
        lastResult: null,
        setup: { wafer: null, probeCard: null },
        alignment: null,
        facts: null,
        unmet: [EpicWpAgentRequirement.Connected, EpicWpAgentRequirement.WaferLoaded, EpicWpAgentRequirement.Aligned],
        hints: [],
        ...change,
    }
}

/** A session as the state shows it. */
export function epicWpAgentTestSession(userId: number): EpicWpAgentStateSession {
    return { id: 7, userId, userName: null, process: 'Manual', openedAt: EPIC_WP_AGENT_TEST_STARTED_AT }
}

/** A setup with a loaded wafer and a probe card. */
export const EPIC_WP_AGENT_TEST_SETUP: EpicWpAgentStateSetup = {
    wafer: { id: 24, orientation: 'West', loadId: 612 },
    probeCard: { id: 3, orientation: 'West' },
}

/** A reply of the agent on the wire: the four keys in their order; any status but `Success` has `data: null`. */
export function epicWpAgentTestReply<TData extends Record<string, any>>(
    type: string,
    status: EpicWpAgentReplyStatus,
    data: TData | null,
    message = '',
): SvtWpAgentNextKafka.ReplyMessage<TData> {
    return {
        type: `${type}Reply`,
        status,
        data: status === EpicWpAgentReplyStatus.Success ? data : null,
        error: { code: EPIC_WP_AGENT_REPLY_CODE[status], message },
    }
}
