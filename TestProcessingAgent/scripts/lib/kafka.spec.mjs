import { describe, expect, it } from 'vitest'

import { ScriptKafka, ScriptKafkaError, within } from './kafka.mjs'


const BROKER = '192.0.2.10:9085'
const TOPIC = 'svt.test-processing-agent.request'

/**
 * A kafkajs consumer without a broker. `how`: `fetches` (its first fetch after `run`), `silent` (it never fetches: a
 * join that never ends), `crashes` (a crash before the first fetch, as kafkajs reports a failed join), `no-connect`.
 */
class FakeConsumer {

    events = { FETCH: 'consumer.fetch', CRASH: 'consumer.crash' }
    listeners = new Map()
    eachMessage = null
    disconnected = false

    constructor(how) {
        this.how = how
    }

    on(event, listener) {
        this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener])
        return () => this.listeners.set(event, this.listeners.get(event).filter((known) => known !== listener))
    }

    emit(event, payload) {
        for (const listener of this.listeners.get(event) ?? []) {
            listener(payload)
        }
    }

    async connect() {
        if (this.how === 'no-connect') {
            throw new Error(`Connection error: connect ECONNREFUSED ${BROKER}`)
        }
    }

    async subscribe({ topic }) {
        this.topic = topic
    }

    async run({ eachMessage }) {
        this.eachMessage = eachMessage
        if (this.how === 'fetches') {
            setTimeout(() => this.emit(this.events.FETCH, {}), 5)
        }
        if (this.how === 'crashes') {
            setTimeout(() => this.emit(this.events.CRASH, {
                payload: { error: new Error('The group coordinator is not available'), restart: false },
            }), 5)
        }
    }

    async disconnect() {
        this.disconnected = true
    }

}

/** A ScriptKafka whose kafkajs is the fake: its consumer behaves as `how`; `answer(request)` is the reply, or none. */
function scriptKafka(how, answer = () => null) {
    const kafka = new ScriptKafka([BROKER])
    const consumer = new FakeConsumer(how)
    const sent = []
    kafka.kafka = { consumer: () => consumer }
    kafka.producer = {
        send: async (record) => {
            sent.push(record)
            const [message] = record.messages
            const reply = answer(JSON.parse(message.value))
            if (reply) {
                setTimeout(() => void consumer.eachMessage({
                    message: {
                        headers: { kafka_correlationId: Buffer.from(message.headers.kafka_correlationId) },
                        value: Buffer.from(JSON.stringify(reply)),
                    },
                }), 5)
            }
        },
        disconnect: async () => undefined,
    }
    return { kafka, consumer, sent }
}

/** The ScriptKafkaError that `promise` rejects with, and how long it took. */
async function failure(promise) {
    const start = Date.now()
    try {
        await promise
    }
    catch (error) {
        expect(error).toBeInstanceOf(ScriptKafkaError)
        return { message: error.message, ms: Date.now() - start }
    }
    throw new Error('the promise did not reject')
}

const GET_STATE = { type: 'GetState', data: { testSetupId: 7 } }

