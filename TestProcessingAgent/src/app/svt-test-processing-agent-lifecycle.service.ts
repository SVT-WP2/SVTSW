import { BeforeApplicationShutdown, Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'

import { SvtTestProcessingAgentConfig } from '../config'
import { SvtTestProcessingAgentDbClient, SvtTestProcessingAgentSetupReader } from '../modules/db'
import {
    SvtTestProcessingAgentInstanceService,
    SvtTestProcessingAgentKafkaProducer,
    SvtTestProcessingAgentKafkaTopics,
    SvtTestProcessingAgentRequestConsumer,
} from '../modules/kafka'
import { SvtTestProcessingAgentRuns } from '../modules/run'
import { SvtTestProcessingAgentStatePublisher } from '../modules/state'
import { SvtTestProcessingAgentTools } from '../modules/tools'


/** The stop: how long it waits for the replies of the requests that were being handled when the consumer stopped. */
const REPLIES_WAIT_MS = 5000

/**
 * The start and the stop of the agent, in one place and in their order, so that a later ticket puts its steps where
 * they belong.
 *
 * Start: the topics (while the broker does not answer, every 5 s), the producer, the client of the DB agent (in the
 * background), the consumer of requests, then the timers: the state event, the read of the setup, and the `describe` of
 * the tools (#475). `main.ts` then listens on the HTTP port. No step ends the process because the DB agent is away. The
 * first read of the setup comes when the instance becomes active and the client of the DB agent is ready, and so does
 * the record of a test that an earlier run left (`current.json`, read when the modules start).
 *
 * Stop (`enableShutdownHooks`): first the test in flight, while the instance is still active and sends its state: it is
 * aborted as by `AbortTest`, its outcome waited for, and its finish tried once (#475). Then the consumer of requests (no
 * new request arrives; the instance gives its setup up at once), the timers of the read of the setup and of the tools,
 * the reply of the requests that were in flight and one last state event, then the timer of the state, the client of
 * the DB agent, the producer.
 */
@Injectable()
export class SvtTestProcessingAgentLifecycle implements BeforeApplicationShutdown {

    private readonly logger = new Logger(SvtTestProcessingAgentLifecycle.name)
    private stopping = false

    constructor(
        private readonly configService: ConfigService<SvtTestProcessingAgentConfig, true>,
        private readonly topics: SvtTestProcessingAgentKafkaTopics,
        private readonly producer: SvtTestProcessingAgentKafkaProducer,
        private readonly db: SvtTestProcessingAgentDbClient,
        private readonly consumer: SvtTestProcessingAgentRequestConsumer,
        private readonly publisher: SvtTestProcessingAgentStatePublisher,
        private readonly instance: SvtTestProcessingAgentInstanceService,
        private readonly reader: SvtTestProcessingAgentSetupReader,
        private readonly tools: SvtTestProcessingAgentTools,
        private readonly runs: SvtTestProcessingAgentRuns,
    ) {
    }

    /** Resolves once the consumer of requests runs and the timers run, or when the agent is stopped before. */
    async start(): Promise<void> {
        this.stopping = false
        const testSetupId = this.configService.get('testSetupId', { infer: true })
        const brokers = this.configService.get('kafka', { infer: true }).brokers.join(',')
        this.logger.log(`Starting the agent of test setup ${testSetupId} on the broker ${brokers}`)
        if (!(await this.topics.ensure()) || this.stopping) {
            return
        }
        await this.producer.connect()
        if (this.stopping) {
            return
        }
        this.db.start()
        await this.consumer.start()
        if (this.stopping) {
            return
        }
        this.publisher.start()
        this.reader.start()
        this.tools.start()
    }

    async beforeApplicationShutdown(): Promise<void> {
        await this.stop()
    }

    async stop(): Promise<void> {
        this.stopping = true
        // The test in flight first, while the state events still go: its abort, its outcome, one try of its finish.
        await this.runs.stop()
        // The consumer leaves its group then: the instance is not active after it, but its last state event still goes.
        const wasActive = this.instance.isActive
        this.topics.stop()
        await this.consumer.stop()
        this.reader.stop()
        this.tools.stop()
        await this.consumer.settle(REPLIES_WAIT_MS)
        await this.publisher.last(wasActive)
        await this.db.stop()
        await this.producer.disconnect()
    }

}
