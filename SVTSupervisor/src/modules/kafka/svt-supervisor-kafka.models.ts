import { randomUUID } from 'node:crypto'

import { SvtSupervisorKafka, SvtTestProcessingAgentKafka } from 'svt-ts-types/kafka'


/**
 * `svt-supervisor`: the consumer group of the request topic and the client id of the consumer and the producer. One
 * Supervisor serves an installation, so the name is fixed: every instance on a broker joins this one group.
 */
export const SVT_SUPERVISOR_ID = 'svt-supervisor'

/**
 * The DI token of the id of this run of the instance: 8 hexadecimal characters, new at every start. It names the consumer
 * groups of the instance's own (the client of the DB agent: `svt-supervisor.<id>-client`; the watch of the agents:
 * `svt-supervisor.agents-state.<id>`), so that the groups of one instance can be told apart from those of another. The
 * start logs it.
 */
export const SVT_SUPERVISOR_INSTANCE_ID = 'SVT_SUPERVISOR_INSTANCE_ID'

/** A new id of a run of an instance (`SVT_SUPERVISOR_INSTANCE_ID`). */
export function newSvtSupervisorInstanceId(): string {
    return randomUUID().slice(0, 8)
}

/**
 * After a crash, the broker gives the partition to another member within this time; a clean stop leaves the group at
 * once. The heartbeat of kafkajs (3 s) stays below a third of it.
 */
export const SVT_SUPERVISOR_SESSION_TIMEOUT_MS = 10_000

/** How long the Supervisor waits before it tries the broker again: at the start, and before a new consumer after a crash. */
export const SVT_SUPERVISOR_RETRY_MS = 5000

/** How long and how many correlation ids of requests the Supervisor keeps, to drop a request that it took before. */
export const SVT_SUPERVISOR_SEEN_REQUESTS_MS = 10 * 60_000
export const SVT_SUPERVISOR_SEEN_REQUESTS_MAX = 1000

/** How often a standby instance says that it waits. */
export const SVT_SUPERVISOR_STANDBY_LOG_MS = 60_000

/**
 * How long an instance that lost the partition of its request topic without becoming standby (a crash of its consumer,
 * which kafkajs starts again, for example after a restart of the broker) keeps its work: when it is active again within
 * this time, it goes on where it was (the rule of WPAgentNext and of the agent of a test setup, the owner's decision of
 * 2026-12-01).
 */
export const SVT_SUPERVISOR_KEEP_WORK_MS = 30_000

/** A topic that the Supervisor creates at the start when the broker has not got it, with its settings. */
export type SvtSupervisorTopic = { topic: string; settings: SvtSupervisorKafka.TopicSettings }

/**
 * The topics that the Supervisor creates at the start when the broker has not got them: its own three, the reply topic
 * of its client of the DB agent, and the three topics of the agents of the test setups with their settings (as the BFF
 * does): a consumer that subscribes to a topic that is not there makes the broker create it with its defaults, without
 * `LogAppendTime` on the request topic of the agents and with seven days of states.
 */
export const SVT_SUPERVISOR_TOPICS: readonly SvtSupervisorTopic[] = [
    ...Object.values(SvtSupervisorKafka.TopicName)
        .map((topic) => ({ topic, settings: SvtSupervisorKafka.TOPIC_SETTINGS[topic] })),
    // The reply topic of the Supervisor's own client of the DB agent: a new broker may not have it yet.
    { topic: 'svt.db-agent.request.reply', settings: { numPartitions: 1, configEntries: [] } },
    ...Object.values(SvtTestProcessingAgentKafka.TopicName)
        .map((topic) => ({ topic, settings: SvtTestProcessingAgentKafka.TOPIC_SETTINGS[topic] })),
]