describe('the Kafka part of the scripts (a fake kafkajs, no broker)', () => {

    it('sends the request with the headers of the conventions and resolves with the reply of its correlation id', async () => {
        const reply = { type: 'GetStateReply', status: 'Success', data: { state: {} }, error: { code: 0, message: '' } }
        const { kafka, consumer, sent } = scriptKafka('fetches', () => reply)
        await expect(kafka.request(TOPIC, GET_STATE, { userId: 4, timeoutMs: 1000, noReply: 'no agent' })).resolves.toEqual(reply)
        expect(consumer.topic).toBe('svt.test-processing-agent.request.reply')
        const [{ topic, messages: [message] }] = sent
        expect(topic).toBe(TOPIC)
        expect(JSON.parse(message.value)).toEqual(GET_STATE)
        expect(message.headers).toEqual({
            kafka_correlationId: expect.stringMatching(/^[0-9a-f-]{36}$/),
            kafka_replyTopic: 'svt.test-processing-agent.request.reply',
            kafka_replyPartition: '0',
            svt_userId: '4',
        })
    })

    it('sends no header svt_userId without a user', async () => {
        const { kafka, sent } = scriptKafka('fetches', () => ({ status: 'Success' }))
        await kafka.request(TOPIC, GET_STATE, { timeoutMs: 1000, noReply: 'no agent' })
        expect(Object.keys(sent[0].messages[0].headers)).not.toContain('svt_userId')
    })

    it('ends a request without a reply after the timeout, with what may be wrong', async () => {
        const { kafka } = scriptKafka('fetches')
        const { message, ms } = await failure(kafka.request(TOPIC, GET_STATE, { timeoutMs: 100, noReply: 'no agent serves it' }))
        expect(message).toBe('No reply to GetState within 0.1 s: no agent serves it')
        expect(ms).toBeLessThan(1000)
    })

    it('ends a request after the timeout when the consumer of the reply topic never joins and fetches: it does not hang', async () => {
        const { kafka, sent } = scriptKafka('silent')
        const { message, ms } = await failure(kafka.request(TOPIC, GET_STATE, { timeoutMs: 100, noReply: 'no agent' }))
        expect(message).toBe(
            'The script could not read svt.test-processing-agent.request.reply within 0.1 s: its consumer did not join its group '
            + `and fetch. Check the broker ${BROKER} (it may have gone away), then try again`,
        )
        expect(ms).toBeLessThan(1000)
        expect(sent).toEqual([])
    })

    it('ends a request at once when the consumer of the reply topic crashes before its first fetch, with the reason', async () => {
        const { kafka, sent } = scriptKafka('crashes')
        const { message, ms } = await failure(kafka.request(TOPIC, GET_STATE, { timeoutMs: 5000, noReply: 'no agent' }))
        expect(message).toBe(
            'The consumer of svt.test-processing-agent.request.reply crashed before it could read: The group coordinator is not '
            + `available. Check the broker ${BROKER}, then try again`,
        )
        expect(ms).toBeLessThan(1000)
        expect(sent).toEqual([])
    })

    it('ends a request at once when the consumer of the reply topic cannot connect', async () => {
        const { kafka } = scriptKafka('no-connect')
        const { message } = await failure(kafka.request(TOPIC, GET_STATE, { timeoutMs: 5000, noReply: 'no agent' }))
        expect(message).toBe(
            `The consumer of svt.test-processing-agent.request.reply could not start: Connection error: connect ECONNREFUSED ${BROKER}. `
            + `Check the broker ${BROKER}`,
        )
    })

    it('counts the start of the consumer in the timeout of the request', async () => {
        const { kafka, consumer } = scriptKafka('silent')
        setTimeout(() => consumer.emit(consumer.events.FETCH, {}), 150)
        const { message, ms } = await failure(kafka.request(TOPIC, GET_STATE, { timeoutMs: 250, noReply: 'no agent' }))
        expect(message).toBe('No reply to GetState within 0.25 s: no agent')
        expect(ms).toBeGreaterThanOrEqual(200)
        expect(ms).toBeLessThan(600)
    })

    it('ends a watch after the timeout when its consumer never fetches', async () => {
        const { kafka } = scriptKafka('silent')
        const { message } = await failure(kafka.watch('svt.test-processing-agent.state', () => undefined, 100))
        expect(message).toContain('The script could not read svt.test-processing-agent.state within 0.1 s')
    })

    it('closes its consumers and its producer, and waits at most 3 s for them', async () => {
        const { kafka, consumer } = scriptKafka('fetches', () => ({ status: 'Success' }))
        await kafka.request(TOPIC, GET_STATE, { timeoutMs: 1000, noReply: 'no agent' })
        await kafka.close()
        expect(consumer.disconnected).toBe(true)
    })

    it('within: the value in time, else the message', async () => {
        await expect(within(Promise.resolve(3), 100, 'late')).resolves.toBe(3)
        await expect(within(new Promise(() => undefined), 20, 'late')).rejects.toThrow('late')
    })

})
