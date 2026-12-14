// A request with a reply over plain kafkajs, for the script of a person without the UI (#487), copied from
// TestProcessingAgent/scripts/lib/kafka.mjs (#476) with the names of the Supervisor: the request carries the headers
// kafka_correlationId, kafka_replyTopic and kafka_replyPartition (Documentation/Kafka/SvtKafkaConventions.md), and
// svt_userId when a user is given; a consumer of the reply topic, in a group of its own, takes the reply with that
// correlation id. kafkajs is the package of the app (no other dependency).

import { randomUUID } from 'node:crypto'

import kafkajs from 'kafkajs'


const { Kafka, logLevel, Partitioners } = kafkajs

export const HEADER = {
    correlationId: 'kafka_correlationId',
    replyTopic: 'kafka_replyTopic',
    replyPartition: 'kafka_replyPartition',
    userId: 'svt_userId',
}

/** The topics of the Supervisor (Documentation/Kafka/svt.supervisor.kafka.yaml) and the key of its state events. */
export const SUPERVISOR_REQUEST_TOPIC = 'svt.supervisor.request'
export const SUPERVISOR_STATE_TOPIC = 'svt.supervisor.state'
export const SUPERVISOR_STATE_KEY = 'supervisor'

/** What the script cannot do on the broker: the message says what is wrong and what to do. */
export class ScriptKafkaError extends Error {

    constructor(message) {
        super(message)
        this.name = 'ScriptKafkaError'
    }

}

/**
 * The connection of a script to the broker: one producer, and consumers in groups of their own that never commit (a
 * new group starts at the end of its topic: the script sees only what comes after its start).
 */
export class ScriptKafka {

    pending = new Map()
    consumers = []
    producer = null
    listening = new Map()

    constructor(brokers) {
        this.brokers = brokers
        this.kafka = new Kafka({
            clientId: `svt-supervisor-script-${process.pid}`,
            brokers,
            logLevel: logLevel.NOTHING,
            connectionTimeout: 3000,
            retry: { retries: 3, initialRetryTime: 300 },
        })
    }

    /** Connects; refuses at once when the broker does not answer or a topic is missing (nothing is created). */
    static async connect(brokers, topics) {
        const kafka = new ScriptKafka(brokers)
        const admin = kafka.kafka.admin()
        let existing
        try {
            await admin.connect()
            existing = new Set(await admin.listTopics())
        }
        catch (error) {
            throw new ScriptKafkaError(
                `The broker ${brokers.join(',')} does not answer (${error.message}): start it (Dev/README.md), or name it with --broker`,
            )
        }
        finally {
            await admin.disconnect().catch(() => undefined)
        }
        for (const { topic, missing } of topics) {
            if (!existing.has(topic)) {
                throw new ScriptKafkaError(`The broker ${brokers.join(',')} has no topic ${topic}: ${missing}`)
            }
        }
        kafka.producer = kafka.kafka.producer({ allowAutoTopicCreation: false, createPartitioner: Partitioners.DefaultPartitioner })
        await kafka.producer.connect()
        return kafka
    }

    /** Disconnects all; it waits at most 3 s, so that a broker that is gone cannot hold the script. */
    async close() {
        const clients = [...this.consumers, ...(this.producer ? [this.producer] : [])]
        await within(Promise.all(clients.map((client) => client.disconnect().catch(() => undefined))), 3000, 'disconnect')
            .catch(() => undefined)
    }

    /**
     * Sends `{ type, data }` to the request topic and resolves with the reply (the parsed envelope). `timeoutMs` covers
     * the whole request: the start of the consumer of the reply topic (the join of its group, its first fetch), the send
     * and the reply. It rejects when that does not happen in time; `noReply` says why a reply may not come.
     */
    async request(topic, message, { userId = null, timeoutMs, noReply }) {
        const deadline = Date.now() + timeoutMs
        const left = () => Math.max(1, deadline - Date.now())
        const replyTopic = `${topic}.reply`
        await this.listen(replyTopic, timeoutMs)
        const correlationId = randomUUID()
        let timer
        const reply = new Promise((resolve, reject) => {
            timer = setTimeout(() => {
                this.pending.delete(correlationId)
                reject(new ScriptKafkaError(`No reply to ${message.type} within ${timeoutMs / 1000} s: ${noReply}`))
            }, left())
            this.pending.set(correlationId, (value) => {
                clearTimeout(timer)
                this.pending.delete(correlationId)
                resolve(value)
            })
        })
        try {
            await within(this.producer.send({
                topic,
                messages: [{
                    value: JSON.stringify(message),
                    headers: {
                        [HEADER.correlationId]: correlationId,
                        [HEADER.replyTopic]: replyTopic,
                        [HEADER.replyPartition]: '0',
                        ...(userId === null ? {} : { [HEADER.userId]: String(userId) }),
                    },
                }],
            }), left(), `${message.type} could not be sent to ${topic} within ${timeoutMs / 1000} s: check the broker ${this.brokers.join(',')}`)
        }
        catch (error) {
            clearTimeout(timer)
            this.pending.delete(correlationId)
            throw error instanceof ScriptKafkaError ? error : new ScriptKafkaError(`${message.type} could not be sent to ${topic}: ${error.message}`)
        }
        return reply
    }

