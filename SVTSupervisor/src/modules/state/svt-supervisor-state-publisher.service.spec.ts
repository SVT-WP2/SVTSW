// @vitest-environment node
import { Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { ProducerRecord } from 'kafkajs'

import { SvtSupervisorConfig } from '../../config'
import { shapeOfStateEvent } from '../contract'
import { SvtSupervisorInstanceService, SvtSupervisorKafkaProducer } from '../kafka'

import { SvtSupervisorStatePublisher } from './svt-supervisor-state-publisher.service'
import { SvtSupervisorStateService } from './svt-supervisor-state.service'


const config: Partial<SvtSupervisorConfig> = { version: '0.1.0', stateIntervalMs: 5000 }

/** The `last` event of the stop: the consumer has left its group by then, so the instance is not active any more. */
describe('SvtSupervisorStatePublisher.last', () => {

    let sent: ProducerRecord[]
    let send: ReturnType<typeof vi.fn<(record: ProducerRecord) => Promise<void>>>
    let instance: { isActive: boolean; onActive: () => () => void }
    let publisher: SvtSupervisorStatePublisher

    type Event = { data: { state: { seq: number } } }
    /** The `seq` of each event sent so far; the value of each one checked against the contract. */
    const seqs = () => sent.map((record) => {
        const value = JSON.parse(String(record.messages[0].value)) as Event
        expect(shapeOfStateEvent.problems(value, 'event')).toEqual([])
        return value.data.state.seq
    })

    beforeEach(() => {
        sent = []
        send = vi.fn((record: ProducerRecord) => {
            sent.push(record)
            return Promise.resolve()
        })
        instance = { isActive: true, onActive: () => () => undefined }
        const configService = new ConfigService<SvtSupervisorConfig, true>(config)
        publisher = new SvtSupervisorStatePublisher(
            configService,
            new SvtSupervisorStateService(configService),
            { send } as unknown as SvtSupervisorKafkaProducer,
            instance as unknown as SvtSupervisorInstanceService,
        )
        vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    })

    afterEach(() => {
        publisher.stop()
        vi.restoreAllMocks()
        vi.useRealTimers()
    })

    it('sends one event when the instance was active as the stop began, though it is not active any more', async () => {
        instance.isActive = false

        await publisher.last(true)

        expect(seqs()).toEqual([1])
        expect(sent[0]).toMatchObject({ topic: 'svt.supervisor.state', messages: [{ key: 'supervisor' }] })
    })

    it('sends nothing when the instance was not active', async () => {
        await publisher.last(false)

        expect(send).not.toHaveBeenCalled()
    })

    it('sends it after the event on its way, and waits for it', async () => {
        let release!: () => void
        send.mockImplementationOnce((record: ProducerRecord) => new Promise<void>((resolve) => {
            sent.push(record)
            release = resolve
        }))
        publisher.publish()
        instance.isActive = false

        const last = publisher.last(true)
        await new Promise((resolve) => setTimeout(resolve, 20))
        expect(seqs()).toEqual([1])
        release()
        await last

        expect(seqs()).toEqual([1, 2])
    })

    it('waits no longer than its limit for a broker that does not take the event', async () => {
        send.mockImplementation(() => new Promise<void>(() => undefined))

        await publisher.last(true, 50)

        expect(send).toHaveBeenCalledTimes(1)
    })

    it('ends the timer', async () => {
        vi.useFakeTimers()
        publisher.start()

        await publisher.last(false)
        vi.advanceTimersByTime(30_000)

        expect(send).not.toHaveBeenCalled()
    })

})
