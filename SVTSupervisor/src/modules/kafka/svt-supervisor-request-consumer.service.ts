import { Injectable, Logger } from '@nestjs/common'
import { Assignment, Consumer, ConsumerCrashEvent, EachMessagePayload, Kafka } from 'kafkajs'
import { EpicSupervisorReplyStatus } from 'svt-ts-types'
import { SvtSupervisorKafka } from 'svt-ts-types/kafka'

import { failureReply, replyTypeOf, SvtSupervisorDispatcher, SvtSupervisorReply } from '../dispatch'

import { svtSupervisorHolderAssigner } from './svt-supervisor-holder-assigner'
import { SvtSupervisorInstanceService } from './svt-supervisor-instance.service'
import { SvtSupervisorKafkaProducer } from './svt-supervisor-kafka-producer.service'
import { SvtSupervisorKafkaFactory } from './svt-supervisor-kafka.factory'
import { SVT_SUPERVISOR_ID, SVT_SUPERVISOR_RETRY_MS, SVT_SUPERVISOR_SESSION_TIMEOUT_MS } from './svt-supervisor-kafka.models'
import { buildReplyRecord } from './svt-supervisor-reply-writer'
import { correlationForLog, typeForLog, userForLog } from './svt-supervisor-request-log'
import { readRequestRecord, SvtSupervisorRequestRecord } from './svt-supervisor-request-record'
import { errorText, keepTrying, SvtSupervisorPause } from './svt-supervisor-retry'
import { SvtSupervisorSeenRequests } from './svt-supervisor-seen-requests'


/**
 * Why a request of this age is refused, or `null` when it may run. The time stamp of the record is the broker's time of
 * writing (`LogAppendTime`).
 */
export function ageRefusal(timestampMs: number | null, nowMs: number): string | null {
    if (timestampMs === null) {
        // kafkajs gives every record a time stamp; a record without one is taken as new.
        return null
    }
    const ageMs = nowMs - timestampMs
    if (ageMs > SvtSupervisorKafka.MAX_REQUEST_AGE_MS) {
        return `The request is too old (${Math.round(ageMs / 1000)} s): send it again`
    }
    if (ageMs < -SvtSupervisorKafka.MAX_REQUEST_AGE_MS) {
        return `The clocks of the broker and the Supervisor differ by ${Math.round(-ageMs / 1000)} s`
    }
    return null
}

/**
 * The consumer of `svt.supervisor.request`: a plain kafkajs consumer, not a NestJS `@MessagePattern` (as in WPAgentNext,
 * its A6, and in the agent of a test setup). NestJS runs the handler inside the consumer loop: a long handler would drop
 * the consumer from its group, and the request would be read again.
 *
 * - **At most once.** The group `svt-supervisor` is fixed, and the Supervisor never commits an offset
 *   (`autoCommit: false`, no `commitOffsets`). So the group has no stored offset: at every join the consumer starts at
 *   the end of the topic, and a restart reads only new records. A request can be lost in such a moment (its sender has a
 *   timeout); a record is never read twice. A correlation id that was taken before is dropped, and a request older than
 *   30 s by the broker's clock is refused.
 * - **One instance is the Supervisor.** The topic has one partition; the instance whose consumer holds it is active
 *   (`SvtSupervisorInstanceService`), the others wait. The partition stays with its holder (`svtSupervisorHolderAssigner`).
 * - **No routing.** A request names no setup: every request that can be read is for this Supervisor.
 * - **`eachMessage` returns at once.** It reads the record and hands the request to the dispatcher without waiting for
 *   it. Nothing is thrown out of it; the request's promise ends in a `catch` that logs.
 * - **A crash.** When kafkajs starts the consumer again by itself (`restart: true`), the Supervisor does nothing. Else it
 *   disconnects that consumer, waits 5 s, and builds one new consumer with the same group. There is never more than one.
 *   Either way the instance is `joining` meanwhile: it keeps its work for 30 s and starts nothing until it is active
 *   again (`SvtSupervisorInstanceService.keepsWork`).
 */
@Injectable()
export class SvtSupervisorRequestConsumer {

    private readonly logger = new Logger(SvtSupervisorRequestConsumer.name)
    private readonly groupId = SVT_SUPERVISOR_ID
    private readonly seen = new SvtSupervisorSeenRequests()
    private readonly pause = new SvtSupervisorPause()
    /** The requests that are being handled or answered: the stop waits for their replies (`settle`). */
    private readonly handling = new Set<Promise<void>>()
    private kafka?: Kafka
    private consumer?: Consumer
    /** The number of the current consumer: the events of an older one are ignored. */
    private generation = 0
    /** The partitions of the request topic that the current consumer holds. */
    private held: number[] = []
    private stopped = true
    private replacing = false

