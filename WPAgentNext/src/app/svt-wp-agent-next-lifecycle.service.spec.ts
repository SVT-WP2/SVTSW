// @vitest-environment node
import { Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'

import { SvtWpAgentNextConfig } from '../config'
import { SvtWpAgentNextDbClient } from '../modules/db'
import {
    SvtWpAgentNextInstanceService,
    SvtWpAgentNextKafkaProducer,
    SvtWpAgentNextKafkaTopics,
    SvtWpAgentNextRequestConsumer,
} from '../modules/kafka'
import { SvtWpAgentNextStatePublisher } from '../modules/state'
import { SvtWpAgentNextToolCommands, SvtWpAgentNextToolProcess } from '../modules/tool'

import { SvtWpAgentNextLifecycle } from './svt-wp-agent-next-lifecycle.service'


const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** The order of the start and of the stop (#428, with the steps of the tool of #429), on fakes that note each call. */
describe('SvtWpAgentNextLifecycle', () => {

    let calls: string[]
    let instance: { isActive: boolean }

    function lifecycle(withTool = true): SvtWpAgentNextLifecycle {
        const config: Partial<SvtWpAgentNextConfig> = { machineName: 'WPSIM', kafka: { brokers: ['localhost:9185'] } }
        const note = (name: string) => () => {
            calls.push(name)
        }
        const later = (name: string, ms = 0) => async () => {
            await sleep(ms)
            calls.push(name)
        }
        const topics = { ensure: () => Promise.resolve(true).then(() => (calls.push('topics.ensure'), true)), stop: note('topics.stop') }
        const producer = { connect: later('producer.connect'), disconnect: later('producer.disconnect') }
        const db = { start: note('db.start'), stop: later('db.stop') }
        const consumer = {
            start: later('consumer.start'),
            stop: async () => {
                calls.push('consumer.stop')
                // The consumer leaves its group: the instance is not active after it.
                instance.isActive = false
                await sleep(0)
            },
            settle: (ms: number) => later(`consumer.settle ${ms}`)(),
        }
        const publisher = { start: note('publisher.start'), last: (wasActive: boolean) => later(`publisher.last ${String(wasActive)}`)() }
        const tool = { start: note('tool.start'), stop: later('tool.stop (ended)', 30) }
        const commands = { refresh: later('commands.refresh'), stop: note('commands.stop') }
        return new SvtWpAgentNextLifecycle(
            new ConfigService(config) as ConfigService<SvtWpAgentNextConfig, true>,
            topics as unknown as SvtWpAgentNextKafkaTopics,
            producer as unknown as SvtWpAgentNextKafkaProducer,
            db as unknown as SvtWpAgentNextDbClient,
            consumer as unknown as SvtWpAgentNextRequestConsumer,
            publisher as unknown as SvtWpAgentNextStatePublisher,
            instance as unknown as SvtWpAgentNextInstanceService,
            withTool ? tool as unknown as SvtWpAgentNextToolProcess : undefined,
            withTool ? commands as unknown as SvtWpAgentNextToolCommands : undefined,
        )
    }

    beforeEach(() => {
        calls = []
        instance = { isActive: true }
        vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    })

    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('starts the tool after the Kafka layer is up and the timer of the state runs', async () => {
        await lifecycle().start()
        await sleep(0)

        expect(calls).toEqual([
            'topics.ensure', 'producer.connect', 'db.start', 'consumer.start', 'publisher.start', 'tool.start', 'commands.refresh',
        ])
    })

    it('stops in the order of #429: consumer, tool, the reply in flight and one last event, DB client, producer', async () => {
        await lifecycle().stop()

        expect(calls).toEqual([
            'topics.stop',
            'consumer.stop',
            'commands.stop',
            'tool.stop (ended)',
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

    it('skips the steps of the tool in the mock, which has no tool module', async () => {
        const mock = lifecycle(false)

        await mock.start()
        await mock.stop()

        expect(calls.filter((call) => call.startsWith('tool') || call.startsWith('commands'))).toEqual([])
        expect(calls).toContain('publisher.last true')
    })

})
