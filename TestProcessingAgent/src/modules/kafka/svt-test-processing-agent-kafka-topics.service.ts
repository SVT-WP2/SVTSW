import { Injectable, Logger } from '@nestjs/common'
import { Admin, ConfigResourceTypes, logLevel } from 'kafkajs'
import { SvtTestProcessingAgentKafka } from 'svt-ts-types/kafka'

import { SvtTestProcessingAgentKafkaFactory } from './svt-test-processing-agent-kafka.factory'
import { SVT_TEST_PROCESSING_AGENT_RETRY_MS, SVT_TEST_PROCESSING_AGENT_TOPICS } from './svt-test-processing-agent-kafka.models'
import { keepTrying, SvtTestProcessingAgentPause } from './svt-test-processing-agent-retry'


const TIMESTAMP_TYPE = 'message.timestamp.type'

/**
 * The first step of the start that needs the broker: it creates the topics of the agent that the broker has not got,
 * each with one partition and its settings (`SvtTestProcessingAgentKafka.TOPIC_SETTINGS`), and the reply topic of the agent's
 * client of the DB agent. While the broker does not answer, it tries again every 5 s and says so: the agent does not
 * exit.
 *
 * A request topic with more than one partition, or without the broker's time stamps, is a warning, not a stop: with two
 * partitions two instances of one test setup could both get requests, and without `LogAppendTime` the age of a request is
 * measured with the sender's clock.
 */
@Injectable()
export class SvtTestProcessingAgentKafkaTopics {

    private readonly logger = new Logger(SvtTestProcessingAgentKafkaTopics.name)
    private readonly pause = new SvtTestProcessingAgentPause()
    private stopped = false

    constructor(private readonly kafkaFactory: SvtTestProcessingAgentKafkaFactory) {
    }

    /** Resolves once the topics are there; `false` when the agent was stopped first. */
    async ensure(): Promise<boolean> {
        this.stopped = false
        return keepTrying('Preparing the topics on the broker', async () => {
            const admin = this.kafkaFactory.create('-admin', logLevel.NOTHING).admin()
            await admin.connect()
            try {
                await this.createMissing(admin)
                await this.checkRequestTopic(admin)
            }
            finally {
                await admin.disconnect().catch(() => undefined)
            }
        }, { logger: this.logger, everyMs: SVT_TEST_PROCESSING_AGENT_RETRY_MS, isStopped: () => this.stopped, pause: this.pause })
    }

    stop(): void {
        this.stopped = true
        this.pause.cancel()
    }

    /** Checked first: kafkajs logs an error for a `CreateTopics` of a topic that exists. */
    private async createMissing(admin: Admin): Promise<void> {
        const existing = await admin.listTopics()
        const missing = SVT_TEST_PROCESSING_AGENT_TOPICS.filter(({ topic }) => !existing.includes(topic))
        if (!missing.length) {
            return
        }
        await admin.createTopics({
            waitForLeaders: true,
            topics: missing.map(({ topic, settings }) => ({
                topic,
                numPartitions: settings.numPartitions,
                replicationFactor: 1,
                configEntries: settings.configEntries,
            })),
        })
        this.logger.log(`Created topic(s) ${missing.map(({ topic }) => topic).join(', ')}`)
    }

    private async checkRequestTopic(admin: Admin): Promise<void> {
        const topic = SvtTestProcessingAgentKafka.TopicName.Request
        const metadata = await admin.fetchTopicMetadata({ topics: [topic] })
        const partitions = metadata.topics.find((entry) => entry.name === topic)?.partitions.length ?? 0
        if (partitions > 1) {
            this.logger.warn(
                `Topic ${topic} has ${partitions} partitions: it must have one, else two instances of one test setup can both get `
                + 'requests. Create it again with one partition.',
            )
        }
        const configs = await admin.describeConfigs({
            includeSynonyms: false,
            resources: [{ type: ConfigResourceTypes.TOPIC, name: topic, configNames: [TIMESTAMP_TYPE] }],
        })
        const timestampType = configs.resources[0]?.configEntries.find((entry) => entry.configName === TIMESTAMP_TYPE)?.configValue
        if (timestampType !== SvtTestProcessingAgentKafka.REQUEST_TOPIC_TIMESTAMP_TYPE) {
            this.logger.warn(
                `Topic ${topic} has ${TIMESTAMP_TYPE}=${timestampType ?? 'unknown'}: it must be `
                + `${SvtTestProcessingAgentKafka.REQUEST_TOPIC_TIMESTAMP_TYPE}, else the age of a request is measured with the clock of `
                + 'its sender. Set it on the topic.',
            )
        }
    }

}
