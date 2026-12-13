// @vitest-environment node
import { Logger } from '@nestjs/common'
import { ITopicConfig } from 'kafkajs'
import { MockInstance } from 'vitest'

import { SvtSupervisorKafkaTopics } from './svt-supervisor-kafka-topics.service'
import { SvtSupervisorKafkaFactory } from './svt-supervisor-kafka.factory'


const REQUEST = 'svt.supervisor.request'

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

function topicsOn(admin: FakeAdmin): SvtSupervisorKafkaTopics {
    const factory = { create: () => ({ admin: () => admin }) } as unknown as SvtSupervisorKafkaFactory
    return new SvtSupervisorKafkaTopics(factory)
}

const STATES = [{ name: 'retention.ms', value: '3600000' }, { name: 'segment.ms', value: '600000' }]

describe('SvtSupervisorKafkaTopics', () => {

    let warn: MockInstance<Logger['warn']>

    beforeEach(() => {
        vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
        warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    })

    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('creates its own topics, the reply topic of the DB client and the topics of the agents, with their settings', async () => {
        const admin = new FakeAdmin(['svt.supervisor.request.reply'])

        await expect(topicsOn(admin).ensure()).resolves.toBe(true)

        expect(admin.created).toEqual([
            {
                topic: REQUEST,
                numPartitions: 1,
                replicationFactor: 1,
                configEntries: [{ name: 'message.timestamp.type', value: 'LogAppendTime' }],
            },
            { topic: 'svt.supervisor.state', numPartitions: 1, replicationFactor: 1, configEntries: STATES },
            { topic: 'svt.db-agent.request.reply', numPartitions: 1, replicationFactor: 1, configEntries: [] },
            {
                topic: 'svt.test-processing-agent.request',
                numPartitions: 1,
                replicationFactor: 1,
                configEntries: [{ name: 'message.timestamp.type', value: 'LogAppendTime' }],
            },
            { topic: 'svt.test-processing-agent.request.reply', numPartitions: 1, replicationFactor: 1, configEntries: [] },
            { topic: 'svt.test-processing-agent.state', numPartitions: 1, replicationFactor: 1, configEntries: STATES },
        ])
        expect(warn).not.toHaveBeenCalled()
        expect(admin.disconnect).toHaveBeenCalled()
    })

    it('creates nothing when the broker has every topic', async () => {
        const admin = new FakeAdmin([
            REQUEST,
            'svt.supervisor.request.reply',
            'svt.supervisor.state',
            'svt.db-agent.request.reply',
            'svt.test-processing-agent.request',
            'svt.test-processing-agent.request.reply',
            'svt.test-processing-agent.state',
        ])

        await topicsOn(admin).ensure()

        expect(admin.created).toEqual([])
    })

    it('warns, and works on, when the request topic has two partitions or the time stamps of the sender', async () => {
        const admin = new FakeAdmin([REQUEST], { partitions: 2, timestampType: 'CreateTime' })

        await expect(topicsOn(admin).ensure()).resolves.toBe(true)

        const lines = warn.mock.calls.map(([line]) => String(line))
        expect(lines).toEqual([
            expect.stringContaining(`Topic ${REQUEST} has 2 partitions: it must have one, else two instances of the Supervisor`),
            expect.stringContaining(`Topic ${REQUEST} has message.timestamp.type=CreateTime: it must be LogAppendTime`),
        ])
    })

    it('tries again every 5 s while the broker does not answer, and ends without the topics when it is stopped', async () => {
        vi.useFakeTimers()
        const admin = new FakeAdmin([])
        admin.connect.mockRejectedValue(new Error('broker away'))
        const topics = topicsOn(admin)

        const ensured = topics.ensure()
        await vi.advanceTimersByTimeAsync(10_100)
        expect(admin.connect).toHaveBeenCalledTimes(3)
        topics.stop()

        await expect(ensured).resolves.toBe(false)
        expect(warn.mock.calls.map(([line]) => String(line))).toContain(
            'Preparing the topics on the broker failed (broker away): trying again in 5 s',
        )
        vi.useRealTimers()
    })

})
