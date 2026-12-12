// @vitest-environment node
import { Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { ClientKafka } from '@nestjs/microservices'
import { ConsumerCrashEvent } from 'kafkajs'
import { of } from 'rxjs'
import { Mock } from 'vitest'

import { SvtTestProcessingAgentConfig } from '../../config'

import {
    buildSvtTestProcessingAgentDbClientOptions,
    SvtTestProcessingAgentDbClientConsumerEvents,
    SvtTestProcessingAgentDbClientOptions,
    SvtTestProcessingAgentKafkaDbClient,
} from './svt-test-processing-agent-kafka-db-client'


const config: Partial<SvtTestProcessingAgentConfig> = { testSetupId: 7, kafka: { brokers: ['localhost:9'] }, dbTimeoutMs: 5000 }
const configService = {
    get: (key: keyof SvtTestProcessingAgentConfig) => config[key],
} as unknown as ConfigService<SvtTestProcessingAgentConfig, true>
const REPLY_TOPIC = 'svt.db-agent.request.reply'
const REPLY = { type: 'GetAllSvtTestSetupsReply', status: 'Success', data: { items: [], totalCount: 0 }, error: { code: 0, message: '' } }

/** A `ClientKafka` without a broker: its consumer's events are played by the test. */
class FakeClientKafka {

    assignments: Record<string, number> = {}
    readonly connect = vi.fn(() => Promise.resolve())
    readonly close = vi.fn(() => Promise.resolve())
    readonly send = vi.fn(() => of(REPLY))
    readonly subscribeToResponseOf = vi.fn()

    constructor(readonly options: SvtTestProcessingAgentDbClientOptions, readonly events: SvtTestProcessingAgentDbClientConsumerEvents) {
    }

    getConsumerAssignments(): Record<string, number> {
        return this.assignments
    }

    /** Its consumer joined its group, with the reply partition or without. */
    join(holds = true): void {
        this.assignments = holds ? { [REPLY_TOPIC]: 0 } : {}
        this.events.joined()
    }

    crash(restart: boolean): void {
        this.events.crashed({ payload: { error: new Error('crashed'), groupId: 'g', restart } } as unknown as ConsumerCrashEvent)
    }

}

/** The real client with fake `ClientKafka`s. */
class TestDbClient extends SvtTestProcessingAgentKafkaDbClient {

    readonly clients: FakeClientKafka[] = []
    /** Changes each new fake before it is used. */
    prepare: (client: FakeClientKafka) => void = () => undefined

    protected override createClient(
        options: SvtTestProcessingAgentDbClientOptions,
        events: SvtTestProcessingAgentDbClientConsumerEvents,
    ): ClientKafka {
        const client = new FakeClientKafka(options, events)
        this.clients.push(client)
        this.prepare(client)
        return client as unknown as ClientKafka
    }

}

const flush = () => new Promise((resolve) => setImmediate(resolve))

describe('SvtTestProcessingAgentKafkaDbClient', () => {

    let client: TestDbClient
    let ready: Mock<() => void>

    beforeEach(() => {
        vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
        vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
        vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
        client = new TestDbClient(configService)
        ready = vi.fn()
        client.onReady(ready)
    })

    afterEach(async () => {
        await client.stop()
        vi.restoreAllMocks()
        vi.useRealTimers()
    })

    it('rejects a request before it is ready, with a reason that counts as no reply', async () => {
        const real = new SvtTestProcessingAgentKafkaDbClient(configService)

        expect(real.isReady).toBe(false)
        await expect(real.request('GetAllSvtTestSetups', { filter: { ids: [7] } })).rejects.toThrow('The DB client is not ready')
    })

    it('uses the size limits of the BFF, a group of its own per instance, and never commits', () => {
        expect(buildSvtTestProcessingAgentDbClientOptions(7, 'ab12cd34', ['kafka:9092'])).toMatchObject({
            client: { clientId: 'svt-test-processing-agent.7', brokers: ['kafka:9092'] },
            consumer: { groupId: 'svt-test-processing-agent.7.ab12cd34', maxBytes: 20971520, maxBytesPerPartition: 20971520 },
            run: { autoCommit: false },
        })
    })

    it('is ready once its consumer holds the reply partition, and tells the listeners of onReady once', async () => {
        client.start()
        await flush()
        const [first] = client.clients
        expect(first.subscribeToResponseOf).toHaveBeenCalledWith('svt.db-agent.request')
        expect(client.isReady).toBe(false)

        first.join(false)
        expect(client.isReady).toBe(false)
        first.join()
        first.join()

        expect(client.isReady).toBe(true)
        expect(ready).toHaveBeenCalledTimes(1)
        await expect(client.request('GetAllSvtTestSetups', { filter: { ids: [7] } }, { userId: 12 })).resolves.toEqual(REPLY)
        expect(first.send).toHaveBeenCalledWith('svt.db-agent.request', {
            value: { type: 'GetAllSvtTestSetups', data: { filter: { ids: [7] } } },
            headers: { svt_userId: '12' },
        })
    })

    it('is not ready after a crash that kafkajs restarts, and ready again when the consumer joins again', async () => {
        client.start()
        await flush()
        const [first] = client.clients
        first.join()

        first.crash(true)
        expect(client.isReady).toBe(false)
        await expect(client.request('GetAllSvtTestSetups', {})).rejects.toThrow('The DB client is not ready')

        first.join()
        expect(client.isReady).toBe(true)
        expect(ready).toHaveBeenCalledTimes(2)
        expect(client.clients).toHaveLength(1)
        expect(first.close).not.toHaveBeenCalled()
    })

    it('closes a client whose consumer kafkajs does not restart, and connects one new client after 5 s', async () => {
        vi.useFakeTimers()
        client.start()
        await vi.advanceTimersByTimeAsync(0)
        const [first] = client.clients
        first.join()

        first.crash(false)
        first.crash(false)
        await vi.advanceTimersByTimeAsync(4900)
        expect(first.close).toHaveBeenCalledTimes(1)
        expect(client.clients).toHaveLength(1)
        expect(client.isReady).toBe(false)

        await vi.advanceTimersByTimeAsync(200)
        expect(client.clients).toHaveLength(2)
        // The events of the old client are not heard any more.
        first.join()
        expect(client.isReady).toBe(false)

        client.clients[1].join()
        expect(client.isReady).toBe(true)
        expect(ready).toHaveBeenCalledTimes(2)
    })

    it('replaces a client whose consumer died while it was connecting (kafkajs ends run() before such a crash)', async () => {
        vi.useFakeTimers()
        let finish!: () => void
        client.prepare = (fake) => {
            if (client.clients.length === 1) {
                fake.connect.mockImplementation(() => new Promise<void>((resolve) => {
                    finish = resolve
                }))
            }
        }
        client.start()
        await vi.advanceTimersByTimeAsync(0)
        const [first] = client.clients

        first.crash(false)
        finish()
        await vi.advanceTimersByTimeAsync(0)
        expect(first.close).toHaveBeenCalledTimes(1)
        expect(client.clients).toHaveLength(1)

        await vi.advanceTimersByTimeAsync(5100)
        expect(client.clients).toHaveLength(2)
        client.clients[1].join()
        expect(client.isReady).toBe(true)
    })

    it('tries again every 5 s while it cannot connect, with a new client each time', async () => {
        vi.useFakeTimers()
        client.prepare = (fake) => {
            if (client.clients.length < 3) {
                fake.connect.mockRejectedValue(new Error('broker away'))
            }
        }
        client.start()
        await vi.advanceTimersByTimeAsync(10_100)

        expect(client.clients).toHaveLength(3)
        expect(client.clients.map((fake) => fake.close.mock.calls.length)).toEqual([1, 1, 0])
    })

})
