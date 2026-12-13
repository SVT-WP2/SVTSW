// @vitest-environment node
import { Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'

import { SvtTestProcessingAgentConfig } from '../config'
import { SvtTestProcessingAgentDbClient, SvtTestProcessingAgentSetupReader } from '../modules/db'
import {
    SvtTestProcessingAgentInstanceService,
    SvtTestProcessingAgentKafkaProducer,
    SvtTestProcessingAgentKafkaTopics,
    SvtTestProcessingAgentRequestConsumer,
} from '../modules/kafka'
import { SvtTestProcessingAgentRuns } from '../modules/run'
import { SvtTestProcessingAgentStatePublisher } from '../modules/state'
import { SvtTestProcessingAgentTools } from '../modules/tools'

import { SvtTestProcessingAgentLifecycle } from './svt-test-processing-agent-lifecycle.service'


const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** The order of the start and of the stop, on fakes that note each call. */
describe('SvtTestProcessingAgentLifecycle', () => {

    let calls: string[]
    let instance: { isActive: boolean }
    let topicsReady: boolean

    function lifecycle(): SvtTestProcessingAgentLifecycle {
        const config: Partial<SvtTestProcessingAgentConfig> = { testSetupId: 7, kafka: { brokers: ['localhost:9185'] } }
        const note = (name: string) => () => {
            calls.push(name)
        }
        const later = (name: string, ms = 0) => async () => {
            await sleep(ms)
            calls.push(name)
        }
        const topics = { ensure: () => Promise.resolve().then(() => (calls.push('topics.ensure'), topicsReady)), stop: note('topics.stop') }
        const producer = { connect: later('producer.connect'), disconnect: later('producer.disconnect') }
        const db = { start: note('db.start'), stop: later('db.stop') }
        const consumer = {
            start: later('consumer.start'),
            stop: async () => {
                calls.push('consumer.stop')
                // The consumer leaves its group: the instance is not active after it, and gives its setup up.
                instance.isActive = false
                await sleep(0)
            },
            settle: (ms: number) => later(`consumer.settle ${ms}`)(),
        }
        const publisher = { start: note('publisher.start'), last: (wasActive: boolean) => later(`publisher.last ${String(wasActive)}`)() }
        const reader = { start: note('reader.start'), stop: note('reader.stop') }
        const tools = { start: note('tools.start'), stop: note('tools.stop') }
        const runs = {
            stop: async () => {
                calls.push(`runs.stop active=${String(instance.isActive)}`)
                await sleep(5)
                calls.push('runs.stopped')
            },
        }
        return new SvtTestProcessingAgentLifecycle(
            new ConfigService<SvtTestProcessingAgentConfig, true>(config),
            topics as unknown as SvtTestProcessingAgentKafkaTopics,
            producer as unknown as SvtTestProcessingAgentKafkaProducer,
            db as unknown as SvtTestProcessingAgentDbClient,
            consumer as unknown as SvtTestProcessingAgentRequestConsumer,
            publisher as unknown as SvtTestProcessingAgentStatePublisher,
            instance as unknown as SvtTestProcessingAgentInstanceService,
            reader as unknown as SvtTestProcessingAgentSetupReader,
            tools as unknown as SvtTestProcessingAgentTools,
            runs as unknown as SvtTestProcessingAgentRuns,
        )
    }

    beforeEach(() => {
        calls = []
        instance = { isActive: true }
        topicsReady = true
        vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    })

    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('starts the topics, the producer, the DB client, the consumer, then the timers: the state, the setup, the tools', async () => {
        await lifecycle().start()

        expect(calls).toEqual([
            'topics.ensure',
            'producer.connect',
            'db.start',
            'consumer.start',
            'publisher.start',
            'reader.start',
            'tools.start',
        ])
    })

    it('starts nothing more when it is stopped while it waits for the broker', async () => {
        topicsReady = false

        await lifecycle().start()

        expect(calls).toEqual(['topics.ensure'])
    })

    it('stops the test in flight while the instance is active, then the consumer, the timers, the replies, the last event, the DB client, '
        + 'the producer', async () => {
        await lifecycle().stop()

        expect(calls).toEqual([
            'runs.stop active=true',
            'runs.stopped',
            'topics.stop',
            'consumer.stop',
            'reader.stop',
            'tools.stop',
            'consumer.settle 5000',
            'publisher.last true',
            'db.stop',
            'producer.disconnect',
        ])
    })

    it('sends no last event when the instance was not active as the stop began', async () => {
        instance.isActive = false

        await lifecycle().stop()

        expect(calls).toContain('publisher.last false')
    })

})
