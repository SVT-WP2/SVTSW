// @vitest-environment node
import { EventEmitter } from 'node:events'

import { Logger } from '@nestjs/common'
import { ConsumerRunConfig, EachMessagePayload, IHeaders, ProducerRecord } from 'kafkajs'
import { Mock, MockInstance } from 'vitest'

import { SvtSupervisorDispatcher, SvtSupervisorHandlerDefinition, SvtSupervisorRequest } from '../dispatch'

import { SvtSupervisorInstanceService } from './svt-supervisor-instance.service'
import { SvtSupervisorKafkaProducer } from './svt-supervisor-kafka-producer.service'
import { SvtSupervisorKafkaFactory } from './svt-supervisor-kafka.factory'
import { ageRefusal, SvtSupervisorRequestConsumer } from './svt-supervisor-request-consumer.service'


const REQUEST_TOPIC = 'svt.supervisor.request'
const REPLY_TOPIC = 'svt.supervisor.request.reply'

/** The event names of a kafkajs consumer that the Supervisor listens to. */
const EVENTS = { GROUP_JOIN: 'consumer.group_join', CRASH: 'consumer.crash', STOP: 'consumer.stop' }

/** A kafkajs consumer without a broker: it keeps the `eachMessage` of `run` and plays the events. */
class FakeConsumer extends EventEmitter {

    /** When set, `run` of the next consumers resolves only with it: the join takes that long. */
    static joining?: Promise<void>

    readonly events = EVENTS
    readonly connect = vi.fn(() => Promise.resolve())
    readonly subscribe = vi.fn(() => Promise.resolve())
    readonly disconnect = vi.fn(() => Promise.resolve())
    readonly pause = vi.fn()
    readonly resume = vi.fn()
    /** The Supervisor never commits an offset: every test checks that this was never called. */
    readonly commitOffsets = vi.fn(() => Promise.resolve())
    runConfig?: ConsumerRunConfig

    constructor(readonly config: Record<string, unknown>) {
        super()
    }

    run(config: ConsumerRunConfig): Promise<void> {
        this.runConfig = config
        return FakeConsumer.joining ?? Promise.resolve()
    }

    fire(event: string, payload: unknown): void {
        this.emit(event, { id: 0, type: event, timestamp: Date.now(), payload })
    }

}

type RawRecord = EachMessagePayload['message']

function record(value: unknown, headers: Record<string, unknown> = {}, timestamp = Date.now()): RawRecord {
    // A record of a record batch, as kafkajs gives it: with headers and no size.
    return {
        key: null,
        value: value === null ? null : Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)),
        headers: headers as IHeaders,
        timestamp: String(timestamp),
        attributes: 0,
        offset: '0',
    }
}

function request(
    type: string,
    data: unknown = {},
    headers: Record<string, unknown> = {},
): RawRecord {
    return record({ type, data }, {
        kafka_correlationId: Buffer.from(`c-${Math.random().toString(36).slice(2)}`),
        kafka_replyTopic: Buffer.from(REPLY_TOPIC),
        kafka_replyPartition: Buffer.from('0'),
        ...headers,
    })
}

const flush = () => new Promise((resolve) => setImmediate(resolve))

/** The texts that a logger spy was called with. */
const lines = (spy: { mock: { calls: unknown[][] } }): string[] => spy.mock.calls.map(([line]) => String(line))

