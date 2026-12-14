// @vitest-environment node
import { Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { ClientKafka } from '@nestjs/microservices'
import { NEVER, Observable, of } from 'rxjs'
import { Mock } from 'vitest'

import { SvtSupervisorConfig } from '../../config'
import { SvtSupervisorKafkaClientOptions, SvtSupervisorKafkaConsumerEvents } from '../kafka'

import { SVT_SUPERVISOR_AGENTS_NOT_READY } from './svt-supervisor-agents-client'
import { buildSvtSupervisorAgentsClientOptions, SvtSupervisorKafkaAgentsClient } from './svt-supervisor-kafka-agents-client'


const config: Partial<SvtSupervisorConfig> = { kafka: { brokers: ['localhost:9'] } }
const configService = {
    get: (key: keyof SvtSupervisorConfig) => config[key],
} as unknown as ConfigService<SvtSupervisorConfig, true>
const REQUEST_TOPIC = 'svt.test-processing-agent.request'
const REPLY_TOPIC = 'svt.test-processing-agent.request.reply'
const REPLY = { type: 'StartTestReply', status: 'Success', data: { testId: 11, acceptedAt: '2026-12-13T10:00:00.000Z' },
    error: { code: 0, message: '' } }

/** A `ClientKafka` without a broker: its consumer's events are played by the test. */
class FakeClientKafka {

    assignments: Record<string, number> = {}
    readonly connect = vi.fn(() => Promise.resolve())
    readonly close = vi.fn(() => Promise.resolve())
    readonly send: Mock<(topic: string, record: unknown) => Observable<unknown>> = vi.fn(() => of(REPLY))
    readonly subscribeToResponseOf = vi.fn()

    constructor(readonly options: SvtSupervisorKafkaClientOptions, readonly events: SvtSupervisorKafkaConsumerEvents) {
    }

    getConsumerAssignments(): Record<string, number> {
        return this.assignments
    }

    /** Its consumer joined its group, with the reply partition. */
    join(): void {
        this.assignments = { [REPLY_TOPIC]: 0 }
        this.events.joined()
    }

}

/** The real client with fake `ClientKafka`s. */
class TestAgentsClient extends SvtSupervisorKafkaAgentsClient {

    readonly clients: FakeClientKafka[] = []

    protected override createClient(options: SvtSupervisorKafkaClientOptions, events: SvtSupervisorKafkaConsumerEvents): ClientKafka {
        const client = new FakeClientKafka(options, events)
        this.clients.push(client)
        return client as unknown as ClientKafka
    }

}

const flush = () => new Promise((resolve) => setImmediate(resolve))

/** The client of the agents: its options, ready when it holds the reply partition, the header, the texts. */
describe('SvtSupervisorKafkaAgentsClient', () => {

    let client: TestAgentsClient

    beforeEach(() => {
        vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
        vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
        client = new TestAgentsClient(configService, 'ab12cd34')
    })

    afterEach(async () => {
        await client.stop()
        vi.restoreAllMocks()
        vi.useRealTimers()
    })

    it('has a group of its own per run of the instance, short fetches, and never commits', () => {
        for (const instanceId of ['ab12cd34', '0f0f0f0f']) {
            expect(buildSvtSupervisorAgentsClientOptions(instanceId, ['kafka:9092'])).toEqual({
                client: { clientId: 'svt-supervisor-agents', brokers: ['kafka:9092'], logLevel: expect.any(Number) as number },
                producer: { createPartitioner: expect.any(Function) as () => unknown },
                consumer: { groupId: `svt-supervisor.agents.${instanceId}`, maxWaitTimeInMs: 1000 },
                run: { autoCommit: false },
            })
        }
    })

    it('rejects a request before it is ready, with the text that counts as "not connected"', async () => {
        const real = new SvtSupervisorKafkaAgentsClient(configService, 'ab12cd34')

        expect(real.isReady).toBe(false)
        await expect(real.request('StartTest' as never, { testSetupId: 7, testId: 11 }, { userId: 2, waitMs: 1000 }))
            .rejects.toThrow(SVT_SUPERVISOR_AGENTS_NOT_READY)
        expect(SVT_SUPERVISOR_AGENTS_NOT_READY).toBe('The client of the agents is not ready')
    })

    it('subscribes to the replies of the request topic of the agents, is ready once it holds their partition, and tells '
        + 'the listeners of onReady', async () => {
        const ready = vi.fn()
        client.onReady(ready)
        client.start()
        await flush()
        const [first] = client.clients
        expect(first.subscribeToResponseOf).toHaveBeenCalledWith(REQUEST_TOPIC)
        expect(first.options.consumer?.groupId).toBe('svt-supervisor.agents.ab12cd34')
        expect(client.isReady).toBe(false)

        first.join()

        expect(client.isReady).toBe(true)
        expect(ready).toHaveBeenCalledTimes(1)
    })

    it('sends { type, data } with the header svt_userId of the user, without a header when there is none, and resolves '
        + 'with the reply envelope', async () => {
        client.start()
        await flush()
        client.clients[0].join()

        await expect(client.request('StartTest' as never, { testSetupId: 7, testId: 11 }, { userId: 2, waitMs: 1000 }))
            .resolves.toEqual(REPLY)
        await client.request('StartTest' as never, { testSetupId: 7, testId: 12 }, { waitMs: 1000 })

        expect(client.clients[0].send.mock.calls).toEqual([
            [REQUEST_TOPIC, { value: { type: 'StartTest', data: { testSetupId: 7, testId: 11 } }, headers: { svt_userId: '2' } }],
            [REQUEST_TOPIC, { type: 'StartTest', data: { testSetupId: 7, testId: 12 } }],
        ])
    })

    it('rejects with the text of the time when no reply comes within waitMs', async () => {
        vi.useFakeTimers()
        client.start()
        await vi.advanceTimersByTimeAsync(0)
        client.clients[0].join()
        client.clients[0].send.mockReturnValue(NEVER)

        const answer = client.request('AbortTest' as never, { testSetupId: 7, testId: 11 }, { userId: 2, waitMs: 3000 })
        const outcome = expect(answer).rejects.toThrow('The agent of test setup 7 did not answer within 3000 ms')
        await vi.advanceTimersByTimeAsync(3000)
        await outcome
    })

})
