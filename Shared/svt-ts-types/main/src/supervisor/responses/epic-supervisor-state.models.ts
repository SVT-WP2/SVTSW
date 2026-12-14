import { EpicDateTimeString } from '../../common'
import { EpicSupervisorSetupPhase } from '../enums'


/**
 * The state document of the Supervisor (SVTSupervisor): the answer to `GetState` and the body of every state event on
 * `svt.supervisor.state`. Every key is always present, in this order; a part that the Supervisor does not know yet is
 * `null` or its empty value. Times are ISO 8601 date-times in UTC. `Documentation/Kafka/svt.supervisor.kafka.yaml` is
 * the authority.
 */
export type EpicSupervisorState = {
    /**
     * 1 with the first event of a run of the Supervisor, plus 1 with each event; `GetState` gives the current value (0
     * before the first event).
     */
    seq: number
    /** When this document left the Supervisor: the time of the event, or of the reply of `GetState`. */
    sentAt: EpicDateTimeString
    supervisor: EpicSupervisorStateSupervisor
    db: EpicSupervisorStateDb
    queue: EpicSupervisorStateQueue
    /**
     * Sorted by `testSetupId`: every setup whose agent was seen since the start of the Supervisor, and every setup with a
     * waiting test at the last read of the queue.
     */
    setups: EpicSupervisorSetup[]
}

export type EpicSupervisorStateSupervisor = {
    version: string
    startedAt: EpicDateTimeString
}

/**
 * The last read of the queue (`GetSvtTestQueue` of the DB agent) by the active instance; the read of a user for a request
 * does not change it. `reachable: false` and two `null`s before the first read.
 */
export type EpicSupervisorStateDb = {
    /** The last read got a `Success` whose data the Supervisor could read. False before the first read. */
    reachable: boolean
    /** The time of the last read, answered or not; `null` before the first one. */
    checkedAt: EpicDateTimeString | null
    /** Why the last read failed; `null` after a read that succeeded. */
    lastError: string | null
}

/** The queue as the last read of it that the DB agent answered gave it; a read that failed keeps it. */
export type EpicSupervisorStateQueue = {
    /** The time of the last read of the queue that the DB agent answered; `null` before the first one. */
    readAt: EpicDateTimeString | null
    /** The number of all waiting tests, at that read; 0 before the first one. */
    waiting: number
}

/** One test setup: its agent, and what the Supervisor does with the setup now. */
export type EpicSupervisorSetup = {
    testSetupId: number
    agent: EpicSupervisorSetupAgent
    phase: EpicSupervisorSetupPhase
    /** The test of `starting` and `running`; else `null`. */
    testId: number | null
    /** The number of the waiting tests of the setup, at the last read of the queue. */
    waiting: number
    /** The ids of the first waiting tests of the setup, in their order, at most 20, at the last read of the queue. */
    next: number[]
    /**
     * Why the first waiting test is not started, and since when (phase `waiting` only); `null` when nothing waits, when the
     * setup is `starting` or `running`, and when the first waiting test is about to start.
     */
    hold: EpicSupervisorSetupHold | null
}

/** The agent of a setup, as its state events show it (`svt.test-processing-agent.state`). */
export type EpicSupervisorSetupAgent = {
    /** A state event of the agent came since the start of the Supervisor. */
    seen: boolean
    /** A state event of the agent came within the last 15 s. */
    online: boolean
    /** When the last state event of the agent came; `null` while none came. */
    lastSeenAt: EpicDateTimeString | null
}

/** Why the first waiting test of a setup is not started, and since when. */
export type EpicSupervisorSetupHold = {
    reason: string
    since: EpicDateTimeString
}
