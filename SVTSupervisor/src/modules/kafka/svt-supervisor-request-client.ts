import { Logger } from '@nestjs/common'
import { ClientKafka, KafkaOptions } from '@nestjs/microservices'
import { ConsumerCrashEvent, ConsumerGroupJoinEvent } from 'kafkajs'
import { firstValueFrom, throwError, timeout } from 'rxjs'
import { SvtKafkaHeader } from 'svt-ts-types/kafka'

import { SVT_SUPERVISOR_RETRY_MS } from './svt-supervisor-kafka.models'
import { errorText, SvtSupervisorPause } from './svt-supervisor-retry'


/**
 * A client of another service over Kafka, as the Supervisor has two (the DB agent, the agents of the test setups), and its
 * DI token's base: `request` resolves with the reply envelope whatever its status, and rejects when there is no reply.
 * The client gets ready some time after the start, and can stop being ready (a crash of its consumer); a step that needs
 * it as soon as it can waits for {@link onReady} when {@link isReady} is false.
 *
 * `start` and `stop` belong to the start and the stop of the Supervisor; a client that needs no connection (a fake)
 * keeps the empty ones.
 */
export abstract class SvtSupervisorRequestClient {

    private readonly readyLogger = new Logger(SvtSupervisorRequestClient.name)
    private readonly readyListeners = new Set<() => void>()

    /** The client can send a request now. */
    abstract get isReady(): boolean

    /** Starts to connect in the background; it never delays the start of the Supervisor. */
    start(): void {
    }

    stop(): Promise<void> {
        return Promise.resolve()
    }

    /** Called each time the client becomes ready to send. Returns the function that removes the listener. */
    onReady(listener: () => void): () => void {
        this.readyListeners.add(listener)
        return () => this.readyListeners.delete(listener)
    }

    /** Tells the listeners of {@link onReady}; one that throws is logged and does not stop the others. */
    protected notifyReady(): void {
        for (const listener of [...this.readyListeners]) {
            try {
                listener()
            }
            catch (error) {
                this.readyLogger.error('A listener of a client failed', error instanceof Error ? error.stack : String(error))
            }
        }
    }

}

/** The options of a NestJS `ClientKafka`. */
export type SvtSupervisorKafkaClientOptions = NonNullable<KafkaOptions['options']>

