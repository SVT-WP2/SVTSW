import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'

import { SvtWpAgentNextConfig } from '../../config'

import { SVT_WP_AGENT_NEXT_KEEP_MACHINE_MS, SVT_WP_AGENT_NEXT_STANDBY_LOG_MS } from './svt-wp-agent-next-kafka.models'


/**
 * The part this instance plays for its machine:
 *
 * - `joining`: the consumer of requests is not a member of its group (the start, a crash, the stop);
 * - `active`: its consumer holds the partition of the request topic, so it gets the requests of the machine;
 * - `standby`: its consumer is a member without the partition: another instance with the same machine name serves it.
 *
 * Only an active instance acts: it sends state events, reads the DB, runs commands and reads of its own. Later tickets
 * add what an instance does when it becomes active (#432 closes the session of the last run).
 */
export type SvtWpAgentNextInstanceRole = 'joining' | 'active' | 'standby'

/** What a listener of {@link SvtWpAgentNextInstanceService.onActive} learns. */
export type SvtWpAgentNextActivation = {
    /** The first time in this run of the process that this instance is active. */
    first: boolean
}

/**
 * Why an instance gives its machine up ({@link SvtWpAgentNextInstanceService.onRelease}): it became standby (another
 * instance holds the partition), the agent stops, or it was not active again within 30 s of losing the partition.
 */
export type SvtWpAgentNextRelease = 'standby' | 'stop' | 'not active again'

@Injectable()
export class SvtWpAgentNextInstanceService implements OnApplicationShutdown {

    private readonly logger = new Logger(SvtWpAgentNextInstanceService.name)
    private readonly machineName: string
    private readonly keepMs = SVT_WP_AGENT_NEXT_KEEP_MACHINE_MS
    private readonly activeListeners = new Set<(activation: SvtWpAgentNextActivation) => void>()
    private readonly releaseListeners = new Set<(why: SvtWpAgentNextRelease) => void>()
    private currentRole: SvtWpAgentNextInstanceRole = 'joining'
    private activations = 0
    private keeping = false
    private stopped = false
    private standbyTimer?: NodeJS.Timeout
    private keepTimer?: NodeJS.Timeout

    constructor(configService: ConfigService<SvtWpAgentNextConfig, true>) {
        this.machineName = configService.get('machineName', { infer: true })
    }

    get role(): SvtWpAgentNextInstanceRole {
        return this.currentRole
    }

    get isActive(): boolean {
        return this.currentRole === 'active'
    }

    /**
     * The instance keeps the machine: it is active, or it lost the partition less than 30 s ago without becoming standby
     * (a crash of its consumer of requests, which kafkajs starts again). The connection to the machine stays while it
     * keeps it (the owner's decision of 2026-12-01); it runs nothing while it is not active.
     */
    get keepsMachine(): boolean {
        return this.keeping
    }

    /** Called with every assignment of the group (`GROUP_JOIN`): the partitions of the request topic that it holds. */
    assigned(partitions: number[]): void {
        this.become(partitions.length > 0 ? 'active' : 'standby')
    }

    /** Called when the consumer is no member of its group any more: a crash (kafkajs may start it again). */
    left(): void {
        this.become('joining')
    }

    /** Called at the stop of the agent, when its consumer of requests leaves: it gives the machine up at once. */
    stop(): void {
        this.stopped = true
        this.become('joining')
        this.release('stop')
    }

    /** Called each time the instance becomes active. Returns the function that removes the listener. */
    onActive(listener: (activation: SvtWpAgentNextActivation) => void): () => void {
        this.activeListeners.add(listener)
        return () => this.activeListeners.delete(listener)
    }

    /**
     * Called each time the instance gives its machine up: when it becomes standby, when the agent stops, and when it was
     * not active again within 30 s of losing the partition. Not when it loses the partition for a moment and has it
     * again within that time. Returns the function that removes the listener.
     */
    onRelease(listener: (why: SvtWpAgentNextRelease) => void): () => void {
        this.releaseListeners.add(listener)
        return () => this.releaseListeners.delete(listener)
    }

    onApplicationShutdown(): void {
        this.stopStandbyLog()
        this.stopKeepTimer()
    }

    private become(role: SvtWpAgentNextInstanceRole): void {
        const previous = this.currentRole
        if (role === previous) {
            return
        }
        this.currentRole = role
        this.stopStandbyLog()
        if (role === 'active') {
            this.stopKeepTimer()
            this.stopped = false
            this.activations += 1
            this.keeping = true
            this.logger.log(`This instance serves ${this.machineName} now`)
            this.notify(this.activeListeners, { first: this.activations === 1 })
            return
        }
        if (role === 'standby') {
            this.startStandbyLog()
            this.release('standby')
            return
        }
        if (previous === 'active' && !this.stopped) {
            this.logger.warn(
                `This instance does not serve ${this.machineName} for now (its consumer of requests is no member of its group): `
                + `it keeps the machine for ${this.keepMs / 1000} s and runs nothing meanwhile`,
            )
            this.keepTimer = setTimeout(() => {
                this.keepTimer = undefined
                this.release('not active again')
            }, this.keepMs)
            this.keepTimer.unref()
        }
    }

    private release(why: SvtWpAgentNextRelease): void {
        this.stopKeepTimer()
        if (!this.keeping) {
            return
        }
        this.keeping = false
        this.logger.warn(`This instance gives ${this.machineName} up (${why === 'not active again'
            ? `not active again within ${this.keepMs / 1000} s`
            : why})`)
        this.notify(this.releaseListeners, why)
    }

    private stopKeepTimer(): void {
        if (this.keepTimer) {
            clearTimeout(this.keepTimer)
            this.keepTimer = undefined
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