    constructor(
        private readonly kafkaFactory: SvtSupervisorKafkaFactory,
        private readonly dispatcher: SvtSupervisorDispatcher,
        private readonly producer: SvtSupervisorKafkaProducer,
        private readonly instance: SvtSupervisorInstanceService,
    ) {
    }

    /** How many consumers this service has built: one, plus one after each crash that kafkajs did not restart. */
    get consumersBuilt(): number {
        return this.generation
    }

    /**
     * Builds the consumer and runs it; while the broker does not answer, tries again every 5 s. Resolves once the
     * consumer has joined its group (or the Supervisor was stopped).
     */
    async start(): Promise<void> {
        this.stopped = false
        await this.startConsumer()
    }

    async stop(): Promise<void> {
        this.stopped = true
        this.pause.cancel()
        const consumer = this.consumer
        this.consumer = undefined
        this.generation += 1
        this.held = []
        // The stop of the Supervisor: the instance gives its work up at once (not after the 30 s of a crash).
        this.instance.stop()
        await consumer?.disconnect()
            .catch((error: unknown) => this.logger.debug(`The consumer did not disconnect cleanly: ${errorText(error)}`))
    }

    /**
     * Waits until every request that was taken has been answered (its reply sent, or found not sendable), at most
     * `limitMs`. The stop calls it after the stop of the consumer: the reply of a request that was in flight still goes out.
     */
    async settle(limitMs: number): Promise<void> {
        if (!this.handling.size) {
            return
        }
        let timer: NodeJS.Timeout | undefined
        const limit = new Promise<void>((resolve) => {
            timer = setTimeout(resolve, limitMs)
        })
        await Promise.race([Promise.allSettled([...this.handling]), limit])
        clearTimeout(timer)
        if (this.handling.size) {
            this.logger.warn(`${this.handling.size} request(s) not answered within ${limitMs / 1000} s of the stop`)
        }
    }

    /**
     * For the specs only (the Supervisor never calls it): the consumer stops fetching the request topic, but stays a
     * member of its group (kafkajs goes on sending its heartbeats). A record that arrives meanwhile waits in the topic, as
     * it does for a consumer that is behind, until {@link resumeFetchingForSpecs}: the e2e spec makes a request older
     * than 30 s this way, because the topic keeps the broker's time stamps.
     */
    pauseFetchingForSpecs(): void {
        this.consumer?.pause([{ topic: SvtSupervisorKafka.TopicName.Request }])
    }

    /** For the specs only: the consumer fetches the request topic again, from where it stopped. */
    resumeFetchingForSpecs(): void {
        this.consumer?.resume([{ topic: SvtSupervisorKafka.TopicName.Request }])
    }

    /**
     * One record: read, check, hand over. Exported for the unit tests through `eachMessage`; it returns at once and never
     * rejects.
     */
    readonly eachMessage = ({ message }: Pick<EachMessagePayload, 'message'>): Promise<void> => {
        try {
            this.receive(message)
        }
        catch (error) {
            this.logger.error('A record of the request topic could not be handled', error instanceof Error ? error.stack : String(error))
        }
        return Promise.resolve()
    }

    private async startConsumer(): Promise<void> {
        await keepTrying('Starting the consumer of requests', async () => {
            const consumer = this.build()
            try {
                await consumer.connect()
                await consumer.subscribe({ topic: SvtSupervisorKafka.TopicName.Request, fromBeginning: false })
                await consumer.run({ autoCommit: false, eachMessage: this.eachMessage })
            }
            catch (error) {
                if (this.consumer === consumer) {
                    this.consumer = undefined
                }
                await consumer.disconnect().catch(() => undefined)
                throw error
            }
            if (this.consumer !== consumer) {
                // The Supervisor stopped (or a crash replaced this consumer) while it joined: it must not run on.
                await consumer.disconnect().catch(() => undefined)
                return
            }
            this.logger.log(`Consuming ${SvtSupervisorKafka.TopicName.Request} as group ${this.groupId}`)
        }, { logger: this.logger, everyMs: SVT_SUPERVISOR_RETRY_MS, isStopped: () => this.stopped, pause: this.pause })
    }

