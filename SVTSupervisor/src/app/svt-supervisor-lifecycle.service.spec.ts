// @vitest-environment node
import { Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'

import { SvtSupervisorConfig } from '../config'
import { SvtSupervisorAgents, SvtSupervisorAgentsClient } from '../modules/agents'
import { SvtSupervisorDbClient } from '../modules/db'
import {
    SvtSupervisorInstanceService,
    SvtSupervisorKafkaProducer,
    SvtSupervisorKafkaTopics,
    SvtSupervisorRequestConsumer,
} from '../modules/kafka'
import { SvtSupervisorStatePublisher } from '../modules/state'

import { SvtSupervisorLifecycle } from './svt-supervisor-lifecycle.service'


const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** The order of the start and of the stop, on fakes that note each call. */
describe('SvtSupervisorLifecycle', () => {

    let calls: string[]
    let instance: { isActive: boolean }
    let topicsReady: boolean

    function lifecycle(): SvtSupervisorLifecycle {
        const config: Partial<SvtSupervisorConfig> = { kafka: { brokers: ['localhost:9185'] } }
        const note = (name: string) => () => {
            calls.push(name)
        }
        const later = (name: string, ms = 0) => async () => {
            await sleep(ms)
            calls.push(name)
        }
        const topics = { ensure: () => Promise.resolve().then(() => (calls.push('topics.ensure'), topicsReady)), stop: note('topics.stop') }
        const producer = { connect: later('producer.connect'), disconnect: later('producer.disconnect') }
        // The two stops note their start and their end: they run side by side, the longer one is the watch of the agents.
        const both = (name: string, ms: number) => async () => {
            calls.push(name)
            await sleep(ms)
            calls.push(`${name} done`)
        }
        const db = { start: note('db.start'), stop: both('db.stop', 5) }
        const agents = { start: note('agents.start'), stop: both('agents.stop', 15) }
        const agentsClient = { start: note('agentsClient.start'), stop: both('agentsClient.stop', 10) }
        const consumer = {
            start: later('consumer.start'),
            stop: async () => {
                calls.push('consumer.stop')
                // The consumer leaves its group: the instance is not active after it, and gives its work up.
                instance.isActive = false
                await sleep(0)
            },
            settle: (ms: number) => later(`consumer.settle ${ms}`)(),
        }
        const publisher = { start: note('publisher.start'), last: (wasActive: boolean) => later(`publisher.last ${String(wasActive)}`)() }
        return new SvtSupervisorLifecycle(
            new ConfigService<SvtSupervisorConfig, true>(config),
            topics as unknown as SvtSupervisorKafkaTopics,
            producer as unknown as SvtSupervisorKafkaProducer,
            db as unknown as SvtSupervisorDbClient,
            agents as unknown as SvtSupervisorAgents,
            agentsClient as unknown as SvtSupervisorAgentsClient,
            consumer as unknown as SvtSupervisorRequestConsumer,
            publisher as unknown as SvtSupervisorStatePublisher,
            instance as unknown as SvtSupervisorInstanceService,
            'ab12cd34',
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

    it('starts the topics, the producer, the DB client, the client of the agents, the watch of the agents, the consumer, then the '
        + 'timer of the state', async () => {
        await lifecycle().start()

        expect(calls).toEqual([
            'topics.ensure',
            'producer.connect',
            'db.start',
            'agentsClient.start',
            'agents.start',
            'consumer.start',
            'publisher.start',
        ])
    })

    it('starts nothing more when it is stopped while it waits for the broker', async () => {
        topicsReady = false

        await lifecycle().start()

        expect(calls).toEqual(['topics.ensure'])
    })

    it('stops the consumer, then waits for the replies, sends the last event, then stops the watch of the agents, the DB client '
        + 'and the client of the agents side by side, and the producer when all three have ended', async () => {
        await lifecycle().stop()

        expect(calls).toEqual([
            'topics.stop',
            'consumer.stop',
            'consumer.settle 5000',
            'publisher.last true',
            'agents.stop',
            'db.stop',
            'agentsClient.stop',
            'db.stop done',
            'agentsClient.stop done',
            'agents.stop done',
            'producer.disconnect',
        ])
    })

    it('logs the id of the run of the instance at the start', async () => {
        const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)

        await lifecycle().start()

        expect(log).toHaveBeenCalledWith('Starting the Supervisor on the broker localhost:9185, as the instance ab12cd34')
    })

    it('sends no last event when the instance was not active as the stop began', async () => {
        instance.isActive = false

        await lifecycle().stop()

        expect(calls).toContain('publisher.last false')
    })

})
