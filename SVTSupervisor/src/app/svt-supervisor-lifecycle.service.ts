import { BeforeApplicationShutdown, Inject, Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'

import { SvtSupervisorConfig } from '../config'
import { SvtSupervisorAgents, SvtSupervisorAgentsClient } from '../modules/agents'
import { SvtSupervisorDbClient } from '../modules/db'
import {
    SVT_SUPERVISOR_INSTANCE_ID,
    SvtSupervisorInstanceService,
    SvtSupervisorKafkaProducer,
    SvtSupervisorKafkaTopics,
    SvtSupervisorRequestConsumer,
} from '../modules/kafka'
import { SvtSupervisorStatePublisher } from '../modules/state'


/** The stop: how long it waits for the replies of the requests that were being handled when the consumer stopped. */
const REPLIES_WAIT_MS = 5000

/**
 * The start and the stop of the Supervisor, in one place and in their order, so that a later ticket puts its steps where
 * they belong.
 *
 * Start: the topics (while the broker does not answer, every 5 s), the producer, the client of the DB agent and the
 * client of the agents (both in the background), the consumer of the states of the agents (in the background: it runs in
 * every instance, active or standby), the consumer of requests, then the timer of the state event. `main.ts` then listens
 * on the HTTP port. No step ends the process because the DB agent or an agent is away. The loops of the setups and the
 * reads of the queue start when the instance becomes active (`SvtSupervisorSetups` listens to `onActive`), and stop when
 * it gives its work up (`onRelease`; the stop of the consumer of requests gives it up at once).
 *
 * Stop (`enableShutdownHooks`): the consumer of requests (no new request arrives; the instance gives its work up at once:
 * the loops stop, nothing new is sent), the replies of the requests that were in flight and one last state event, then
 * the timer of the state; then the consumer of the states of the agents, the client of the DB agent and the client of
 * the agents at the same time (each waits for its fetch in flight), and the producer.
 *
 * The time of a stop: each kafkajs consumer waits for its fetch in flight when it leaves its group, up to its
 * `maxWaitTimeInMs` (5 s for the consumer of requests and for the client of the DB agent, 1 s for the watch of the agents
 * and the client of the agents). The reply of a request in flight may add up to 5 s (`settle`), and the last event up to
 * 5 s. A `CancelTests` can take about 25 s (up to `cancelStartWaitMs` for a start, the DB agent, up to `abortWaitMs` for
 * its aborts): one in flight at a stop can lose its reply, because the clients stop after the settle. The DB guards
 * every write of it (`FinishQueuedSvtTests` ends only a waiting test); the person sees the outcome in the list of the tests.
 */
@Injectable()
export class SvtSupervisorLifecycle implements BeforeApplicationShutdown {

    private readonly logger = new Logger(SvtSupervisorLifecycle.name)
    private stopping = false

    constructor(
        private readonly configService: ConfigService<SvtSupervisorConfig, true>,
        private readonly topics: SvtSupervisorKafkaTopics,
        private readonly producer: SvtSupervisorKafkaProducer,
        private readonly db: SvtSupervisorDbClient,
        private readonly agents: SvtSupervisorAgents,
        private readonly agentsClient: SvtSupervisorAgentsClient,
        private readonly consumer: SvtSupervisorRequestConsumer,
        private readonly publisher: SvtSupervisorStatePublisher,
        private readonly instance: SvtSupervisorInstanceService,
        @Inject(SVT_SUPERVISOR_INSTANCE_ID) private readonly instanceId: string,
    ) {
    }

    /** Resolves once the consumer of requests runs and the timer of the state runs, or when the Supervisor is stopped before. */
    async start(): Promise<void> {
        this.stopping = false
        const brokers = this.configService.get('kafka', { infer: true }).brokers.join(',')
        this.logger.log(`Starting the Supervisor on the broker ${brokers}, as the instance ${this.instanceId}`)
        // The topics of the agents too: a subscribe to a topic that is not there would make the broker create it with its defaults.
        if (!(await this.topics.ensure()) || this.stopping) {
            return
        }
        await this.producer.connect()
        if (this.stopping) {
            return
        }
        this.db.start()
        this.agentsClient.start()
        this.agents.start()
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
        // The consumer leaves its group: the instance is not active after it, but its last state event still goes.
        const wasActive = this.instance.isActive
        this.topics.stop()
        await this.consumer.stop()
        await this.consumer.settle(REPLIES_WAIT_MS)
        await this.publisher.last(wasActive)
        // All three leave their groups and wait for their fetch in flight: side by side, not one after the other.
        await Promise.all([this.agents.stop(), this.db.stop(), this.agentsClient.stop()])
        await this.producer.disconnect()
    }

}
