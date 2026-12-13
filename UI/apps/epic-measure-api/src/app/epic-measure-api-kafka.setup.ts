import { INestApplication, Logger } from '@nestjs/common'
import { DiscoveryService } from '@nestjs/core'
import { ClientKafka } from '@nestjs/microservices'
import { ITopicConfig, Kafka, logLevel } from 'kafkajs'
import { SvtDbAgentKafka, SvtSupervisorKafka, SvtTestProcessingAgentKafka, SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import { EpicRequestContext } from '../common'


/** A topic of an agent or of the Supervisor as the BFF creates it: with the settings that the service gives it. */
function serviceTopic(topic: string, settings: { numPartitions: number; configEntries: { name: string; value: string }[] }): ITopicConfig {
    return {
        topic,
        numPartitions: settings.numPartitions,
        replicationFactor: 1,
        ...(settings.configEntries.length ? { configEntries: settings.configEntries } : {}),
    }
}

/**
 * The topics that the BFF consumes or sends to, as `ensureEpicMeasureApiKafkaTopics` creates them when the broker has
 * not got them: those of the DB agent (one partition each), the three of the WP agent, the three of the agents of the
 * test setups and the three of the Supervisor, each with the settings that its service gives them
 * (`SvtWpAgentNextKafka.TOPIC_SETTINGS`, `SvtTestProcessingAgentKafka.TOPIC_SETTINGS`, `SvtSupervisorKafka.TOPIC_SETTINGS`:
 * one partition each, `LogAppendTime` on the request topic, one hour of state events). A consumer of a state topic that
 * is not there would make the broker create it with its defaults (seven days), also when the BFF starts before the
 * Supervisor. The e2e harness creates the same (`test-e2e/utils/e2e-kafka.ts`).
 */
export const EPIC_MEASURE_API_KAFKA_TOPICS: readonly ITopicConfig[] = [
    { topic: SvtDbAgentKafka.TopicName.Request, numPartitions: 1, replicationFactor: 1 },
    { topic: SvtDbAgentKafka.TopicName.RequestReply, numPartitions: 1, replicationFactor: 1 },
    ...Object.values(SvtWpAgentNextKafka.TopicName).map((topic) => serviceTopic(topic, SvtWpAgentNextKafka.TOPIC_SETTINGS[topic])),
    ...Object.values(SvtTestProcessingAgentKafka.TopicName)
        .map((topic) => serviceTopic(topic, SvtTestProcessingAgentKafka.TOPIC_SETTINGS[topic])),
    ...Object.values(SvtSupervisorKafka.TopicName).map((topic) => serviceTopic(topic, SvtSupervisorKafka.TOPIC_SETTINGS[topic])),
]

/**
 * Creates the topics of `EPIC_MEASURE_API_KAFKA_TOPICS` that the broker has not got: the reply topic of every
 * `ClientKafka`, the state topics of the WP agent, of the agents of the test setups and of the Supervisor, both topics of
 * the logging `@EventPattern`s in `EpicWafersController`, and the request topics of those services. Without this step, a
 * brand-new KRaft broker answers the consumer's first metadata request "This server does not host this topic-partition"
 * while it auto-creates the topic; kafkajs does not retry that, and the boot ends. The BFF so starts on a fresh broker
 * with no agent and no Supervisor running. Call it before `app.startAllMicroservices()`.
 */
export async function ensureEpicMeasureApiKafkaTopics(brokers: string[]): Promise<void> {
    const kafka = new Kafka({ clientId: 'epic-ui-admin', brokers, logLevel: logLevel.NOTHING })
    const admin = kafka.admin()
    await admin.connect()
    try {
        const existing = await admin.listTopics()
        const missing = EPIC_MEASURE_API_KAFKA_TOPICS.filter(({ topic }) => !existing.includes(topic))
        if (!missing.length) {
            return
        }
        const created = await admin.createTopics({
            waitForLeaders: true,
            topics: [...missing],
        })
        if (created) {
            Logger.log(`Created topic(s) ${missing.map(({ topic }) => topic).join(', ')}`, 'EpicMeasureApiKafka')
        }
    }
    finally {
        await admin.disconnect()
    }
}

/** The clients that `connectEpicMeasureApiKafkaClients` connected, and how many of them still wait for their reply partition. */
export type EpicMeasureApiKafkaClients = {
    clients: ClientKafka[]
    unassigned: number
}

/**
 * The reply topics that a `ClientKafka` reads: one `<topic>.reply` for every `subscribeToResponseOf(<topic>)` of the
 * services that share it (`svt.db-agent.request.reply` for a client of the DB agent, `svt.wp-agent-next.request.reply`
 * for the client of the WP agent, both `svt.test-processing-agent.request.reply` and `svt.db-agent.request.reply` for
 * the client of the test processing module, `svt.supervisor.request.reply` for the client of the Supervisor module).
 * NestJS 11.0.12 keeps them in the protected `responsePatterns`.
 */
export function epicKafkaClientReplyTopics(client: ClientKafka): string[] {
    const patterns = (client as unknown as { responsePatterns?: string[] }).responsePatterns ?? []
    return [...new Set(patterns)]
}

/**
 * Connects every `ClientKafka` of the application (one per module) at boot, outside any request context, and waits
 * up to `assignmentTimeoutMs` until each consumer holds a partition of each of its reply topics
 * (`epicKafkaClientReplyTopics`). Call it after `app.init()` (the services subscribe to their reply topic in
 * `onModuleInit`).
 *
 * A client that connected at its first request would run its consumer, and so the handling of every later reply, in
 * the request context of that first request (`sendEpicKafkaRequest` delivers each reply in the context of its own
 * request anyway). A request from a client without its reply partition fails (`InvalidKafkaClientTopicException`).
 */
export async function connectEpicMeasureApiKafkaClients(
    app: INestApplication,
    assignmentTimeoutMs = 30_000,
): Promise<EpicMeasureApiKafkaClients> {
    const clients = app.get(DiscoveryService).getProviders()
        .map((wrapper) => wrapper.instance as unknown)
        .filter((instance): instance is ClientKafka => instance instanceof ClientKafka)
    await EpicRequestContext.outside(() => Promise.all(clients.map((client) => client.connect())))

    const deadline = Date.now() + assignmentTimeoutMs
    const assigned = (client: ClientKafka) => {
        const assignments = client.getConsumerAssignments()
        return epicKafkaClientReplyTopics(client).every((topic) => assignments[topic] !== undefined)
    }
    const unassigned = () => clients.filter((client) => !assigned(client)).length
    while (unassigned() > 0 && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 50))
    }
    return { clients, unassigned: unassigned() }
}
