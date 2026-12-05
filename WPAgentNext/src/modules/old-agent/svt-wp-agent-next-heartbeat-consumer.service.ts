import { Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Consumer, ConsumerCrashEvent, EachMessagePayload, Kafka, logLevel } from 'kafkajs'

import { SvtWpAgentNextConfig } from '../../config'
import { errorText, SVT_WP_AGENT_NEXT_RETRY_MS, SvtWpAgentNextKafkaFactory, SvtWpAgentNextPause } from '../kafka'

import {
    readSvtWpAgentNextOldAgentHeartbeat,
    SVT_WP_AGENT_NEXT_OLD_AGENT_TOPIC,
    SVT_WP_AGENT_NEXT_OLD_AGENT_TOPIC_CHECK_MS,
    SvtWpAgentNextOldAgentHeartbeat,
    svtWpAgentNextOldAgentGroupId,
} from './svt-wp-agent-next-old-agent.models'


/** What the agent knows of the topic of the heartbeats: not looked yet (or stopped), not on the broker, there. */
export type SvtWpAgentNextHeartbeatTopic = 'unknown' | 'missing' | 'present'

/**
 * The second consumer of the agent (#431): it reads the heartbeats of the old WPAgent on `svt.wp-agent.heartbeat`, so
 * that the agent sees an old listener that drives the same machine (A16 of the plan). A plain kafkajs consumer.
 *
 * - **It keeps nothing.** Its group is new for each consumer (`svt-wp-agent-next.<machine>.old-agent.<8 hex>`), it starts
 *   at the end of the topic (`fromBeginning: false`) and never commits (`autoCommit: false`): it sees every heartbeat
 *   from its join on.
 * - **It never creates the topic.** kafkajs creates a missing topic at `subscribe` unless the consumer has
 *   `allowAutoTopicCreation: false`; this one has it. Before it subscribes, it asks the broker (an admin client) whether
 *   the topic exists; while it does not, it looks again every 30 s, and subscribes when it appears. While the broker does
 *   not answer, it tries again every 5 s.
 * - **A crash** follows the rule of the consumer of requests (#428): when kafkajs starts it again (`restart: true`),
 *   nothing; else one new consumer (with a new group) after 5 s, after a new look for the topic.
 * - It runs while the instance keeps its machine (`SvtWpAgentNextOldAgentGuard` starts and stops it).
 *
 * It reads the records and gives each heartbeat that can be read to its listeners; which heartbeat is for this machine
 * is the guard's to decide.
 */
@Injectable()
export class SvtWpAgentNextHeartbeatConsumer {

    private readonly logger = new Logger(SvtWpAgentNextHeartbeatConsumer.name)
    private readonly machineName: string
    private readonly pause = new SvtWpAgentNextPause()
    private readonly listeners = new Set<(heartbeat: SvtWpAgentNextOldAgentHeartbeat) => void>()
    private kafka?: Kafka
    private consumer?: Consumer
    /** Grows with every start and stop: a loop of an earlier start ends. */
    private epoch = 0
    private running = false
    private replacing = false
    private topicState: SvtWpAgentNextHeartbeatTopic = 'unknown'
    private joinedAtMs: number | null = null
    private missingSaid = false
    private disconnecting: Promise<void> = Promise.resolve()

    constructor(
        configService: ConfigService<SvtWpAgentNextConfig, true>,
        private readonly kafkaFactory: SvtWpAgentNextKafkaFactory,
    ) {
        this.machineName = configService.get('machineName', { infer: true })
    }

    /** Whether the topic of the heartbeats is on the broker, as the last look found. */
    get topic(): SvtWpAgentNextHeartbeatTopic {
        return this.topicState
    }

    /** `Date.now()` of the last join of the group of the consumer that runs, or `null` while none is in its group. */
    get listeningSince(): number | null {
        return this.joinedAtMs
    }

    get isRunning(): boolean {
        return this.running
    }

    /** Called with each heartbeat that can be read. Returns the function that removes the listener. */
    onHeartbeat(listener: (heartbeat: SvtWpAgentNextOldAgentHeartbeat) => void): () => void {
        this.listeners.add(listener)
        return () => this.listeners.delete(listener)
    }

    /** Looks for the topic and subscribes when it is there; returns at once. A second start while it runs does nothing. */
    start(): void {
        if (this.running) {
            return
        }
        this.running = true
        this.epoch += 1
        this.logger.log(`Listening for heartbeats of the old WPAgent for ${this.machineName} on ${SVT_WP_AGENT_NEXT_OLD_AGENT_TOPIC}`)
        void this.run(this.epoch)
    }

    /** Ends the consumer (it leaves its group); resolves once it is disconnected. */
    stop(): Promise<void> {
        if (this.running) {
            this.logger.log(`No more listening for heartbeats of the old WPAgent for ${this.machineName}`)
        }
        this.running = false
        this.epoch += 1
        this.pause.cancel()
        this.topicState = 'unknown'
        this.joinedAtMs = null
        const consumer = this.consumer
        this.consumer = undefined
        if (consumer) {
            this.disconnecting = Promise.all([this.disconnecting, this.disconnect(consumer)]).then(() => undefined)
        }
        return this.disconnecting
    }

