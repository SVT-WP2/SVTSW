// @vitest-environment node
import { EventEmitter } from 'node:events'

import { Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { ConsumerRunConfig, EachMessagePayload } from 'kafkajs'

import { SvtWpAgentNextConfig } from '../../config'
import { SvtWpAgentNextKafkaFactory } from '../kafka'

import { SvtWpAgentNextHeartbeatConsumer } from './svt-wp-agent-next-heartbeat-consumer.service'
import { SvtWpAgentNextOldAgentHeartbeat } from './svt-wp-agent-next-old-agent.models'


const TOPIC = 'svt.wp-agent.heartbeat'
const EVENTS = { GROUP_JOIN: 'consumer.group_join', CRASH: 'consumer.crash', STOP: 'consumer.stop' }

/** A kafkajs consumer without a broker: it keeps its config and the `eachMessage` of `run`, and plays the events. */
class FakeConsumer extends EventEmitter {

    readonly events = EVENTS
    readonly connect = vi.fn(() => Promise.resolve())
    readonly subscribe = vi.fn((_subscription: { topic: string; fromBeginning: boolean }) => Promise.resolve())
    readonly disconnect = vi.fn(() => Promise.resolve())
    readonly commitOffsets = vi.fn(() => Promise.resolve())
    runConfig?: ConsumerRunConfig

    constructor(readonly config: Record<string, unknown>) {
        super()
    }

    run(config: ConsumerRunConfig): Promise<void> {
        this.runConfig = config
        return Promise.resolve()
    }

    fire(event: string, payload: unknown): void {
        this.emit(event, { id: 0, type: event, timestamp: Date.now(), payload })
    }

}

function record(value: unknown): Pick<EachMessagePayload, 'message'> {
    return {
        message: {
            key: null,
            value: value === null ? null : Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)),
            headers: {},
            timestamp: String(Date.now()),
            attributes: 0,
            offset: '0',
            size: 0,
        },
    }
}