/** What a client hears from the consumer of its `ClientKafka`. */
export type SvtSupervisorKafkaConsumerEvents = {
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
export class SvtSupervisorObservedClientKafka extends ClientKafka {

    constructor(options: SvtSupervisorKafkaClientOptions, private readonly events: SvtSupervisorKafkaConsumerEvents) {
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

/** What one {@link SvtSupervisorKafkaLink} talks to, and how. */
export type SvtSupervisorKafkaLinkSettings = {
    /** Who answers, for the log: `the DB agent`, `the agents of the test setups`. */
    peer: string
    /** The topic of the requests; the replies come on `<topic>.reply`. */
    requestTopic: string
    /** The text with which a request rejects while the link cannot send. It counts as "no reply". */
    notReadyText: string
    /** The options of each new `ClientKafka`. */
    options: () => SvtSupervisorKafkaClientOptions
    /** Builds one `ClientKafka`: the owner's, so that a spec gives a fake. */
    createClient: (options: SvtSupervisorKafkaClientOptions, events: SvtSupervisorKafkaConsumerEvents) => ClientKafka
    /** Called each time the link becomes ready to send. */
    ready: () => void
}

/**
 * The connection of a client of the Supervisor to another service: a NestJS `ClientKafka` on a request topic, which
 * reads the replies on `<request topic>.reply` with one consumer for all requests. A `ClientKafka` cannot send until its
 * consumer holds a partition of its reply topic, so the link connects in the background, tries again every 5 s, and
 * never delays the start of the Supervisor. A request before it is ready rejects with `notReadyText`; once its consumer
 * holds the partition it calls `ready`.
 *
 * - A `ClientKafka` whose `connect()` failed keeps the failed promise (it answers every later `connect()` with it), so
 *   each attempt builds a new client.
 * - A crash of its consumer makes it not ready until the consumer joins again. kafkajs starts a consumer again by itself
 *   when the error can be retried; when it does not (`restart: false`), the client is closed and a new one connects
 *   after 5 s, as the consumer of requests does.
 * - A reply that comes after its request gave up waiting finds no listener in the `ClientKafka` and is dropped.
 */
export class SvtSupervisorKafkaLink {

    private readonly pause = new SvtSupervisorPause()
    private readonly replyTopic: string
    private client?: ClientKafka
    /** The consumer of the current client holds its partition of the reply topic, and has not crashed since. */
    private holding = false
    /** The consumer of the current client crashed and kafkajs does not start it again: the client must be replaced. */
    private dead = false
    private stopped = true
    private connecting = false

    constructor(private readonly settings: SvtSupervisorKafkaLinkSettings, private readonly logger: Logger) {
        this.replyTopic = `${settings.requestTopic}.reply`
    }

    /** The client is connected and its consumer holds its partition of the reply topic. */
    get isReady(): boolean {
        return this.client !== undefined && this.holding
    }

    start(): void {
        if (!this.stopped) {
            return
        }
        this.stopped = false
        void this.connect()
    }

    async stop(): Promise<void> {
        this.stopped = true
        this.pause.cancel()
        await this.drop()
    }

    /**
     * Sends `{ type, data }` (with the header `svt_userId` when `userId` is given) and resolves with the reply envelope,
     * whatever its status. Rejects with `notReadyText` when the link cannot send, and with `timeoutText` when no reply
     * comes within `waitMs`.
     */
    async request<TReply>(
        message: { type: string; data: unknown },
        userId: number | undefined,
        waitMs: number,
        timeoutText: string,
    ): Promise<TReply> {
        const client = this.client
        if (!client || !this.isReady) {
            throw new Error(this.settings.notReadyText)
        }
        const record = userId === undefined
            ? message
            : { value: message, headers: { [SvtKafkaHeader.UserId]: String(userId) } }
        return firstValueFrom(client.send<TReply>(this.settings.requestTopic, record).pipe(
            timeout({ first: waitMs, with: () => throwError(() => new Error(timeoutText)) }),
        ))
    }

    /**
     * Connects a new client, every 5 s until it works or the Supervisor stops; a client whose consumer is dead is closed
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
                    await this.pause.wait(SVT_SUPERVISOR_RETRY_MS)
                }
                if (this.stopped) {
                    return
                }
                const connected = await this.connectOnce()
                if (connected && !this.dead) {
                    return
                }
                if (!connected) {
                    await this.pause.wait(SVT_SUPERVISOR_RETRY_MS)
                }
            }
        }
        finally {
            this.connecting = false
        }
    }

    private async connectOnce(): Promise<boolean> {
        const client: ClientKafka = this.settings.createClient(this.settings.options(), {
            joined: () => this.joined(client),
            crashed: (event) => this.crashed(client, event),
        })
        client.subscribeToResponseOf(this.settings.requestTopic)
        this.client = client
        this.holding = false
        try {
            await client.connect()
            const later = this.holding ? '' : `; it can send once it holds ${this.replyTopic}`
            this.logger.log(`The client of ${this.settings.peer} is connected${later}`)
            return true
        }
        catch (error) {
            this.logger.warn(`The client of ${this.settings.peer} could not connect (${errorText(error)}): trying again in 5 s`)
            await this.drop()
            return false
        }
    }

    /** Its consumer joined its group: ready when it holds the reply partition. */
    private joined(client: ClientKafka): void {
        if (client !== this.client) {
            return
        }
        const wasReady = this.holding
        this.holding = client.getConsumerAssignments()[this.replyTopic] !== undefined
        if (this.holding && !wasReady) {
            this.logger.log(`The client of ${this.settings.peer} can send: it holds ${this.replyTopic}`)
            this.settings.ready()
        }
    }

    private crashed(client: ClientKafka, event: ConsumerCrashEvent): void {
        if (client !== this.client) {
            return
        }
        this.holding = false
        const reason = errorText(event.payload.error)
        if (event.payload.restart) {
            this.logger.warn(`The consumer of the client of ${this.settings.peer} crashed (${reason}): kafkajs starts it again`)
            return
        }
        this.logger.error(`The consumer of the client of ${this.settings.peer} crashed and kafkajs does not start it again (${reason}): `
            + 'a new client in 5 s')
        this.dead = true
        void this.connect()
    }

    private async drop(): Promise<void> {
        const client = this.client
        this.client = undefined
        this.holding = false
        this.dead = false
        await client?.close()
            .catch((error: unknown) => this.logger.debug(`The client of ${this.settings.peer} did not close cleanly: ${errorText(error)}`))
    }

}