    /**
     * Calls `onRecord({ key, value, timestamp })` for every record of the topic from now on. It rejects when the consumer
     * of the topic has not joined its group and fetched within `timeoutMs`, or crashed before.
     */
    async watch(topic, onRecord, timeoutMs) {
        await within(this.consume(topic, ({ message }) => {
            let value
            try {
                value = JSON.parse(message.value?.toString() ?? 'null')
            }
            catch {
                value = message.value?.toString() ?? null
            }
            onRecord({ key: message.key?.toString() ?? null, value, timestamp: Number(message.timestamp) })
        }), timeoutMs, this.notRead(topic, timeoutMs))
    }

    /**
     * Reads the reply topic, once for all requests: the replies are matched by their correlation id. It rejects when the
     * consumer has not joined its group and fetched within `timeoutMs`, or crashed before.
     */
    async listen(replyTopic, timeoutMs) {
        let listening = this.listening.get(replyTopic)
        if (!listening) {
            listening = this.consume(replyTopic, ({ message }) => {
                const correlationId = message.headers?.[HEADER.correlationId]?.toString()
                const resolve = correlationId && this.pending.get(correlationId)
                if (resolve && message.value) {
                    resolve(JSON.parse(message.value.toString()))
                }
            })
            this.listening.set(replyTopic, listening)
            listening.catch(() => this.listening.delete(replyTopic))
        }
        await within(listening, timeoutMs, this.notRead(replyTopic, timeoutMs))
    }

    /**
     * A consumer of one topic in a group of its own, from the end of the topic. It resolves after the first fetch, when
     * the consumer knows where the end was: a reply that comes after that is seen. It rejects when the consumer cannot
     * start, or crashes before its first fetch (kafkajs reports a failed join as a crash, and `run()` resolves all the
     * same): a script must not wait for ever. The caller bounds the wait (`within`).
     */
    async consume(topic, eachMessage) {
        const consumer = this.kafka.consumer({
            groupId: `svt-supervisor-script-${randomUUID()}`,
            allowAutoTopicCreation: false,
            maxWaitTimeInMs: 250,
            sessionTimeout: 10_000,
        })
        this.consumers.push(consumer)
        const ready = new Promise((resolve, reject) => {
            const stops = []
            const settle = (done) => {
                for (const stop of stops) {
                    stop()
                }
                done()
            }
            stops.push(consumer.on(consumer.events.FETCH, () => settle(resolve)))
            stops.push(consumer.on(consumer.events.CRASH, (event) => settle(() => reject(new ScriptKafkaError(
                `The consumer of ${topic} crashed before it could read: ${event?.payload?.error?.message ?? 'kafkajs gave no reason'}. `
                + `Check the broker ${this.brokers.join(',')}, then try again`,
            )))))
        })
        ready.catch(() => undefined)
        try {
            await consumer.connect()
            await consumer.subscribe({ topic, fromBeginning: false })
            await consumer.run({ autoCommit: false, eachMessage: async (payload) => eachMessage(payload) })
        }
        catch (error) {
            throw new ScriptKafkaError(`The consumer of ${topic} could not start: ${error.message}. Check the broker ${this.brokers.join(',')}`)
        }
        await ready
    }

    notRead(topic, timeoutMs) {
        return `The script could not read ${topic} within ${timeoutMs / 1000} s: its consumer did not join its group and fetch. `
            + `Check the broker ${this.brokers.join(',')} (it may have gone away), then try again`
    }

}

/** `promise`, or a ScriptKafkaError with `message` when it has not settled within `ms`. */
export function within(promise, ms, message) {
    let timer
    const timeout = new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new ScriptKafkaError(message)), ms)
    })
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}