describe('SvtWpAgentNextHeartbeatConsumer', () => {

    const config = { machineName: 'WPSIM' } as Partial<SvtWpAgentNextConfig>
    const configService = { get: (key: keyof SvtWpAgentNextConfig) => config[key] } as unknown as ConfigService<SvtWpAgentNextConfig, true>
    let topics: string[]
    /** `listTopics` fails while set: the broker does not answer. */
    let brokerAway: boolean
    let consumers: FakeConsumer[]
    let createTopics: ReturnType<typeof vi.fn>
    let clientIds: string[]
    let service: SvtWpAgentNextHeartbeatConsumer

    beforeEach(() => {
        vi.useFakeTimers()
        topics = ['svt.wp-agent-next.request']
        brokerAway = false
        consumers = []
        clientIds = []
        createTopics = vi.fn(() => Promise.resolve(true))
        const factory = {
            create: (suffix = '') => {
                clientIds.push(`svt-wp-agent-next.wpsim${suffix}`)
                return {
                    admin: () => ({
                        connect: () => brokerAway ? Promise.reject(new Error('Connection error: connect ECONNREFUSED')) : Promise.resolve(),
                        disconnect: () => Promise.resolve(),
                        listTopics: () => Promise.resolve([...topics]),
                        createTopics,
                    }),
                    consumer: (consumerConfig: Record<string, unknown>) => {
                        const consumer = new FakeConsumer(consumerConfig)
                        consumers.push(consumer)
                        return consumer
                    },
                }
            },
        } as unknown as SvtWpAgentNextKafkaFactory
        service = new SvtWpAgentNextHeartbeatConsumer(configService, factory)
        vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
        vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
        vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
        vi.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined)
    })

    afterEach(async () => {
        await service.stop()
        for (const consumer of consumers) {
            expect(consumer.commitOffsets).not.toHaveBeenCalled()
        }
        expect(createTopics).not.toHaveBeenCalled()
        vi.restoreAllMocks()
        vi.useRealTimers()
    })

    it('subscribes at the end of the topic, with a new group, without committing and without creating the topic', async () => {
        topics.push(TOPIC)
        service.start()
        await vi.advanceTimersByTimeAsync(0)

        expect(service.topic).toBe('present')
        expect(consumers).toHaveLength(1)
        const [consumer] = consumers
        expect(consumer.config).toMatchObject({ allowAutoTopicCreation: false })
        expect(String(consumer.config['groupId'])).toMatch(/^svt-wp-agent-next\.wpsim\.old-agent\.[0-9a-f]{8}$/)
        expect(consumer.subscribe).toHaveBeenCalledWith({ topic: TOPIC, fromBeginning: false })
        expect(consumer.runConfig?.autoCommit).toBe(false)
        expect(clientIds).toContain('svt-wp-agent-next.wpsim-old-agent')

        // Listening from its join on.
        expect(service.listeningSince).toBeNull()
        consumer.fire(EVENTS.GROUP_JOIN, { memberAssignment: { [TOPIC]: [0] } })
        expect(service.listeningSince).toBe(Date.now())
    })

    it('gives every heartbeat that can be read to its listeners, and skips a record that cannot be read', async () => {
        const heard: SvtWpAgentNextOldAgentHeartbeat[] = []
        service.onHeartbeat((heartbeat) => heard.push(heartbeat))

        await service.eachMessage(record({ timestamp: 1, status: 'alive', waferAgentName: 'WPSIM_DEV', wpMachineId: 3 }))
        await service.eachMessage(record('not json'))
        await service.eachMessage(record(null))
        await service.eachMessage(record({ waferAgentName: 'WPOTHER', wpMachineId: null }))

        expect(heard).toEqual([{ waferAgentName: 'WPSIM_DEV', wpMachineId: 3 }, { waferAgentName: 'WPOTHER', wpMachineId: null }])
    })

    it('does not subscribe while the topic is missing, and subscribes within 30 s once it is there', async () => {
        service.start()
        await vi.advanceTimersByTimeAsync(0)

        expect(service.topic).toBe('missing')
        expect(consumers).toEqual([])

        topics.push(TOPIC)
        await vi.advanceTimersByTimeAsync(29_000)
        expect(consumers).toEqual([])

        await vi.advanceTimersByTimeAsync(1000)
        expect(service.topic).toBe('present')
        expect(consumers).toHaveLength(1)
        expect(consumers[0].subscribe).toHaveBeenCalledWith({ topic: TOPIC, fromBeginning: false })
    })

    it('tries the broker again every 5 s while it does not answer', async () => {
        brokerAway = true
        service.start()
        await vi.advanceTimersByTimeAsync(0)
        expect(service.topic).toBe('unknown')

        topics.push(TOPIC)
        brokerAway = false
        await vi.advanceTimersByTimeAsync(5000)

        expect(service.topic).toBe('present')
        expect(consumers).toHaveLength(1)
    })

    describe('a crash (the rule of #428)', () => {

        beforeEach(async () => {
            topics.push(TOPIC)
            service.start()
            await vi.advanceTimersByTimeAsync(0)
            consumers[0].fire(EVENTS.GROUP_JOIN, { memberAssignment: { [TOPIC]: [0] } })
        })

        it('does nothing when kafkajs starts the consumer again (restart: true); it listens again from the next join', async () => {
            consumers[0].fire(EVENTS.CRASH, { error: new Error('retriable'), groupId: 'g', restart: true })
            expect(service.listeningSince).toBeNull()
            await vi.advanceTimersByTimeAsync(10_000)

            expect(consumers).toHaveLength(1)
            expect(consumers[0].disconnect).not.toHaveBeenCalled()
            consumers[0].fire(EVENTS.GROUP_JOIN, { memberAssignment: { [TOPIC]: [0] } })
            expect(service.listeningSince).toBe(Date.now())
        })

        it('disconnects it and builds one new consumer, with a new group, after 5 s when kafkajs does not (restart: false)', async () => {
            const [first] = consumers
            first.fire(EVENTS.CRASH, { error: new Error('not retriable'), groupId: 'g', restart: false })
            first.fire(EVENTS.CRASH, { error: new Error('not retriable'), groupId: 'g', restart: false })
            await vi.advanceTimersByTimeAsync(4900)
            expect(first.disconnect).toHaveBeenCalledTimes(1)
            expect(consumers).toHaveLength(1)
            expect(service.listeningSince).toBeNull()

            await vi.advanceTimersByTimeAsync(200)

            expect(consumers).toHaveLength(2)
            expect(consumers[1].config['groupId']).not.toBe(first.config['groupId'])
            // The events of the old consumer are not heard any more.
            first.fire(EVENTS.GROUP_JOIN, { memberAssignment: { [TOPIC]: [0] } })
            expect(service.listeningSince).toBeNull()
        })

    })

    it('stops: the consumer leaves, and nothing is known until the next start', async () => {
        topics.push(TOPIC)
        service.start()
        service.start()
        await vi.advanceTimersByTimeAsync(0)
        consumers[0].fire(EVENTS.GROUP_JOIN, { memberAssignment: { [TOPIC]: [0] } })

        await service.stop()

        expect(consumers).toHaveLength(1)
        expect(consumers[0].disconnect).toHaveBeenCalledTimes(1)
        expect(service.topic).toBe('unknown')
        expect(service.listeningSince).toBeNull()
        expect(service.isRunning).toBe(false)

        service.start()
        await vi.advanceTimersByTimeAsync(0)
        expect(consumers).toHaveLength(2)
    })

    it('stops while it waits for the topic: no consumer is built later', async () => {
        service.start()
        await vi.advanceTimersByTimeAsync(0)
        await service.stop()

        topics.push(TOPIC)
        await vi.advanceTimersByTimeAsync(60_000)

        expect(consumers).toEqual([])
    })

})
