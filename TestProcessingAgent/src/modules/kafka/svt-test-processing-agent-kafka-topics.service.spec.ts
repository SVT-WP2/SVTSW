// @vitest-environment node
import { Logger } from '@nestjs/common'
import { ITopicConfig } from 'kafkajs'
import { MockInstance } from 'vitest'

import { SvtTestProcessingAgentKafkaTopics } from './svt-test-processing-agent-kafka-topics.service'
import { SvtTestProcessingAgentKafkaFactory } from './svt-test-processing-agent-kafka.factory'


const REQUEST = 'svt.test-processing-agent.request'

/** The admin client of kafkajs on a broker that has `existing` topics, the request topic as `request` says. */
class FakeAdmin {

    readonly created: ITopicConfig[] = []
    readonly connect = vi.fn(() => Promise.resolve())
    readonly disconnect = vi.fn(() => Promise.resolve())

    constructor(
        private readonly existing: string[],
        private readonly request: { partitions: number; timestampType: string } = { partitions: 1, timestampType: 'LogAppendTime' },
    ) {
    }

    listTopics(): Promise<string[]> {
        return Promise.resolve([...this.existing])
    }

    createTopics({ topics }: { topics: ITopicConfig[] }): Promise<boolean> {
        this.created.push(...topics)
        return Promise.resolve(true)
    }

    fetchTopicMetadata(): Promise<unknown> {
        const partitions = Array.from({ length: this.request.partitions }, (_, partitionId) => ({ partitionId }))
        return Promise.resolve({ topics: [{ name: REQUEST, partitions }] })
    }

    describeConfigs(): Promise<unknown> {
        const configEntries = [{ configName: 'message.timestamp.type', configValue: this.request.timestampType }]
        return Promise.resolve({ resources: [{ resourceName: REQUEST, configEntries }] })
    }

}

function topicsOn(admin: FakeAdmin): SvtTestProcessingAgentKafkaTopics {
    const factory = { create: () => ({ admin: () => admin }) } as unknown as SvtTestProcessingAgentKafkaFactory
    return new SvtTestProcessingAgentKafkaTopics(factory)
}

describe('SvtTestProcessingAgentKafkaTopics', () => {

    let warn: MockInstance<Logger['warn']>

    beforeEach(() => {
        vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
        warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    })

    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('creates the missing topics with one partition each and their settings, and the reply topic of the DB client', async () => {
        const admin = new FakeAdmin(['svt.test-processing-agent.request.reply'])

        await expect(topicsOn(admin).ensure()).resolves.toBe(true)

        expect(admin.created).toEqual([
            {
                topic: REQUEST,
                numPartitions: 1,
                replicationFactor: 1,
                configEntries: [{ name: 'message.timestamp.type', value: 'LogAppendTime' }],
            },
            {
                topic: 'svt.test-processing-agent.state',
                numPartitions: 1,
                replicationFactor: 1,
                configEntries: [{ name: 'retention.ms', value: '3600000' }, { name: 'segment.ms', value: '600000' }],
            },
            { topic: 'svt.db-agent.request.reply', numPartitions: 1, replicationFactor: 1, configEntries: [] },
        ])
        expect(warn).not.toHaveBeenCalled()
        expect(admin.disconnect).toHaveBeenCalled()
    })

    it('creates nothing when the broker has every topic', async () => {
        const admin = new FakeAdmin([
            REQUEST,
            'svt.test-processing-agent.request.reply',
            'svt.test-processing-agent.state',
            'svt.db-agent.request.reply',
        ])

        await topicsOn(admin).ensure()

        expect(admin.created).toEqual([])
    })

    it('warns, and works on, when the request topic has two partitions or the time stamps of the sender', async () => {
        const admin = new FakeAdmin([REQUEST], { partitions: 2, timestampType: 'CreateTime' })

        await expect(topicsOn(admin).ensure()).resolves.toBe(true)

        const lines = warn.mock.calls.map(([line]) => String(line))
        expect(lines).toEqual([
            expect.stringContaining(`Topic ${REQUEST} has 2 partitions: it must have one`),
            expect.stringContaining(`Topic ${REQUEST} has message.timestamp.type=CreateTime: it must be LogAppendTime`),
        ])
    })

})
