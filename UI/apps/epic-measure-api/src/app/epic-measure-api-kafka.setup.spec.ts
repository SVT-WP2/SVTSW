// @vitest-environment node
import { INestApplication } from '@nestjs/common'
import { ClientKafka } from '@nestjs/microservices'

import { EpicRequestContext } from '../common'

import {
    connectEpicMeasureApiKafkaClients,
    epicKafkaClientReplyTopics,
    ensureEpicMeasureApiKafkaTopics,
} from './epic-measure-api-kafka.setup'


const admin = vi.hoisted(() => ({
    connect: vi.fn(),
    disconnect: vi.fn(),
    listTopics: vi.fn(),
    createTopics: vi.fn(),
}))

vi.mock('kafkajs', async (importOriginal) => ({
    ...(await importOriginal<typeof import('kafkajs')>()),
    Kafka: class {

        admin(): typeof admin {
            return admin
        }

    },
}))

describe('ensureEpicMeasureApiKafkaTopics', () => {

    beforeEach(() => {
        vi.clearAllMocks()
    })

    const WP_AGENT_TOPICS = ['svt.wp-agent-next.request', 'svt.wp-agent-next.request.reply', 'svt.wp-agent-next.state']
    const TEST_PROCESSING_TOPICS = [
        'svt.test-processing-agent.request',
        'svt.test-processing-agent.request.reply',
        'svt.test-processing-agent.state',
    ]
    const SUPERVISOR_TOPICS = ['svt.supervisor.request', 'svt.supervisor.request.reply', 'svt.supervisor.state']

    it('creates the consumed topics that the broker has not got', async () => {
        admin.listTopics.mockResolvedValue(['svt.db-agent.request', ...WP_AGENT_TOPICS, ...TEST_PROCESSING_TOPICS, ...SUPERVISOR_TOPICS])

        await ensureEpicMeasureApiKafkaTopics(['kafka:9094'])

        expect(admin.createTopics).toHaveBeenCalledWith({
            waitForLeaders: true,
            topics: [{ topic: 'svt.db-agent.request.reply', numPartitions: 1, replicationFactor: 1 }],
        })
        expect(admin.disconnect).toHaveBeenCalled()
    })

    it('creates the topics of the WP agent, of the agents of the test setups and of the Supervisor with their settings', async () => {
        admin.listTopics.mockResolvedValue(['svt.db-agent.request', 'svt.db-agent.request.reply'])

        await ensureEpicMeasureApiKafkaTopics(['kafka:9094'])

        const serviceTopics = (prefix: string) => [
            {
                topic: `${prefix}.request`,
                numPartitions: 1,
                replicationFactor: 1,
                configEntries: [{ name: 'message.timestamp.type', value: 'LogAppendTime' }],
            },
            { topic: `${prefix}.request.reply`, numPartitions: 1, replicationFactor: 1 },
            {
                topic: `${prefix}.state`,
                numPartitions: 1,
                replicationFactor: 1,
                configEntries: [{ name: 'retention.ms', value: '3600000' }, { name: 'segment.ms', value: '600000' }],
            },
        ]
        expect(admin.createTopics).toHaveBeenCalledWith({
            waitForLeaders: true,
            topics: [
                ...serviceTopics('svt.wp-agent-next'),
                ...serviceTopics('svt.test-processing-agent'),
                ...serviceTopics('svt.supervisor'),
            ],
        })
    })

    it('creates nothing when the broker has every consumed topic', async () => {
        admin.listTopics.mockResolvedValue([
            'svt.db-agent.request',
            'svt.db-agent.request.reply',
            ...WP_AGENT_TOPICS,
            ...TEST_PROCESSING_TOPICS,
            ...SUPERVISOR_TOPICS,
        ])

        await ensureEpicMeasureApiKafkaTopics(['kafka:9094'])

        expect(admin.createTopics).not.toHaveBeenCalled()
        expect(admin.disconnect).toHaveBeenCalled()
    })

})

