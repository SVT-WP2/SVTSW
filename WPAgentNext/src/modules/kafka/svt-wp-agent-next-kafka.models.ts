import { SvtWpAgentNextKafka } from 'svt-ts-types/kafka'


/** The prefix of the client ids and of the consumer group of an agent. */
const ID_PREFIX = 'svt-wp-agent-next'

/** `svt-wp-agent-next.<machine name in lower case>`: the consumer group of the request topic, fixed per machine. */
export function svtWpAgentNextGroupId(machineName: string): string {
    return `${ID_PREFIX}.${machineName.toLowerCase()}`
}

/** `svt-wp-agent-next.<machine name in lower case>`: the client id of the consumer and the producer of the agent. */
export function svtWpAgentNextClientId(machineName: string): string {
    return `${ID_PREFIX}.${machineName.toLowerCase()}`
}

/**
 * After a crash, the broker gives the partition to another member within this time; a clean stop leaves the group at
 * once. The heartbeat of kafkajs (3 s) stays below a third of it.
 */
export const SVT_WP_AGENT_NEXT_SESSION_TIMEOUT_MS = 10_000

/** How long the agent waits before it tries the broker again: at the start, and before a new consumer after a crash. */
export const SVT_WP_AGENT_NEXT_RETRY_MS = 5000

/** How long and how many correlation ids of requests the agent keeps, to drop a request that it took before. */
export const SVT_WP_AGENT_NEXT_SEEN_REQUESTS_MS = 10 * 60_000
export const SVT_WP_AGENT_NEXT_SEEN_REQUESTS_MAX = 1000

/** How often a standby agent says that it waits. */
export const SVT_WP_AGENT_NEXT_STANDBY_LOG_MS = 60_000

/**
 * How long an instance that lost the partition of its request topic without becoming standby (a crash of its consumer,
 * which kafkajs starts again, for example after a restart of the broker) keeps the machine: when it is active again
 * within this time, the connection stays (the owner's decision of 2026-12-01).
 */
export const SVT_WP_AGENT_NEXT_KEEP_MACHINE_MS = 30_000

/** The topics that the agent creates at the start when the broker has not got them, with their settings. */
export const SVT_WP_AGENT_NEXT_TOPICS: readonly { topic: string; settings: SvtWpAgentNextKafka.TopicSettings }[] = [
    ...Object.values(SvtWpAgentNextKafka.TopicName).map((topic) => ({ topic, settings: SvtWpAgentNextKafka.TOPIC_SETTINGS[topic] })),
    // The reply topic of the agent's own client of the DB agent: a new broker may not have it yet.
    { topic: 'svt.db-agent.request.reply', settings: { numPartitions: 1, configEntries: [] } },
]
