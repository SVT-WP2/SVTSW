import { BeforeApplicationShutdown, Injectable, Logger, Optional } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'

import { SvtWpAgentNextConfig } from '../config'
import { SvtWpAgentNextDbClient } from '../modules/db'
import {
    SvtWpAgentNextInstanceService,
    SvtWpAgentNextKafkaProducer,
    SvtWpAgentNextKafkaTopics,
    SvtWpAgentNextRequestConsumer,
} from '../modules/kafka'
import { SvtWpAgentNextHeartbeatConsumer } from '../modules/old-agent'
import { SvtWpAgentNextSessions } from '../modules/sessions'
import { SvtWpAgentNextStatePublisher } from '../modules/state'
import { SvtWpAgentNextToolCommands, SvtWpAgentNextToolProcess } from '../modules/tool'


/** The stop: how long it waits for the replies of the requests that were being handled when the tool ended. */
const REPLIES_WAIT_MS = 5000

/**
 * The start and the stop of the agent, in one place and in their order, so that a later ticket puts its steps where
 * they belong (the plan, "What can go wrong").
 *
 * Start: the topics (while the broker does not answer, every 5 s), the producer, the client of the DB agent (in the
 * background), the consumer of requests, the timer of the state, then the tool (#429): `describe` for the command list,
 * and `wptool serve`, which keeps running on its own. `main.ts` then listens on the HTTP port. No step ends the process
 * because the DB agent or the tool is away. The first read from the DB comes when the instance becomes active.
 *
 * Stop (`enableShutdownHooks`): the consumer of requests (no new command arrives; the instance gives its machine up at
 * once: `Disconnect` while connected, after the command in flight), the consumer of the old WPAgent's heartbeats (#431),
 * the open session (#432: `AgentRestart`, at most 3 s; only when the instance kept the machine), the tool (the
 * requests that wait are rejected; `Shutdown`, or the end of its input while a request runs; then the signals), the
 * reply of the request that was in flight and one last state event, then the timer, the client of the DB agent, the
 * producer. The consumer of heartbeats is started by the guard when the instance becomes active.
 *
 * The mock (#441) uses this class too, with no tool module and no sessions module: it has neither
 * `SvtWpAgentNextToolProcess`, `SvtWpAgentNextToolCommands` nor `SvtWpAgentNextSessions`, and their steps are skipped.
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
        private readonly instance: SvtWpAgentNextInstanceService,
        @Optional() private readonly tool?: SvtWpAgentNextToolProcess,
        @Optional() private readonly commands?: SvtWpAgentNextToolCommands,
        @Optional() private readonly heartbeats?: SvtWpAgentNextHeartbeatConsumer,
        @Optional() private readonly sessions?: SvtWpAgentNextSessions,
    ) {
    }

    /** Resolves once the consumer of requests runs and the tool is starting, or when the agent is stopped before. */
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
        // A standby instance runs its tool too: the tool connects to nothing by itself.
        void this.commands?.refresh()
        this.tool?.start()
    }

    async beforeApplicationShutdown(): Promise<void> {
        await this.stop()
    }

    async stop(): Promise<void> {
        this.stopping = true
        // The consumer leaves its group first: the instance is not active after it, but its last state event still goes.
        const wasActive = this.instance.isActive
        const keptMachine = this.instance.keepsMachine
        this.topics.stop()
        // The instance gives its machine up here: Disconnect while connected, and the end of the consumer of heartbeats.
        await this.consumer.stop()
        await this.heartbeats?.stop()
        // Whoever held the machine takes control again after the restart (A10): the agent no longer knows what ran.
        await this.sessions?.closeAtStop(keptMachine)
        this.commands?.stop()
        await this.tool?.stop()
        await this.consumer.settle(REPLIES_WAIT_MS)
        await this.publisher.last(wasActive)
        await this.db.stop()
        await this.producer.disconnect()
    }

}