    /** One record of the topic; returns at once and never rejects. */
    readonly eachMessage = ({ message }: Pick<EachMessagePayload, 'message'>): Promise<void> => {
        const heartbeat = readSvtWpAgentNextOldAgentHeartbeat(message.value)
        if (!heartbeat) {
            this.logger.debug(`A record of ${SVT_WP_AGENT_NEXT_OLD_AGENT_TOPIC} that cannot be read as a heartbeat: skipped`)
            return Promise.resolve()
        }
        for (const listener of [...this.listeners]) {
            try {
                listener(heartbeat)
            }
            catch (error) {
                this.logger.error('A listener of the heartbeats failed', error instanceof Error ? error.stack : String(error))
            }
        }
        return Promise.resolve()
    }

    /** Until the consumer runs: looks for the topic (every 30 s while missing, every 5 s while the broker does not answer). */
    private async run(epoch: number): Promise<void> {
        const current = () => this.running && epoch === this.epoch
        while (current()) {
            let exists: boolean
            try {
                exists = await this.topicExists()
            }
            catch (error) {
                this.logger.warn(`Looking for ${SVT_WP_AGENT_NEXT_OLD_AGENT_TOPIC} failed (${errorText(error)}): trying again in `
                    + `${SVT_WP_AGENT_NEXT_RETRY_MS / 1000} s`)
                await this.pause.wait(SVT_WP_AGENT_NEXT_RETRY_MS)
                continue
            }
            if (!current()) {
                return
            }
            if (!exists) {
                this.topicState = 'missing'
                if (!this.missingSaid) {
                    this.missingSaid = true
                    this.logger.log(`The broker has no topic ${SVT_WP_AGENT_NEXT_OLD_AGENT_TOPIC}: no old WPAgent has run on it. The agent `
                        + `looks for it every ${SVT_WP_AGENT_NEXT_OLD_AGENT_TOPIC_CHECK_MS / 1000} s and never creates it`)
                }
                await this.pause.wait(SVT_WP_AGENT_NEXT_OLD_AGENT_TOPIC_CHECK_MS)
                continue
            }
            this.topicState = 'present'
            this.missingSaid = false
            try {
                await this.startConsumer(epoch)
                return
            }
            catch (error) {
                this.logger.warn(`Starting the consumer of heartbeats failed (${errorText(error)}): trying again in `
                    + `${SVT_WP_AGENT_NEXT_RETRY_MS / 1000} s`)
                await this.pause.wait(SVT_WP_AGENT_NEXT_RETRY_MS)
            }
        }
    }

    /** Asks the broker for the list of its topics (the admin client of kafkajs never creates a topic). */
    private async topicExists(): Promise<boolean> {
        const admin = this.kafkaFactory.create('-admin', logLevel.NOTHING).admin()
        await admin.connect()
        try {
            return (await admin.listTopics()).includes(SVT_WP_AGENT_NEXT_OLD_AGENT_TOPIC)
        }
        finally {
            await admin.disconnect().catch(() => undefined)
        }
    }

    private async startConsumer(epoch: number): Promise<void> {
        this.kafka ??= this.kafkaFactory.create('-old-agent')
        const groupId = svtWpAgentNextOldAgentGroupId(this.machineName)
        const consumer = this.kafka.consumer({ groupId, allowAutoTopicCreation: false })
        const current = () => this.consumer === consumer
        consumer.on(consumer.events.GROUP_JOIN, () => {
            if (current()) {
                this.joinedAtMs = Date.now()
            }
        })
        consumer.on(consumer.events.CRASH, (event) => {
            if (current()) {
                void this.crashed(consumer, event, epoch)
            }
        })
        consumer.on(consumer.events.STOP, () => {
            if (current()) {
                this.joinedAtMs = null
            }
        })
        this.consumer = consumer
        try {
            await consumer.connect()
            await consumer.subscribe({ topic: SVT_WP_AGENT_NEXT_OLD_AGENT_TOPIC, fromBeginning: false })
            await consumer.run({ autoCommit: false, eachMessage: this.eachMessage })
        }
        catch (error) {
            if (current()) {
                this.consumer = undefined
            }
            await this.disconnect(consumer)
            throw error
        }
        if (!current() || epoch !== this.epoch) {
            // Stopped (or replaced) while it joined: it must not run on.
            await this.disconnect(consumer)
            return
        }
        this.logger.log(`Consuming ${SVT_WP_AGENT_NEXT_OLD_AGENT_TOPIC} as group ${groupId}`)
    }

    private async crashed(consumer: Consumer, event: ConsumerCrashEvent, epoch: number): Promise<void> {
        this.joinedAtMs = null
        const reason = errorText(event.payload.error)
        if (event.payload.restart) {
            this.logger.warn(`The consumer of heartbeats crashed (${reason}): kafkajs starts it again`)
            return
        }
        if (this.replacing || !this.running || epoch !== this.epoch) {
            return
        }
        this.replacing = true
        try {
            this.logger.error(`The consumer of heartbeats crashed and kafkajs does not start it again (${reason}): a new one in `
                + `${SVT_WP_AGENT_NEXT_RETRY_MS / 1000} s`)
            this.consumer = undefined
            // Also clears a restart that kafkajs may have planned.
            await this.disconnect(consumer)
            await this.pause.wait(SVT_WP_AGENT_NEXT_RETRY_MS)
            if (this.running && epoch === this.epoch) {
                await this.run(epoch)
            }
        }
        finally {
            this.replacing = false
        }
    }

    private disconnect(consumer: Consumer): Promise<void> {
        return consumer.disconnect()
            .catch((error: unknown) => this.logger.debug(`The consumer of heartbeats did not disconnect cleanly: ${errorText(error)}`))
    }

}
