import { BeforeApplicationShutdown, Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'

import { SvtWpAgentNextConfig } from '../config'
import { SvtWpAgentNextDbClient } from '../modules/db'
import { SvtWpAgentNextKafkaProducer, SvtWpAgentNextKafkaTopics, SvtWpAgentNextRequestConsumer } from '../modules/kafka'
import { SvtWpAgentNextStatePublisher } from '../modules/state'


/**
 * The start and the stop of the agent, in one place and in their order, so that a later ticket puts its steps where
 * they belong (the plan, "What can go wrong").
 *
 * Start: the topics (while the broker does not answer, every 5 s), the producer, the client of the DB agent (in the
 * background), the consumer of requests, the timer of the state. `main.ts` then listens on the HTTP port. No step ends
 * the process because the DB agent is away. The first read from the DB comes when the instance becomes active.
 *
 * Stop (`enableShutdownHooks`): the consumer of requests, the timer, the client of the DB agent, the producer.
 */
@Injectable()
export class SvtWpAgentNextLifecycle implements BeforeApplicationShutdown {

    private readonly logger = new Logger(SvtWpAgentNextLifecycle.name)
    private stopping = false

    constructor(
        private readonly configService: ConfigService<SvtWpAgentNextConfig, true>,
        private readonly topics: SvtWpAgentNextKafkaTopics,
        private readonly producer: SvtWpAgentNextKafkaProducer,
        private readonly db: SvtWpAgentNextDbClient,
        private readonly consumer: SvtWpAgentNextRequestConsumer,
        private readonly publisher: SvtWpAgentNextStatePublisher,
    ) {
    }

    /** Resolves once the consumer of requests runs, or when the agent is stopped before. */
    async start(): Promise<void> {
        this.stopping = false
        const machineName = this.configService.get('machineName', { infer: true })
        const brokers = this.configService.get('kafka', { infer: true }).brokers.join(',')
        this.logger.log(`Starting the agent of ${machineName} on the broker ${brokers}`)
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
    }

    async beforeApplicationShutdown(): Promise<void> {
        await this.stop()
    }

    async stop(): Promise<void> {
        this.stopping = true
        this.topics.stop()
        await this.consumer.stop()
        this.publisher.stop()
        await this.db.stop()
        await this.producer.disconnect()
    }

}
