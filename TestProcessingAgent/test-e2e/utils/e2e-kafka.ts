import { randomUUID } from 'node:crypto'

import { Consumer, EachMessagePayload, Kafka, logLevel, Partitioners, Producer } from 'kafkajs'
import { EpicTestProcessingState } from 'svt-ts-types'
import { SvtKafkaHeader, SvtTestProcessingAgentKafka } from 'svt-ts-types/kafka'

import { shapeOfStateEvent, svtTestProcessingAgentReplyProblems } from '../../src/modules/contract'
import { SvtTestProcessingAgentReply } from '../../src/modules/dispatch'


/** A state event as a spec sees it: the key, the value, and when it came. */
export type SvtTestProcessingAgentE2eStateRecord = {
    key: string | null
    value: { type: string; data: { state: EpicTestProcessingState } }
    at: number
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * The sender and the listener of the e2e specs of the tests (#475), on the broker of `.env.test`: it produces requests
 * as a sender does (the headers of the conventions), and reads the reply topic and the state topic in groups of its own.
 * Every reply that a spec takes and every state event of a setup that it reads are checked against the contract.
 */
export class SvtTestProcessingAgentE2eKafka {

    /** Every reply of the run, by correlation id. */
    readonly replies = new Map<string, SvtTestProcessingAgentReply[]>()
    readonly states: SvtTestProcessingAgentE2eStateRecord[] = []
    private readonly kafka: Kafka
    private readonly consumers: Consumer[] = []
    private producer!: Producer

    private constructor(private readonly run: string) {
        const brokers = [process.env.SVT_TEST_PROCESSING_AGENT_KAFKA_BROKER ?? 'localhost:9185']
        this.kafka = new Kafka({ clientId: `svt-test-processing-agent-e2e-${run}`, brokers, logLevel: logLevel.NOTHING })
    }

    /** Connects the producer and the two consumers; resolves once both consumers hold their partitions. */
    static async connect(run: string): Promise<SvtTestProcessingAgentE2eKafka> {
        const kafka = new SvtTestProcessingAgentE2eKafka(run)
        kafka.producer = kafka.kafka.producer({ createPartitioner: Partitioners.DefaultPartitioner })
        await kafka.producer.connect()
        await kafka.consume(SvtTestProcessingAgentKafka.TopicName.RequestReply, ({ message }) => {
            const correlationId = message.headers?.[SvtTestProcessingAgentKafka.Header.CorrelationId]?.toString()
            if (correlationId && message.value) {
                const reply = JSON.parse(message.value.toString()) as SvtTestProcessingAgentReply
                kafka.replies.set(correlationId, [...(kafka.replies.get(correlationId) ?? []), reply])
            }
        })
        await kafka.consume(SvtTestProcessingAgentKafka.TopicName.State, ({ message }) => {
            const value = JSON.parse(message.value?.toString() ?? '{}') as SvtTestProcessingAgentE2eStateRecord['value']
            kafka.states.push({ key: message.key?.toString() ?? null, value, at: Date.now() })
        })
        return kafka
    }

    async close(): Promise<void> {
        await this.producer?.disconnect()
        for (const consumer of this.consumers) {
            await consumer.disconnect()
        }
    }

    /** Produces one request; returns its correlation id. */
    async send(type: string, testSetupId: number, data: Record<string, unknown> = {}, userId?: string): Promise<string> {
        const correlationId = randomUUID()
        await this.producer.send({
            topic: SvtTestProcessingAgentKafka.TopicName.Request,
            messages: [{
                value: JSON.stringify({ type, data: { testSetupId, ...data } }),
                headers: {
                    [SvtTestProcessingAgentKafka.Header.CorrelationId]: correlationId,
                    [SvtTestProcessingAgentKafka.Header.ReplyTopic]: SvtTestProcessingAgentKafka.TopicName.RequestReply,
                    [SvtTestProcessingAgentKafka.Header.ReplyPartition]: '0',
                    ...(userId === undefined ? {} : { [SvtKafkaHeader.UserId]: userId }),
                },
            }],
        })
        return correlationId
    }

    /** The one reply to a request, checked against the contract; it fails when none comes within `timeoutMs`. */
    async reply(correlationId: string, type: string, timeoutMs = 20_000): Promise<SvtTestProcessingAgentReply> {
        const deadline = Date.now() + timeoutMs
        while (!this.replies.has(correlationId)) {
            if (Date.now() > deadline) {
                throw new Error(`No reply to ${type} ${correlationId} within ${timeoutMs / 1000} s`)
            }
            await sleep(20)
        }
        const [reply] = this.replies.get(correlationId)!
        expect(svtTestProcessingAgentReplyProblems(type, reply)).toEqual([])
        return reply
    }

    /** Sends a request and gives its reply. */
    async request(
        type: string,
        testSetupId: number,
        data: Record<string, unknown> = {},
        userId?: string,
    ): Promise<SvtTestProcessingAgentReply> {
        return this.reply(await this.send(type, testSetupId, data, userId), type)
    }

    /** Sends `GetState` every second until the agent of the setup answers one (at most 30 s). */
    async waitUntilAnswered(testSetupId: number): Promise<void> {
        const sent: string[] = []
        const deadline = Date.now() + 30_000
        while (Date.now() < deadline) {
            sent.push(await this.send(SvtTestProcessingAgentKafka.MessageType.GetState, testSetupId))
            await sleep(1000)
            if (sent.some((id) => this.replies.has(id))) {
                return
            }
        }
        throw new Error(`The agent of test setup ${testSetupId} did not answer GetState within 30 s`)
    }

    /** The state events of a setup (by the key of the record), from `from` on, each checked against the contract. */
    eventsOf(testSetupId: number, from = 0): SvtTestProcessingAgentE2eStateRecord[] {
        const events = this.states.filter((record) => record.key === String(testSetupId) && record.at >= from)
        for (const event of events) {
            expect(shapeOfStateEvent.problems(event.value, 'event')).toEqual([])
        }
        return events
    }

    /** A consumer of a topic in a group of its own; resolves once it holds the partition. */
    private async consume(topic: string, onMessage: (payload: EachMessagePayload) => void): Promise<void> {
        const consumer = this.kafka.consumer({ groupId: `svt-test-processing-agent-e2e-${this.run}-${randomUUID()}`, sessionTimeout: 6000 })
        this.consumers.push(consumer)
        await consumer.connect()
        await consumer.subscribe({ topic, fromBeginning: false })
        const joined = new Promise<void>((resolve) => consumer.on(consumer.events.GROUP_JOIN, () => resolve()))
        await consumer.run({
            autoCommit: false,
            eachMessage: (payload) => {
                onMessage(payload)
                return Promise.resolve()
            },
        })
        await joined
    }

}
