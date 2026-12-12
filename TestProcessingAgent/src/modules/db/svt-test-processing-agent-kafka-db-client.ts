import { randomUUID } from 'node:crypto'

import { Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { ClientKafka, KafkaOptions } from '@nestjs/microservices'
import { ConsumerCrashEvent, ConsumerGroupJoinEvent, logLevel, Partitioners } from 'kafkajs'
import { firstValueFrom, throwError, timeout } from 'rxjs'
import { SvtDbAgentKafka, SvtKafkaHeader } from 'svt-ts-types/kafka'

import { SvtTestProcessingAgentConfig } from '../../config'
import {
    errorText,
    SVT_TEST_PROCESSING_AGENT_RETRY_MS,
    svtTestProcessingAgentClientId,
    svtTestProcessingAgentGroupId,
    SvtTestProcessingAgentPause,
} from '../kafka'

import {
    SVT_TEST_PROCESSING_AGENT_DB_NOT_READY,
    SvtTestProcessingAgentDbClient,
    SvtTestProcessingAgentDbReply,
    SvtTestProcessingAgentDbRequestOptions,
} from './svt-test-processing-agent-db-client'


export type SvtTestProcessingAgentDbClientOptions = NonNullable<KafkaOptions['options']>

/**
 * The options of the `ClientKafka` of the DB agent. The size limits are those of the BFF's clients of the DB agent
 * (`epic-asics.module.ts`): every client reads every reply of the shared reply topic, also the large lists that other
 * services asked for.
 *
 * The client id is `svt-test-processing-agent.<setup id>` and NestJS appends `-client`. The group id adds the instance id
 * (`svt-test-processing-agent.<setup id>.<instance>-client`): the reply topic has one partition, and a client can send
 * only while its consumer holds it. With one group for both instances of one setup (active and standby), one of the two
 * clients would never get the partition, and an instance that becomes active could be left without a client. The
 * consumer never commits an offset, so the broker forgets the group of an instance that stopped, and a new client starts
 * at the end of the reply topic.
 */
export function buildSvtTestProcessingAgentDbClientOptions(
    testSetupId: number,
    instanceId: string,
    brokers: string[],
): SvtTestProcessingAgentDbClientOptions {
    return {
        client: {
            clientId: svtTestProcessingAgentClientId(testSetupId),
            brokers,
            logLevel: logLevel.WARN,
        },
        producer: {
            createPartitioner: Partitioners.DefaultPartitioner,
        },
        consumer: {
            groupId: `${svtTestProcessingAgentGroupId(testSetupId)}.${instanceId}`,
            maxBytes: 20971520,
            maxBytesPerPartition: 20971520,
        },
        run: {
            autoCommit: false,
        },
    }
}

/** What the DB client hears from the consumer of its `ClientKafka`. */
export type SvtTestProcessingAgentDbClientConsumerEvents = {
    /** The consumer joined its group; its assignments are set. */
    joined: () => void
    /** The consumer crashed: kafkajs starts it again when `restart` is true. */
    crashed: (event: ConsumerCrashEvent) => void
}

/**
 * A `ClientKafka` that tells its owner when its consumer joins its group (after NestJS has noted the partitions it holds)
 * and when it crashes. NestJS listens to `GROUP_JOIN` with `setConsumerAssignments`, and adds its consumer listeners in
 * `registerConsumerEventListeners`, before the consumer connects.
 */
class SvtTestProcessingAgentObservedClientKafka extends ClientKafka {

    constructor(options: SvtTestProcessingAgentDbClientOptions, private readonly events: SvtTestProcessingAgentDbClientConsumerEvents) {
        super(options)
    }

    protected override setConsumerAssignments(data: ConsumerGroupJoinEvent): void {
        super.setConsumerAssignments(data)
        this.events.joined()
    }

    protected override registerConsumerEventListeners(): void {
        super.registerConsumerEventListeners()
        const consumer = this._consumer
        consumer?.on(consumer.events.CRASH, (event) => this.events.crashed(event))
    }

}

/**
 * The client of the DB agent over Kafka: a NestJS `ClientKafka` on `svt.db-agent.request`. A `ClientKafka` cannot send
 * until its consumer holds a partition of its reply topic, so the client connects in the background, tries again every
 * 5 s, and never delays the start of the agent. A request before it is ready rejects with `The DB client is not ready`;
 * once its consumer holds the partition it tells the listeners of `onReady`.
 *
 * - A `ClientKafka` whose `connect()` failed keeps the failed promise (it answers every later `connect()` with it), so
 *   each attempt builds a new client.
 * - A crash of its consumer makes it not ready until the consumer joins again. kafkajs starts a consumer again by itself
 *   when the error can be retried; when it does not (`restart: false`), the client is closed and a new one connects
 *   after 5 s, as the consumer of requests does.
 */
@Injectable()
export class SvtTestProcessingAgentKafkaDbClient extends SvtTestProcessingAgentDbClient {

    private readonly logger = new Logger(SvtTestProcessingAgentKafkaDbClient.name)
    private readonly pause = new SvtTestProcessingAgentPause()
    private readonly testSetupId: number
    private readonly brokers: string[]
    private readonly timeoutMs: number
    /** Names the consumer group of this run of the agent. */
    private readonly instanceId = randomUUID().slice(0, 8)
    private client?: ClientKafka
    /** The consumer of the current client holds its partition of the reply topic, and has not crashed since. */
    private ready = false
    /** The consumer of the current client crashed and kafkajs does not start it again: the client must be replaced. */
    private dead = false
    private stopped = true
    private connecting = false

    constructor(configService: ConfigService<SvtTestProcessingAgentConfig, true>) {
        super()
        this.testSetupId = configService.get('testSetupId', { infer: true })
        this.brokers = configService.get('kafka', { infer: true }).brokers
        this.timeoutMs = configService.get('dbTimeoutMs', { infer: true })
    }

    /** The client is connected and its consumer holds its partition of the reply topic. */
    override get isReady(): boolean {
        return this.client !== undefined && this.ready
    }

    override start(): void {
        if (!this.stopped) {
            return
        }
        this.stopped = false
        void this.connect()
    }

    override async stop(): Promise<void> {
        this.stopped = true
        this.pause.cancel()
        await this.drop()
    }

    async request(
        type: string,
        data: Record<string, unknown>,
        options: SvtTestProcessingAgentDbRequestOptions = {},
    ): Promise<SvtTestProcessingAgentDbReply> {
        const client = this.client
        if (!client || !this.isReady) {
            throw new Error(SVT_TEST_PROCESSING_AGENT_DB_NOT_READY)
        }
        const message = { type, data }
        const record = options.userId === undefined
            ? message
            : { value: message, headers: { [SvtKafkaHeader.UserId]: String(options.userId) } }
        return firstValueFrom(client.send<SvtTestProcessingAgentDbReply>(SvtDbAgentKafka.TopicName.Request, record).pipe(
            timeout({
                first: this.timeoutMs,
                with: () => throwError(() => new Error(`The DB agent did not answer within ${this.timeoutMs} ms`)),
            }),
        ))
    }

    /** Builds one `ClientKafka`; a test gives a fake. */
    protected createClient(
        options: SvtTestProcessingAgentDbClientOptions,
        events: SvtTestProcessingAgentDbClientConsumerEvents,
    ): ClientKafka {
        return new SvtTestProcessingAgentObservedClientKafka(options, events)
    }

    /**
     * Connects a new client, every 5 s until it works or the agent stops; a client whose consumer is dead is closed
     * first, 5 s before the next one. One loop at a time: a crash while it runs is seen by the loop.
     */
    private async connect(): Promise<void> {
        if (this.connecting) {
            return
        }
        this.connecting = true
        try {
            for (;;) {
                if (this.dead) {
                    await this.drop()
                    await this.pause.wait(SVT_TEST_PROCESSING_AGENT_RETRY_MS)
                }
                if (this.stopped) {
                    return
                }
                const connected = await this.connectOnce()
                if (connected && !this.dead) {
                    return
                }
                if (!connected) {
                    await this.pause.wait(SVT_TEST_PROCESSING_AGENT_RETRY_MS)
                }
            }
        }
        finally {
            this.connecting = false
        }
    }

    private async connectOnce(): Promise<boolean> {
        const options = buildSvtTestProcessingAgentDbClientOptions(this.testSetupId, this.instanceId, this.brokers)
        const client: ClientKafka = this.createClient(options, {
            joined: () => this.joined(client),
            crashed: (event) => this.crashed(client, event),
        })
        client.subscribeToResponseOf(SvtDbAgentKafka.TopicName.Request)
        this.client = client
        this.ready = false
        try {
            await client.connect()
            const later = this.ready ? '' : `; it can send once it holds ${SvtDbAgentKafka.TopicName.RequestReply}`
            this.logger.log(`The client of the DB agent is connected${later}`)
            return true
        }
        catch (error) {
            this.logger.warn(`The client of the DB agent could not connect (${errorText(error)}): trying again in 5 s`)
            await this.drop()
            return false
        }
    }

    /** Its consumer joined its group: ready when it holds the reply partition. */
    private joined(client: ClientKafka): void {
        if (client !== this.client) {
            return
        }
        const wasReady = this.ready
        this.ready = client.getConsumerAssignments()[SvtDbAgentKafka.TopicName.RequestReply] !== undefined
        if (this.ready && !wasReady) {
            this.logger.log(`The client of the DB agent can send: it holds ${SvtDbAgentKafka.TopicName.RequestReply}`)
            this.notifyReady()
        }
    }

    private crashed(client: ClientKafka, event: ConsumerCrashEvent): void {
        if (client !== this.client) {
            return
        }
        this.ready = false
        const reason = errorText(event.payload.error)
        if (event.payload.restart) {
            this.logger.warn(`The consumer of the DB client crashed (${reason}): kafkajs starts it again`)
            return
        }
        this.logger.error(`The consumer of the DB client crashed and kafkajs does not start it again (${reason}): a new client in 5 s`)
        this.dead = true
        void this.connect()
    }

    private async drop(): Promise<void> {
        const client = this.client
        this.client = undefined
        this.ready = false
        this.dead = false
        await client?.close()
            .catch((error: unknown) => this.logger.debug(`The client of the DB agent did not close cleanly: ${errorText(error)}`))
    }

}
