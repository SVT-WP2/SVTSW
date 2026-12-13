import { randomUUID } from 'node:crypto'

import { Consumer, EachMessagePayload, IHeaders, Kafka, logLevel, Partitioners, Producer } from 'kafkajs'
import { EpicSupervisorState, EpicTestProcessingState } from 'svt-ts-types'
import { SvtKafkaHeader, SvtSupervisorKafka, SvtTestProcessingAgentKafka } from 'svt-ts-types/kafka'

import { shapeOfStateEvent, svtSupervisorReplyProblems } from '../../src/modules/contract'
import { SvtSupervisorReply } from '../../src/modules/dispatch'


/** A reply as a spec sees it: the envelope, the headers of the record and its partition. */
export type SvtSupervisorE2eReplyRecord = {
    reply: SvtSupervisorReply
    headers: IHeaders
    partition: number
}

/** A state event of the Supervisor as a spec sees it: the key, the value, and when it came. */
export type SvtSupervisorE2eStateRecord = {
    key: string | null
    value: { type: string; data: { state: EpicSupervisorState } }
    at: number
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * The sender, the listener and the agents of the e2e specs, on the broker of `.env.test`: it produces requests as a
 * sender does (the headers of the conventions), reads the reply topic and the state topic of the Supervisor in groups of
 * its own, and plays the agents of the test setups by producing their state events on `svt.test-processing-agent.state`.
 * Every reply that a spec takes and every state event of the Supervisor that it reads are checked against the contract.
 */
export class SvtSupervisorE2eKafka {

    /** Every reply of the run, by correlation id. */
    readonly replies = new Map<string, SvtSupervisorE2eReplyRecord[]>()
    readonly states: SvtSupervisorE2eStateRecord[] = []
    readonly kafka: Kafka
    private readonly consumers: Consumer[] = []
    private producer!: Producer

    private constructor(private readonly run: string) {
        const brokers = [process.env.SVT_SUPERVISOR_KAFKA_BROKER ?? 'localhost:9185']
        this.kafka = new Kafka({ clientId: `svt-supervisor-e2e-${run}`, brokers, logLevel: logLevel.NOTHING })
    }

    /** Connects the producer and the two consumers; resolves once both consumers hold their partitions. */
    static async connect(run: string): Promise<SvtSupervisorE2eKafka> {
        const kafka = new SvtSupervisorE2eKafka(run)
        kafka.producer = kafka.kafka.producer({ createPartitioner: Partitioners.DefaultPartitioner })
        await kafka.producer.connect()
        await kafka.consume(SvtSupervisorKafka.TopicName.RequestReply, ({ message, partition }) => {
            const correlationId = message.headers?.[SvtSupervisorKafka.Header.CorrelationId]?.toString()
            if (correlationId && message.value) {
                const reply = JSON.parse(message.value.toString()) as SvtSupervisorReply
                const record = { reply, headers: message.headers ?? {}, partition }
                kafka.replies.set(correlationId, [...(kafka.replies.get(correlationId) ?? []), record])
            }
        })
        await kafka.consume(SvtSupervisorKafka.TopicName.State, ({ message }) => {
            const value = JSON.parse(message.value?.toString() ?? '{}') as SvtSupervisorE2eStateRecord['value']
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

    /** Produces one request (or `copies` of the same record); returns its correlation id. */
    async send(
        type: string,
        data: unknown = {},
        options: { correlationId?: string; copies?: number; userId?: string } = {},
    ): Promise<string> {
        const correlationId = options.correlationId ?? randomUUID()
        const message = {
            value: JSON.stringify({ type, data }),
            headers: {
                [SvtSupervisorKafka.Header.CorrelationId]: correlationId,
                [SvtSupervisorKafka.Header.ReplyTopic]: SvtSupervisorKafka.TopicName.RequestReply,
                [SvtSupervisorKafka.Header.ReplyPartition]: '0',
                ...(options.userId === undefined ? {} : { [SvtKafkaHeader.UserId]: options.userId }),
            },
        }
        await this.producer.send({
            topic: SvtSupervisorKafka.TopicName.Request,
            messages: Array.from({ length: options.copies ?? 1 }, () => message),
        })
        return correlationId
    }

    /** The one reply to a request, checked against the contract; it fails when none comes within `timeoutMs`. */
    async reply(correlationId: string, type: string, timeoutMs = 20_000): Promise<SvtSupervisorReply> {
        const deadline = Date.now() + timeoutMs
        while (!this.replies.has(correlationId)) {
            if (Date.now() > deadline) {
                throw new Error(`No reply to ${type} ${correlationId} within ${timeoutMs / 1000} s`)
            }
            await sleep(20)
        }
        const [{ reply }] = this.replies.get(correlationId)!
        expect(svtSupervisorReplyProblems(type, reply)).toEqual([])
        return reply
    }

    /** The replies to one request that arrived within `ms`, each checked against the contract. */
    async repliesWithin(correlationId: string, type: string, ms: number): Promise<SvtSupervisorE2eReplyRecord[]> {
        await sleep(ms)
        const records = this.replies.get(correlationId) ?? []
        for (const record of records) {
            expect(svtSupervisorReplyProblems(type, record.reply)).toEqual([])
        }
        return records
    }

    /** Sends a request and gives its reply. */
    async request(type: string, data: unknown = {}, userId?: string): Promise<SvtSupervisorReply> {
        return this.reply(await this.send(type, data, { userId }), type)
    }

    /** The state document of the reply of a `GetState`. */
    async getState(): Promise<EpicSupervisorState> {
        const reply = await this.request(SvtSupervisorKafka.MessageType.GetState)
        expect(reply.status).toBe('Success')
        return (reply.data as SvtSupervisorKafka.GetStateReplyMessageData).state
    }

    /** Sends `GetState` every second until the Supervisor answers one (at most 30 s). */
    async waitUntilAnswered(): Promise<void> {
        const sent: string[] = []
        const deadline = Date.now() + 30_000
        while (Date.now() < deadline) {
            sent.push(await this.send(SvtSupervisorKafka.MessageType.GetState))
            await sleep(1000)
            if (sent.some((id) => this.replies.has(id))) {
                return
            }
        }
        throw new Error('The Supervisor did not answer GetState within 30 s')
    }

    /** The state events of the Supervisor from `from` on, each checked against the contract. */
    events(from = 0): SvtSupervisorE2eStateRecord[] {
        const events = this.states.filter((record) => record.at >= from)
        for (const event of events) {
            expect(shapeOfStateEvent.problems(event.value, 'event')).toEqual([])
        }
        return events
    }

    /** Plays the agent of a setup: one state event on `svt.test-processing-agent.state`, keyed by the setup id. */
    async sendAgentState(state: EpicTestProcessingState): Promise<void> {
        await this.producer.send({
            topic: SvtTestProcessingAgentKafka.TopicName.State,
            messages: [{
                key: String(state.testSetupId),
                value: JSON.stringify(new SvtTestProcessingAgentKafka.TestSetupStateEvent({ state })),
            }],
        })
    }

    /** Produces a record of any value on the state topic of the agents. */
    async sendAgentRecord(key: string, value: string): Promise<void> {
        await this.producer.send({ topic: SvtTestProcessingAgentKafka.TopicName.State, messages: [{ key, value }] })
    }

    /** A consumer of a topic in a group of its own; resolves once it holds the partition. */
    private async consume(topic: string, onMessage: (payload: EachMessagePayload) => void): Promise<void> {
        const consumer = this.kafka.consumer({ groupId: `svt-supervisor-e2e-${this.run}-${randomUUID()}`, sessionTimeout: 6000 })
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
