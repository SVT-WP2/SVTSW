// @vitest-environment node
import { Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { ProducerRecord } from 'kafkajs'

import { SvtWpAgentNextConfig } from '../../config'
import { SvtWpAgentNextInstanceService, SvtWpAgentNextKafkaProducer } from '../kafka'

import { SvtWpAgentNextStatePublisher } from './svt-wp-agent-next-state-publisher.service'
import { SvtWpAgentNextStateService } from './svt-wp-agent-next-state.service'


const config: Partial<SvtWpAgentNextConfig> = { machineName: 'WPSIM', version: '0.1.0', toolMock: false, stateIntervalMs: 5000 }

/** The `last` event of the stop (#429): the consumer has left its group by then, so the instance is not active any more. */
describe('SvtWpAgentNextStatePublisher.last', () => {

    let sent: ProducerRecord[]
    let send: ReturnType<typeof vi.fn<(record: ProducerRecord) => Promise<void>>>
    let instance: { isActive: boolean; onActive: () => () => void }
    let publisher: SvtWpAgentNextStatePublisher

    type Event = { data: { state: { seq: number } } }
    const seqs = () => sent.map((record) => (JSON.parse(String(record.messages[0].value)) as Event).data.state.seq)

    beforeEach(() => {
        sent = []
        send = vi.fn((record: ProducerRecord) => {
            sent.push(record)
            return Promise.resolve()
        })
        instance = { isActive: true, onActive: () => () => undefined }
        const configService = new ConfigService(config) as ConfigService<SvtWpAgentNextConfig, true>
        publisher = new SvtWpAgentNextStatePublisher(
            configService,
            new SvtWpAgentNextStateService(configService),
            { send } as unknown as SvtWpAgentNextKafkaProducer,
            instance as unknown as SvtWpAgentNextInstanceService,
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
        expect(sent[0]).toMatchObject({ topic: 'svt.wp-agent-next.state', messages: [{ key: 'WPSIM' }] })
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
