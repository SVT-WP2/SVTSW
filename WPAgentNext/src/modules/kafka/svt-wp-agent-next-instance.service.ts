import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'

import { SvtWpAgentNextConfig } from '../../config'

import { SVT_WP_AGENT_NEXT_STANDBY_LOG_MS } from './svt-wp-agent-next-kafka.models'


/**
 * The part this instance plays for its machine:
 *
 * - `joining`: the consumer of requests is not a member of its group (the start, a crash, the stop);
 * - `active`: its consumer holds the partition of the request topic, so it gets the requests of the machine;
 * - `standby`: its consumer is a member without the partition: another instance with the same machine name serves it.
 *
 * Only an active instance acts: it sends state events and reads the DB. Later tickets add what an instance does when it
 * becomes active (#432 closes the session of the last run) and what it gives up when it stops being active (#430 lets
 * the tool give the machine back).
 */
export type SvtWpAgentNextInstanceRole = 'joining' | 'active' | 'standby'

/** What a listener of {@link SvtWpAgentNextInstanceService.onActive} learns. */
export type SvtWpAgentNextActivation = {
    /** The first time in this run of the process that this instance is active. */
    first: boolean
}

@Injectable()
export class SvtWpAgentNextInstanceService implements OnApplicationShutdown {

    private readonly logger = new Logger(SvtWpAgentNextInstanceService.name)
    private readonly machineName: string
    private readonly activeListeners = new Set<(activation: SvtWpAgentNextActivation) => void>()
    private readonly inactiveListeners = new Set<() => void>()
    private currentRole: SvtWpAgentNextInstanceRole = 'joining'
    private activations = 0
    private standbyTimer?: NodeJS.Timeout

    constructor(configService: ConfigService<SvtWpAgentNextConfig, true>) {
        this.machineName = configService.get('machineName', { infer: true })
    }

    get role(): SvtWpAgentNextInstanceRole {
        return this.currentRole
    }

    get isActive(): boolean {
        return this.currentRole === 'active'
    }

    /** Called with every assignment of the group (`GROUP_JOIN`): the partitions of the request topic that it holds. */
    assigned(partitions: number[]): void {
        this.become(partitions.length > 0 ? 'active' : 'standby')
    }

    /** Called when the consumer is no member of its group any more: a crash, a stop. */
    left(): void {
        this.become('joining')
    }

    /** Called each time the instance becomes active. Returns the function that removes the listener. */
    onActive(listener: (activation: SvtWpAgentNextActivation) => void): () => void {
        this.activeListeners.add(listener)
        return () => this.activeListeners.delete(listener)
    }

    /** Called each time an active instance stops being active. Returns the function that removes the listener. */
    onInactive(listener: () => void): () => void {
        this.inactiveListeners.add(listener)
        return () => this.inactiveListeners.delete(listener)
    }

    onApplicationShutdown(): void {
        this.stopStandbyLog()
    }

    private become(role: SvtWpAgentNextInstanceRole): void {
        const previous = this.currentRole
        if (role === previous) {
            return
        }
        this.currentRole = role
        this.stopStandbyLog()
        if (role === 'standby') {
            this.startStandbyLog()
        }
        if (role === 'active') {
            this.activations += 1
            this.logger.log(`This instance serves ${this.machineName} now`)
            this.notify(this.activeListeners, { first: this.activations === 1 })
        }
        else if (previous === 'active') {
            this.logger.warn(`This instance does not serve ${this.machineName} any more (${role})`)
            this.notify(this.inactiveListeners, undefined)
        }
    }

    private startStandbyLog(): void {
        const say = () => this.logger.warn(
            `Another agent instance serves ${this.machineName}: this one waits. Two instances with one machine name are a `
            + 'mistake of configuration: stop one of them.',
        )
        say()
        this.standbyTimer = setInterval(say, SVT_WP_AGENT_NEXT_STANDBY_LOG_MS)
        this.standbyTimer.unref()
    }

    private stopStandbyLog(): void {
        if (this.standbyTimer) {
            clearInterval(this.standbyTimer)
            this.standbyTimer = undefined
        }
    }

    private notify<T>(listeners: Set<(value: T) => void>, value: T): void {
        for (const listener of [...listeners]) {
            try {
                listener(value)
            }
            catch (error) {
                this.logger.error('A listener of the instance failed', error instanceof Error ? error.stack : String(error))
            }
        }
    }

}
