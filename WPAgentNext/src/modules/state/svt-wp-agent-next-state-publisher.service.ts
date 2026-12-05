import { Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import { SvtWpAgentNextConfig } from '../../config'
import { errorText, SvtWpAgentNextInstanceService, SvtWpAgentNextKafkaProducer } from '../kafka'

import { SvtWpAgentNextStateService } from './svt-wp-agent-next-state.service'


/**
 * Publishes the state document on `svt.wp-agent-next.state`: after every real change (all the changes of one turn of
 * the event loop are one event), when the instance becomes active, and every `SVT_WP_AGENT_NEXT_STATE_INTERVAL_MS`,
 * changed or not. The record has the machine name as its key and `{ type: 'WpMachineState', data: { state } }` as its
 * value.
 *
 * - **The timer is on time and never waits**: a tick sends the event and starts what listens to it (the read of the DB)
 *   without waiting for anything.
 * - **A standby instance sends nothing.**
 * - **An event that cannot be sent is dropped, not queued**: the next one carries everything. One event is sent at a
 *   time; a change while one is on its way makes one more event after it, with the document of that moment, so the
 *   last event always carries the last state and events never overtake each other.
 */
@Injectable()
export class SvtWpAgentNextStatePublisher {

    private readonly logger = new Logger(SvtWpAgentNextStatePublisher.name)
    private readonly machineName: string
    private readonly intervalMs: number
    private readonly tickListeners = new Set<() => void>()
    private timer?: NodeJS.Timeout
    private immediate?: NodeJS.Immediate
    private sending = false
    private another = false
    private failing = false
    /** The event on its way, while one is. */
    private inFlight?: Promise<void>

    constructor(
        configService: ConfigService<SvtWpAgentNextConfig, true>,
        private readonly state: SvtWpAgentNextStateService,
        private readonly producer: SvtWpAgentNextKafkaProducer,
        private readonly instance: SvtWpAgentNextInstanceService,
    ) {
        this.machineName = configService.get('machineName', { infer: true })
        this.intervalMs = configService.get('stateIntervalMs', { infer: true })
        this.state.onChange(() => this.schedule())
        this.instance.onActive(() => this.schedule())
    }

    /** Starts the timer. */
    start(): void {
        this.stop()
        this.timer = setInterval(() => this.tick(), this.intervalMs)
    }

    stop(): void {
        clearInterval(this.timer)
        this.timer = undefined
        if (this.immediate) {
            clearImmediate(this.immediate)
            this.immediate = undefined
        }
    }

    /** Called at every tick of the timer, after its event was started; a listener must not wait for anything. */
    onTick(listener: () => void): () => void {
        this.tickListeners.add(listener)
        return () => this.tickListeners.delete(listener)
    }

    /** One event now (when active). It carries every change so far: an event that a change had planned is not needed. */
    publish(): void {
        if (this.immediate) {
            clearImmediate(this.immediate)
            this.immediate = undefined
        }
        if (!this.instance.isActive) {
            return
        }
        if (this.sending) {
            this.another = true
            return
        }
        this.sending = true
        this.inFlight = this.send()
            .finally(() => {
                this.sending = false
                this.inFlight = undefined
                if (this.another) {
                    this.another = false
                    this.publish()
                }
            })
    }

    /**
     * The last event of a stop: the timer ends, and when the instance was active as the stop began (its consumer has
     * left the group since, so it counts as active no more), one event with the document of this moment is sent after
     * the one on its way, and waited for (at most `limitMs`).
     */
    async last(wasActive: boolean, limitMs = 5000): Promise<void> {
        this.stop()
        if (!wasActive) {
            return
        }
        let timer: NodeJS.Timeout | undefined
        const limit = new Promise<void>((resolve) => {
            timer = setTimeout(resolve, limitMs)
        })
        const sent = (async () => {
            while (this.inFlight) {
                await this.inFlight
            }
            this.another = false
            await this.send()
        })()
        await Promise.race([sent, limit])
        clearTimeout(timer)
    }

    /** Sends the next event; never rejects (a failure is said once in the log). */
    private async send(): Promise<void> {
        const state = this.state.nextEvent()
        const event = new SvtWpAgentNextKafka.WpMachineStateEvent({ state })
        try {
            await this.producer.send({
                topic: SvtWpAgentNextKafka.TopicName.State,
                messages: [{ key: this.machineName, value: JSON.stringify({ type: event.type, data: event.data }) }],
            })
            if (this.failing) {
                this.failing = false
                this.logger.log(`State events are sent again (seq ${state.seq})`)
            }
        }
        catch (error) {
            if (!this.failing) {
                this.failing = true
                this.logger.warn(`A state event was not sent (${errorText(error)}); events are dropped until the broker takes them`)
            }
        }
    }

    private tick(): void {
        this.publish()
        for (const listener of [...this.tickListeners]) {
            try {
                listener()
            }
            catch (error) {
                this.logger.error('A listener of the state timer failed', error instanceof Error ? error.stack : String(error))
            }
        }
    }

    /** One event for all the changes of this turn of the event loop. */
    private schedule(): void {
        if (this.immediate) {
            return
        }
        this.immediate = setImmediate(() => {
            this.immediate = undefined
            this.publish()
        })
    }

}
