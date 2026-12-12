import { SvtTestProcessingAgentKafka } from 'svt-ts-types/kafka'


/** The prefix of the client ids and of the consumer group of an agent. */
const ID_PREFIX = 'svt-test-processing-agent'

/** `svt-test-processing-agent.<setup id>`: the consumer group of the request topic, fixed per test setup. */
export function svtTestProcessingAgentGroupId(testSetupId: number): string {
    return `${ID_PREFIX}.${testSetupId}`
}

/** `svt-test-processing-agent.<setup id>`: the client id of the consumer and the producer of the agent. */
export function svtTestProcessingAgentClientId(testSetupId: number): string {
    return `${ID_PREFIX}.${testSetupId}`
}

/**
 * After a crash, the broker gives the partition to another member within this time; a clean stop leaves the group at
 * once. The heartbeat of kafkajs (3 s) stays below a third of it.
 */
export const SVT_TEST_PROCESSING_AGENT_SESSION_TIMEOUT_MS = 10_000

/** How long the agent waits before it tries the broker again: at the start, and before a new consumer after a crash. */
export const SVT_TEST_PROCESSING_AGENT_RETRY_MS = 5000

/** How long and how many correlation ids of requests the agent keeps, to drop a request that it took before. */
export const SVT_TEST_PROCESSING_AGENT_SEEN_REQUESTS_MS = 10 * 60_000
export const SVT_TEST_PROCESSING_AGENT_SEEN_REQUESTS_MAX = 1000

/** How often a standby agent says that it waits. */
export const SVT_TEST_PROCESSING_AGENT_STANDBY_LOG_MS = 60_000

/**
 * How long an instance that lost the partition of its request topic without becoming standby (a crash of its consumer,
 * which kafkajs starts again, for example after a restart of the broker) keeps its setup: when it is active again within
 * this time, it goes on where it was (the rule of WPAgentNext, the owner's decision of 2026-12-01).
 */
export const SVT_TEST_PROCESSING_AGENT_KEEP_SETUP_MS = 30_000

/** The topics that the agent creates at the start when the broker has not got them, with their settings. */
export const SVT_TEST_PROCESSING_AGENT_TOPICS: readonly { topic: string; settings: SvtTestProcessingAgentKafka.TopicSettings }[] = [
    ...Object.values(SvtTestProcessingAgentKafka.TopicName)
        .map((topic) => ({ topic, settings: SvtTestProcessingAgentKafka.TOPIC_SETTINGS[topic] })),
    // The reply topic of the agent's own client of the DB agent: a new broker may not have it yet.
    { topic: 'svt.db-agent.request.reply', settings: { numPartitions: 1, configEntries: [] } },
]