    private build(): Consumer {
        this.kafka ??= this.kafkaFactory.create()
        const generation = ++this.generation
        const consumer = this.kafka.consumer({
            groupId: this.groupId,
            sessionTimeout: SVT_SUPERVISOR_SESSION_TIMEOUT_MS,
            partitionAssigners: [svtSupervisorHolderAssigner(() => this.holds())],
        })
        const current = () => generation === this.generation
        consumer.on(consumer.events.GROUP_JOIN, ({ payload }) => {
            if (current()) {
                this.assigned(payload.memberAssignment)
            }
        })
        consumer.on(consumer.events.CRASH, (event) => {
            if (current()) {
                void this.crashed(consumer, event)
            }
        })
        consumer.on(consumer.events.STOP, () => {
            if (current()) {
                this.leave()
            }
        })
        this.consumer = consumer
        return consumer
    }

    /** What this member claims when it joins its group: the partition, while it holds it. */
    private holds(): Assignment {
        return this.held.length ? { [SvtSupervisorKafka.TopicName.Request]: [...this.held] } : {}
    }

    private assigned(assignment: Assignment): void {
        this.held = [...(assignment[SvtSupervisorKafka.TopicName.Request] ?? [])]
        this.instance.assigned(this.held)
    }

    private leave(): void {
        this.held = []
        this.instance.left()
    }

    private async crashed(consumer: Consumer, event: ConsumerCrashEvent): Promise<void> {
        this.leave()
        const reason = errorText(event.payload.error)
        if (event.payload.restart) {
            this.logger.warn(`The consumer of requests crashed (${reason}): kafkajs starts it again`)
            return
        }
        if (this.replacing || this.stopped) {
            return
        }
        this.replacing = true
        try {
            this.logger.error(`The consumer of requests crashed and kafkajs does not start it again (${reason}): a new one in 5 s`)
            if (this.consumer === consumer) {
                this.consumer = undefined
            }
            // Also clears a restart that kafkajs may have planned.
            await consumer.disconnect().catch(() => undefined)
            await this.pause.wait(SVT_SUPERVISOR_RETRY_MS)
            if (!this.stopped) {
                await this.startConsumer()
            }
        }
        finally {
            this.replacing = false
        }
    }

    private receive(message: EachMessagePayload['message']): void {
        const receivedAt = new Date()
        const result = readRequestRecord(message)
        if ('unreadable' in result) {
            const why = result.unreadable
            this.logger.warn(`A record that cannot be read as a request: ${why}; no reply${correlationForLog(result.correlationId)}`)
            return
        }
        const record = result.request
        if (record.correlationId !== null && !this.seen.take(record.correlationId)) {
            this.logger.warn(`${typeForLog(record.type)}: the request was taken before, dropped${correlationForLog(record.correlationId)}`)
            return
        }
        const refusal = ageRefusal(record.timestampMs, receivedAt.getTime())
        if (refusal) {
            const reply = failureReply(replyTypeOf(record.type), EpicSupervisorReplyStatus.Unavailable, refusal)
            this.track(this.answer(record, reply, receivedAt))
            return
        }
        this.track(this.run(record, receivedAt).catch((error: unknown) => {
            this.logger.error(`${typeForLog(record.type)} failed`, error instanceof Error ? error.stack : String(error))
        }))
    }

    /** Keeps a request that is being handled until it is answered; the promise never rejects. */
    private track(handled: Promise<void>): void {
        this.handling.add(handled)
        void handled.finally(() => this.handling.delete(handled))
    }

    private async run(record: SvtSupervisorRequestRecord, receivedAt: Date): Promise<void> {
        const reply = await this.dispatcher.handle({
            type: record.type,
            data: record.data,
            userId: record.userId,
            correlationId: record.correlationId,
            receivedAt,
        })
        await this.answer(record, reply, receivedAt)
    }

    /** Logs the one line of the request and sends its reply; a reply that cannot be sent is logged. Never rejects. */
    private async answer(record: SvtSupervisorRequestRecord, reply: SvtSupervisorReply, receivedAt: Date): Promise<void> {
        this.logger.log(
            `${typeForLog(record.type)} → ${reply.status} in ${Date.now() - receivedAt.getTime()} ms user=${userForLog(record.userId)}`
            + correlationForLog(record.correlationId),
        )
        try {
            // Built inside the try: a value that JSON cannot write (a handler's mistake) is a reply that cannot be sent.
            const out = buildReplyRecord(record, reply)
            if (!out) {
                return
            }
            await this.producer.send(out)
        }
        catch (error) {
            const reason = errorText(error)
            const type = typeForLog(record.type)
            this.logger.warn(`The reply to ${type} could not be sent (${reason})${correlationForLog(record.correlationId)}`)
        }
    }

}
