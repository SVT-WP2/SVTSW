import { EpicDateTimeString, EpicTestProcessingState } from 'svt-ts-types'
import { SvtTestProcessingAgentKafka } from 'svt-ts-types/kafka'


/**
 * The waits and the limits of the work with the agents of the test setups and the queue, in milliseconds and counts: one
 * settings object with defaults, which the specs replace (`SVT_SUPERVISOR_AGENTS_SETTINGS`).
 */
export type SvtSupervisorAgentsSettings = {
    /** A setup is online while a state event of its agent came within this time (an agent sends one every 5 s). */
    agentOnlineMs: number
    /**
     * How long the consumer of the state events of the agents waits before it connects again, after a start that failed
     * or a crash that kafkajs does not restart itself.
     */
    consumerRetryMs: number
    /**
     * How long the Supervisor waits for the answer of a `StartTest`. A request waits up to 30 s in the topic of the agents,
     * and the agent may then need about 25 s to answer it: a start can still reach the agent after this time.
     */
    startWaitMs: number
    /** How long `CancelTests` waits for the answer of an `AbortTest`. */
    abortWaitMs: number
    /** How long `CancelTests` waits for the answer of a `StartTest` of a test that it cancels. */
    cancelStartWaitMs: number
    /**
     * How long a setup waits after a `StartTest` that came back "later" (or without an answer), after a write of `ERROR`
     * that failed, and after a read of the queue that failed, before the Supervisor tries again.
     */
    retryMs: number
    /** The most ids of waiting tests in `next` of a setup. */
    nextLimit: number
    /** The most waiting tests that one read of the queue asks for (`pager.limit` of `GetSvtTestQueue`). */
    queueLimit: number
}

/** The DI token of the `SvtSupervisorAgentsSettings` of the agents module. */
export const SVT_SUPERVISOR_AGENTS_SETTINGS = 'SVT_SUPERVISOR_AGENTS_SETTINGS'

/**
 * The times of the tickets: online within 15 s, as the BFF counts it (`onlineMs` of its test processing module, #485);
 * the waits of #486.
 */
export const SVT_SUPERVISOR_AGENTS_DEFAULT_SETTINGS: Readonly<SvtSupervisorAgentsSettings> = {
    agentOnlineMs: 15_000,
    consumerRetryMs: 5_000,
    startWaitMs: 30_000,
    abortWaitMs: 10_000,
    cancelStartWaitMs: 10_000,
    retryMs: 10_000,
    nextLimit: 20,
    queueLimit: 1000,
}

/**
 * The longest wait of a fetch of the consumers of the agents (the watch of their states, and the client of the agents;
 * kafkajs's default is 5000 ms). The stop waits for the fetch in flight, so a short wait keeps the stop short; the agents
 * send a state every 5 s each, and both consumers read from the end, so they need no long polls.
 */
export const SVT_SUPERVISOR_AGENTS_MAX_WAIT_MS = 1000

/** The start of the consumer group of the state events: a new group at every start (`svt-supervisor.agents-state.<id>`). */
export const SVT_SUPERVISOR_AGENTS_GROUP_PREFIX = 'svt-supervisor.agents-state.'

/** What the Supervisor knows of the agent of one test setup. */
export type SvtSupervisorAgent = {
    /** `state.testSetupId`: the setup of the agent's configuration. */
    testSetupId: number
    /** The last state of the agent that the Supervisor kept. */
    state: EpicTestProcessingState
    /** When the Supervisor received `state`. */
    receivedAt: EpicDateTimeString
    /** A state of the agent came within `agentOnlineMs`. */
    online: boolean
}

/**
 * A listener of the states that the store keeps: the agent as the Supervisor knows it now, and as it knew it before this
 * state (`undefined` for the first state of the setup since the start).
 */
export type SvtSupervisorAgentStateListener = (agent: SvtSupervisorAgent, previous: SvtSupervisorAgent | undefined) => void

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isId(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= SvtTestProcessingAgentKafka.MAX_ID
}

/**
 * A state document of an agent as the Supervisor takes it: an object with a `testSetupId` that is an integer from 1 to
 * 2147483647, an integer `seq`, a text `sentAt`, an `agent` with a text `startedAt`, and a `current` and a `last` that
 * are each `null` or have a `testId` that is an integer from 1 to 2147483647: what the Supervisor reads of it (the loop of
 * a setup follows its test in `current` and `last`, #486). The rest is the agent's. `null` for anything else.
 */
export function readSvtSupervisorAgentState(value: unknown): EpicTestProcessingState | null {
    if (!isRecord(value) || !isId(value['testSetupId']) || !Number.isInteger(value['seq']) || typeof value['sentAt'] !== 'string') {
        return null
    }
    const agent = value['agent']
    if (!isRecord(agent) || typeof agent['startedAt'] !== 'string') {
        return null
    }
    for (const test of [value['current'], value['last']]) {
        if (test !== null && (!isRecord(test) || !isId(test['testId']))) {
            return null
        }
    }
    return value as EpicTestProcessingState
}

/**
 * `state` is older than `kept`: both of the same run of the agent (`agent.startedAt`), and a lower `seq`. A state of
 * another run (the agent started again) is never older: it is taken as it comes.
 */
export function isOlderSvtSupervisorAgentState(state: EpicTestProcessingState, kept: EpicTestProcessingState): boolean {
    return state.agent.startedAt === kept.agent.startedAt && state.seq < kept.seq
}