describe('epicKafkaClientReplyTopics', () => {

    /**
     * The guard of a NestJS upgrade: the reply topics are read from the protected `responsePatterns` of a real
     * `ClientKafka` (NestJS 11.0.12). If NestJS renames or drops it, every client would count as ready at once, and the
     * connect check at boot would wait for nothing; this case fails first.
     */
    it('reads the reply topics of a real ClientKafka, once each', () => {
        const client = new ClientKafka({ client: { brokers: ['localhost:9092'] } })
        client.subscribeToResponseOf('svt.db-agent.request')
        client.subscribeToResponseOf('svt.wp-agent-next.request')
        client.subscribeToResponseOf('svt.db-agent.request')

        expect(epicKafkaClientReplyTopics(client)).toEqual(['svt.db-agent.request.reply', 'svt.wp-agent-next.request.reply'])
    })

    it('has no reply topic for a client that subscribed to no reply', () => {
        expect(epicKafkaClientReplyTopics(new ClientKafka({ client: { brokers: ['localhost:9092'] } }))).toEqual([])
    })

})

describe('connectEpicMeasureApiKafkaClients', () => {

    /** A client of the services that subscribed to the replies of `replyTopic` (twice: two services share a client). */
    function fakeClient(assigned: boolean, seen: string[], replyTopic = 'svt.db-agent.request.reply'): ClientKafka {
        return Object.assign(Object.create(ClientKafka.prototype) as ClientKafka, {
            responsePatterns: [replyTopic, replyTopic],
            connect: vi.fn(() => {
                seen.push(EpicRequestContext.capture() ? 'in a request context' : 'outside')
                return Promise.resolve()
            }),
            getConsumerAssignments: () => (assigned ? { [replyTopic]: 0 } : {}),
        })
    }

    function fakeApp(...instances: unknown[]): INestApplication {
        return { get: () => ({ getProviders: () => instances.map((instance) => ({ instance })) }) } as unknown as INestApplication
    }

    it('connects every Kafka client outside any request context, also when it is called inside one', async () => {
        const seen: string[] = []
        const clients = [fakeClient(true, seen), fakeClient(true, seen)]

        const result = await EpicRequestContext.run(() => {
            EpicRequestContext.setUserId(1)
            return connectEpicMeasureApiKafkaClients(fakeApp(...clients, { notAClient: true }), 100)
        })

        expect(seen).toEqual(['outside', 'outside'])
        expect(result).toEqual({ clients, unassigned: 0 })
    })

    it('reports the clients that got no partition of the reply topic within the time', async () => {
        const seen: string[] = []

        const result = await connectEpicMeasureApiKafkaClients(fakeApp(fakeClient(true, seen), fakeClient(false, seen)), 100)

        expect(result.unassigned).toBe(1)
    })

    it('waits for the reply topic of each client: the WP agent client holds svt.wp-agent-next.request.reply', async () => {
        const seen: string[] = []
        const wpAgent = 'svt.wp-agent-next.request.reply'

        const ready = await connectEpicMeasureApiKafkaClients(fakeApp(fakeClient(true, seen), fakeClient(true, seen, wpAgent)), 100)
        const waiting = await connectEpicMeasureApiKafkaClients(fakeApp(fakeClient(false, seen, wpAgent)), 100)

        expect(ready.unassigned).toBe(0)
        expect(waiting.unassigned).toBe(1)
    })

    it('waits for every reply topic of a client: the test processing client reads those of its agents and of the DB agent', async () => {
        const client = (assignments: Record<string, number>) => Object.assign(Object.create(ClientKafka.prototype) as ClientKafka, {
            responsePatterns: ['svt.test-processing-agent.request.reply', 'svt.db-agent.request.reply'],
            connect: () => Promise.resolve(),
            getConsumerAssignments: () => assignments,
        })

        const half = await connectEpicMeasureApiKafkaClients(fakeApp(client({ 'svt.test-processing-agent.request.reply': 0 })), 100)
        const both = await connectEpicMeasureApiKafkaClients(
            fakeApp(client({ 'svt.test-processing-agent.request.reply': 0, 'svt.db-agent.request.reply': 0 })),
            100,
        )

        expect(half.unassigned).toBe(1)
        expect(both.unassigned).toBe(0)
    })

    it('counts a client that holds a partition of another topic, not of its reply topic, as waiting', async () => {
        const client = Object.assign(Object.create(ClientKafka.prototype) as ClientKafka, {
            responsePatterns: ['svt.wp-agent-next.request.reply'],
            connect: () => Promise.resolve(),
            getConsumerAssignments: () => ({ 'svt.db-agent.request.reply': 0 }),
        })

        const result = await connectEpicMeasureApiKafkaClients(fakeApp(client), 100)

        expect(result.unassigned).toBe(1)
    })

})