describe('SvtSupervisorRequestConsumer', () => {

    let consumers: FakeConsumer[]
    let sent: ProducerRecord[]
    let producer: SvtSupervisorKafkaProducer
    let dispatcher: SvtSupervisorDispatcher
    let instance: SvtSupervisorInstanceService
    let service: SvtSupervisorRequestConsumer
    let handle: Mock<(data: Record<string, unknown>, context: unknown) => Promise<Record<string, unknown>>>
    let send: Mock<(out: ProducerRecord) => Promise<unknown>>
    let log: MockInstance<Logger['log']>
    let warn: MockInstance<Logger['warn']>

    beforeEach(async () => {
        consumers = []
        sent = []
        const factory = {
            create: () => ({
                consumer: (consumerConfig: Record<string, unknown>) => {
                    const consumer = new FakeConsumer(consumerConfig)
                    consumers.push(consumer)
                    return consumer
                },
            }),
        } as unknown as SvtSupervisorKafkaFactory
        send = vi.fn((out: ProducerRecord) => (sent.push(out), Promise.resolve()))
        producer = { send } as unknown as SvtSupervisorKafkaProducer
        dispatcher = new SvtSupervisorDispatcher({ getProviders: () => [] } as never)
        handle = vi.fn((data: Record<string, unknown>) => Promise.resolve({ echo: data }))
        dispatcher.register({ type: 'GetState', replyType: 'GetStateReply', handle } as SvtSupervisorHandlerDefinition)
        instance = new SvtSupervisorInstanceService()
        service = new SvtSupervisorRequestConsumer(factory, dispatcher, producer, instance)
        log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
        warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
        vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
        vi.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined)
        await service.start()
    })

    afterEach(async () => {
        await service.stop()
        FakeConsumer.joining = undefined
        for (const consumer of consumers) {
            expect(consumer.commitOffsets).not.toHaveBeenCalled()
        }
        instance.onApplicationShutdown()
        vi.restoreAllMocks()
        vi.useRealTimers()
    })

    /** Delivers one record as kafkajs does and waits until the request it started has ended. */
    async function deliver(message: RawRecord): Promise<void> {
        await service.eachMessage({ message })
        await flush()
    }

    function replies(): { topic: string; partition?: number; headers: Record<string, unknown>; value: unknown }[] {
        return sent.map((out) => ({
            topic: out.topic,
            partition: out.messages[0].partition,
            headers: out.messages[0].headers as Record<string, unknown>,
            value: JSON.parse(String(out.messages[0].value)) as unknown,
        }))
    }

    describe('the consumer', () => {

        it('joins the fixed group svt-supervisor with a session timeout of 10 s, from the end, and never commits', () => {
            const [consumer] = consumers
            expect(consumer.config).toMatchObject({ groupId: 'svt-supervisor', sessionTimeout: 10_000 })
            expect(consumer.subscribe).toHaveBeenCalledWith({ topic: REQUEST_TOPIC, fromBeginning: false })
            expect(consumer.runConfig?.autoCommit).toBe(false)
        })

        it('pauses and resumes the fetching of the request topic for a spec, and stays in its group', () => {
            const [consumer] = consumers

            service.pauseFetchingForSpecs()
            service.resumeFetchingForSpecs()

            expect(consumer.pause).toHaveBeenCalledWith([{ topic: REQUEST_TOPIC }])
            expect(consumer.resume).toHaveBeenCalledWith([{ topic: REQUEST_TOPIC }])
            expect(consumer.disconnect).not.toHaveBeenCalled()
        })

        it('disconnects a consumer that ends its join after the Supervisor stopped', async () => {
            await service.stop()
            let join!: () => void
            FakeConsumer.joining = new Promise<void>((resolve) => {
                join = resolve
            })
            const starting = service.start()
            await flush()
            const late = consumers[consumers.length - 1]

            await service.stop()
            join()
            await starting

            // Once by the stop, once more when its join ended.
            expect(late.disconnect).toHaveBeenCalledTimes(2)
        })

    })

    describe('routing', () => {

        it('answers a request on the reply topic and logs one line', async () => {
            await deliver(request('GetState', {}, { kafka_correlationId: Buffer.from('c-1') }))

            expect(handle).toHaveBeenCalledTimes(1)
            expect(replies()).toEqual([{
                topic: REPLY_TOPIC,
                partition: 0,
                headers: { kafka_correlationId: 'c-1', 'kafka_nest-is-disposed': Buffer.alloc(1) },
                value: {
                    type: 'GetStateReply',
                    status: 'Success',
                    data: { echo: {} },
                    error: { code: 0, message: '' },
                },
            }])
            expect(lines(log)).toContainEqual(expect.stringMatching(/^GetState → Success in \d+ ms user=- \[c-1]$/))
        })

        it('runs a request that names a setup, or none: a request of the Supervisor names no setup', async () => {
            for (const data of [{}, { testSetupId: 8 }, { testSetupId: 'x' }, { other: 1 }]) {
                await deliver(request('GetState', data))
            }

            expect(handle.mock.calls.map(([data]) => data)).toEqual([{}, { testSetupId: 8 }, { testSetupId: 'x' }, { other: 1 }])
            expect(sent).toHaveLength(4)
        })

        it('answers data that is not an object, or no data, with BadRequest from the dispatcher', async () => {
            const headers = { kafka_replyTopic: REPLY_TOPIC, kafka_replyPartition: '0' }
            await deliver(record({ type: 'GetState' }, { ...headers, kafka_correlationId: 'c-no-data' }))
            for (const data of [null, [], 'text', 5]) {
                await deliver(record({ type: 'GetState', data }, { ...headers, kafka_correlationId: `c-data-${JSON.stringify(data)}` }))
            }

            expect(handle).not.toHaveBeenCalled()
            expect(replies().map(({ value }) => value)).toEqual(Array.from({ length: 5 }, () => ({
                type: 'GetStateReply',
                status: 'BadRequest',
                data: null,
                error: { code: 400, message: 'data must be an object' },
            })))
        })

        it('sends the reply of the dispatcher for a type without a handler (none is registered in this spec)', async () => {
            for (const type of ['RunTests', 'CancelTests']) {
                const headers = { kafka_correlationId: Buffer.from(`c-${type}`), svt_userId: '12' }
                await deliver(request(type, { testIds: [5] }, headers))
            }

            expect(replies().map(({ value }) => value)).toEqual(['RunTests', 'CancelTests'].map((type) => ({
                type: `${type}Reply`,
                status: 'BadRequest',
                data: null,
                error: { code: 400, message: `Unknown request type: ${type}` },
            })))
        })

        it('logs a record that cannot be read, and sends no reply', async () => {
            const cases: [RawRecord, string][] = [
                [record('not json', { kafka_replyTopic: REPLY_TOPIC }), 'the value is not JSON'],
                [record(null, { kafka_replyTopic: REPLY_TOPIC }), 'the record has no value'],
                [record({ data: {} }, { kafka_replyTopic: REPLY_TOPIC }), 'the value has no text "type"'],
                [record({ type: 7, data: {} }, { kafka_replyTopic: REPLY_TOPIC }), 'the value has no text "type"'],
                [record({ type: '', data: {} }, { kafka_replyTopic: REPLY_TOPIC }), 'the value has no text "type"'],
                [record([1, 2], { kafka_replyTopic: REPLY_TOPIC }), 'the value has no text "type"'],
            ]
            for (const [message, reason] of cases) {
                warn.mockClear()
                await deliver(message)
                expect(warn, reason).toHaveBeenCalledTimes(1)
                expect(String(warn.mock.calls[0][0]), reason).toContain(reason)
            }
            expect(handle).not.toHaveBeenCalled()
            expect(sent).toEqual([])
        })

        it('refuses a record older than 30 s by its time stamp with Unavailable 503, and does not run it', async () => {
            const old = request('GetState')
            old.timestamp = String(Date.now() - 45_000)

            await deliver(old)

            expect(handle).not.toHaveBeenCalled()
            expect(replies()[0].value).toEqual({
                type: 'GetStateReply',
                status: 'Unavailable',
                data: null,
                error: { code: 503, message: 'The request is too old (45 s): send it again' },
            })
        })

        it('refuses a record from more than 30 s in the future with Unavailable 503', async () => {
            const future = request('GetState')
            future.timestamp = String(Date.now() + 60_000)

            await deliver(future)

            expect(handle).not.toHaveBeenCalled()
            expect(replies()[0].value).toMatchObject({
                status: 'Unavailable',
                error: { code: 503, message: 'The clocks of the broker and the Supervisor differ by 60 s' },
            })
        })

        it('runs a request without kafka_replyTopic, and sends no reply', async () => {
            await deliver(record({ type: 'GetState', data: {} }, { kafka_correlationId: Buffer.from('c-2') }))

            expect(handle).toHaveBeenCalledTimes(1)
            expect(sent).toEqual([])
        })

        it('runs the same correlation id once: one run, one reply, a log line for the second', async () => {
            const message = request('GetState', {}, { kafka_correlationId: Buffer.from('c-twice') })

            await deliver(message)
            await deliver(message)

            expect(handle).toHaveBeenCalledTimes(1)
            expect(sent).toHaveLength(1)
            expect(lines(warn)).toContainEqual('GetState: the request was taken before, dropped [c-twice]')
        })

        it('reads a header value as a Buffer, a text or a list', async () => {
            await deliver(request('GetState', undefined, { svt_userId: Buffer.from('42') }))
            await deliver(request('GetState', undefined, { svt_userId: '43' }))
            await deliver(request('GetState', undefined, { svt_userId: [Buffer.from('1'), Buffer.from('2')] }))
            await deliver(request('GetState', undefined, { svt_userId: Buffer.alloc(0) }))
            await deliver(request('GetState'))

            const users = handle.mock.calls.map(([, context]) => (context as Omit<SvtSupervisorRequest, 'type' | 'data'>).userId)
            expect(users).toEqual(['42', '43', null, null, undefined])
            const lines = log.mock.calls.map(([line]) => String(line)).filter((line) => line.startsWith('GetState →'))
            expect(lines.map((line) => /user=(\S+)/.exec(line)?.[1])).toEqual(['42', '43', 'invalid', 'invalid', '-'])
        })

        it('hands the request to the dispatcher with its correlation id and the time it was taken', async () => {
            const before = Date.now()
            await deliver(request('GetState', { x: 1 }, { kafka_correlationId: 'c-3' }))

            const [data, context] = handle.mock.calls[0] as [Record<string, unknown>, Omit<SvtSupervisorRequest, 'type' | 'data'>]
            expect(data).toEqual({ x: 1 })
            expect(context.correlationId).toBe('c-3')
            expect(context.receivedAt.getTime()).toBeGreaterThanOrEqual(before)
        })

        it('never prints a raw value in its log line', async () => {
            await deliver(request('Get\nFAKE LINE', undefined, { kafka_correlationId: 'c]\nFAKE', svt_userId: '4\n2' }))

            const line = log.mock.calls.map(([text]) => String(text)).find((text) => text.includes('→'))
            expect(line).toMatch(/^<invalid type> → BadRequest in \d+ ms user=invalid \[invalid correlation id]$/)
        })

    })

    describe('eachMessage', () => {

        it('returns before a slow handler ends, and the next request is handled meanwhile', async () => {
            let release!: () => void
            handle.mockImplementationOnce(() => new Promise((resolve) => {
                release = () => resolve({ slow: true })
            }))

            const first = service.eachMessage({ message: request('GetState', undefined, { kafka_correlationId: 'slow' }) })
            await expect(first).resolves.toBeUndefined()
            await deliver(request('GetState', undefined, { kafka_correlationId: 'fast' }))

            expect(sent.map((out) => out.messages[0].headers?.['kafka_correlationId'])).toEqual(['fast'])
            release()
            await flush()
            expect(sent.map((out) => out.messages[0].headers?.['kafka_correlationId'])).toEqual(['fast', 'slow'])
        })

        it('logs a handler that rejects, answers UnexpectedError, and keeps serving', async () => {
            const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
            handle.mockRejectedValueOnce(new Error('boom'))

            await deliver(request('GetState'))
            await deliver(request('GetState'))

            expect(error).toHaveBeenCalledWith('GetState failed', expect.stringContaining('boom'))
            expect(replies().map(({ value }) => (value as { status: string }).status)).toEqual(['UnexpectedError', 'Success'])
        })

        it('never rejects, even when the dispatcher throws', async () => {
            vi.spyOn(dispatcher, 'handle').mockImplementation(() => {
                throw new Error('thrown at once')
            })

            await expect(service.eachMessage({ message: request('GetState') })).resolves.toBeUndefined()
            await flush()
        })

        it('logs a reply that cannot be sent and keeps serving', async () => {
            send.mockRejectedValueOnce(new Error('broker away'))

            await deliver(request('GetState', undefined, { kafka_correlationId: 'c-lost' }))
            await deliver(request('GetState'))

            expect(lines(warn)).toContainEqual('The reply to GetState could not be sent (broker away) [c-lost]')
            expect(handle).toHaveBeenCalledTimes(2)
        })

        it('logs a reply that JSON cannot write as one that cannot be sent, and keeps serving', async () => {
            const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
            handle.mockResolvedValueOnce({ big: 10n })

            await deliver(request('GetState', undefined, { kafka_correlationId: 'c-big' }))
            await deliver(request('GetState'))

            expect(lines(warn)).toContainEqual(expect.stringMatching(/^The reply to GetState could not be sent \(.*BigInt.*\) \[c-big]$/))
            expect(error).not.toHaveBeenCalled()
            expect(sent).toHaveLength(1)
        })

    })

    describe('a crash of the consumer', () => {

        it('does nothing when kafkajs starts the consumer again (restart: true)', async () => {
            consumers[0].fire(EVENTS.CRASH, { error: new Error('retriable'), groupId: 'g', restart: true })
            await flush()

            expect(consumers).toHaveLength(1)
            expect(consumers[0].disconnect).not.toHaveBeenCalled()
        })

        it('disconnects the consumer and builds one new one after 5 s when kafkajs does not (restart: false)', async () => {
            vi.useFakeTimers()
            const [first] = consumers
            first.fire(EVENTS.CRASH, { error: new Error('not retriable'), groupId: 'g', restart: false })
            first.fire(EVENTS.CRASH, { error: new Error('not retriable'), groupId: 'g', restart: false })
            await vi.advanceTimersByTimeAsync(4_900)
            expect(first.disconnect).toHaveBeenCalledTimes(1)
            expect(consumers).toHaveLength(1)

            await vi.advanceTimersByTimeAsync(200)

            expect(consumers).toHaveLength(2)
            expect(consumers[1].config).toMatchObject({ groupId: 'svt-supervisor' })
            expect(consumers[1].runConfig?.autoCommit).toBe(false)
            // The events of the old consumer are not heard any more.
            first.fire(EVENTS.GROUP_JOIN, { memberAssignment: { [REQUEST_TOPIC]: [0] } })
            expect(instance.role).toBe('joining')
        })

    })

    describe('active and standby', () => {

        it('is standby with an empty assignment, active with the partition, and claims it when the group joins again', () => {
            const [consumer] = consumers
            const active = vi.fn()
            instance.onActive(active)

            consumer.fire(EVENTS.GROUP_JOIN, { memberAssignment: {} })
            expect(instance.role).toBe('standby')
            expect(active).not.toHaveBeenCalled()

            consumer.fire(EVENTS.GROUP_JOIN, { memberAssignment: { [REQUEST_TOPIC]: [0] } })
            expect(instance.role).toBe('active')
            expect(active).toHaveBeenCalledWith({ first: true })

            consumer.fire(EVENTS.STOP, {})
            expect(instance.role).toBe('joining')
        })

        it('becomes joining after a crash: the consumer is no member of its group then', () => {
            consumers[0].fire(EVENTS.GROUP_JOIN, { memberAssignment: { [REQUEST_TOPIC]: [0] } })
            consumers[0].fire(EVENTS.CRASH, { error: new Error('retriable'), groupId: 'g', restart: true })

            expect(instance.role).toBe('joining')
        })

        it('keeps its work across a crash that kafkajs starts again and that joins within 30 s (the owner, 2026-12-01)', () => {
            vi.useFakeTimers()
            const release = vi.fn()
            instance.onRelease(release)
            consumers[0].fire(EVENTS.GROUP_JOIN, { memberAssignment: { [REQUEST_TOPIC]: [0] } })

            consumers[0].fire(EVENTS.CRASH, { error: new Error('retriable'), groupId: 'g', restart: true })
            vi.advanceTimersByTime(20_000)
            consumers[0].fire(EVENTS.GROUP_JOIN, { memberAssignment: { [REQUEST_TOPIC]: [0] } })
            vi.advanceTimersByTime(60_000)

            expect(instance.isActive).toBe(true)
            expect(release).not.toHaveBeenCalled()
        })

        it('gives its work up at once at the stop of the consumer', async () => {
            const release = vi.fn()
            instance.onRelease(release)
            consumers[0].fire(EVENTS.GROUP_JOIN, { memberAssignment: { [REQUEST_TOPIC]: [0] } })

            await service.stop()

            expect(release.mock.calls).toEqual([['stop']])
        })

    })

    describe('the stop', () => {

        it('waits, after it stopped, for the reply of a request that was being handled', async () => {
            let finish!: () => void
            handle.mockImplementationOnce(() => new Promise((resolve) => {
                finish = () => resolve({ late: true })
            }))
            await deliver(request('GetState'))
            await service.stop()
            expect(sent).toHaveLength(0)

            const settled = service.settle(5000)
            setTimeout(() => finish(), 50)
            await settled

            expect(replies().map(({ value }) => value)).toEqual([expect.objectContaining({ data: { late: true } })])
        })

        it('waits no longer than its limit, and says so', async () => {
            handle.mockImplementationOnce(() => new Promise(() => undefined))
            await deliver(request('GetState'))

            await service.settle(50)

            expect(lines(warn)).toContain('1 request(s) not answered within 0.05 s of the stop')
            expect(sent).toHaveLength(0)
        })

        it('returns at once when no request is being handled', async () => {
            await deliver(request('GetState'))

            await service.settle(60_000)

            expect(sent).toHaveLength(1)
        })

    })

})

describe('ageRefusal', () => {

    it('lets a request of up to 30 s either way run', () => {
        expect(ageRefusal(1_000_000, 1_000_000)).toBeNull()
        expect(ageRefusal(1_000_000, 1_030_000)).toBeNull()
        expect(ageRefusal(1_030_000, 1_000_000)).toBeNull()
        expect(ageRefusal(null, 1_000_000)).toBeNull()
    })

    it('refuses an older one and one from the future', () => {
        expect(ageRefusal(1_000_000, 1_030_001)).toBe('The request is too old (30 s): send it again')
        expect(ageRefusal(1_031_000, 1_000_000)).toBe('The clocks of the broker and the Supervisor differ by 31 s')
    })

})
