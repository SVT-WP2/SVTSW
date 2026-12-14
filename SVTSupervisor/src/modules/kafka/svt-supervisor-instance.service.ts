import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common'

import { SVT_SUPERVISOR_KEEP_WORK_MS, SVT_SUPERVISOR_STANDBY_LOG_MS } from './svt-supervisor-kafka.models'


/**
 * The part this instance plays:
 *
 * - `joining`: the consumer of requests is not a member of its group (the start, a crash, the stop);
 * - `active`: its consumer holds the partition of the request topic, so it gets the requests: it is the Supervisor;
 * - `standby`: its consumer is a member without the partition: another instance is the Supervisor.
 *
 * Only an active instance acts: it sends state events, reads the queue and starts tests. Every instance watches the
 * agents of the test setups. What an instance does when it becomes active and when it gives its work up are the listeners
 * of {@link SvtSupervisorInstanceService.onActive} and `onRelease` (the publisher of the state, the loops of the setups).
 */
export type SvtSupervisorInstanceRole = 'joining' | 'active' | 'standby'

/** What a listener of {@link SvtSupervisorInstanceService.onActive} learns. */
export type SvtSupervisorActivation = {
    /** The first time in this run of the process that this instance is active. */
    first: boolean
}

/**
 * Why an instance gives its work up ({@link SvtSupervisorInstanceService.onRelease}): it became standby (another instance
 * holds the partition), the Supervisor stops, or it was not active again within 30 s of losing the partition.
 */
export type SvtSupervisorRelease = 'standby' | 'stop' | 'not active again'

/**
 * Active and standby, as in the agent of a test setup: the mechanism does not use a setup id. One instance of the
 * Supervisor serves an installation (D1 of #471); a second one on the same broker is standby until the first stops.
 */
@Injectable()
export class SvtSupervisorInstanceService implements OnApplicationShutdown {

    private readonly logger = new Logger(SvtSupervisorInstanceService.name)
    private readonly keepMs = SVT_SUPERVISOR_KEEP_WORK_MS
    private readonly activeListeners = new Set<(activation: SvtSupervisorActivation) => void>()
    private readonly releaseListeners = new Set<(why: SvtSupervisorRelease) => void>()
    private currentRole: SvtSupervisorInstanceRole = 'joining'
    private activations = 0
    private keeping = false
    private stopped = false
    private standbyTimer?: NodeJS.Timeout
    private keepTimer?: NodeJS.Timeout

    get role(): SvtSupervisorInstanceRole {
        return this.currentRole
    }

    get isActive(): boolean {
        return this.currentRole === 'active'
    }

    /**
     * The instance keeps its work: it is active, or it lost the partition less than 30 s ago without becoming standby (a
     * crash of its consumer of requests, which kafkajs starts again). It starts nothing new while it is not active (the
     * rule of WPAgentNext, the owner's decision of 2026-12-01).
     */
    get keepsWork(): boolean {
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

    /** Called at the stop of the Supervisor, when its consumer of requests leaves: it gives its work up at once. */
    stop(): void {
        this.stopped = true
        this.become('joining')
        this.release('stop')
    }

    /** Called each time the instance becomes active. Returns the function that removes the listener. */
    onActive(listener: (activation: SvtSupervisorActivation) => void): () => void {
        this.activeListeners.add(listener)
        return () => this.activeListeners.delete(listener)
    }

    /**
     * Called each time the instance gives its work up: when it becomes standby, when the Supervisor stops, and when it
     * was not active again within 30 s of losing the partition. Not when it loses the partition for a moment and has it
     * again within that time. Returns the function that removes the listener.
     */
    onRelease(listener: (why: SvtSupervisorRelease) => void): () => void {
        this.releaseListeners.add(listener)
        return () => this.releaseListeners.delete(listener)
    }

    onApplicationShutdown(): void {
        this.stopStandbyLog()
        this.stopKeepTimer()
    }

    private become(role: SvtSupervisorInstanceRole): void {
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
            this.logger.log('This instance is the Supervisor now')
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
                'This instance is not the Supervisor for now (its consumer of requests is no member of its group): it keeps '
                + `its work for ${this.keepMs / 1000} s and starts nothing meanwhile`,
            )
            this.keepTimer = setTimeout(() => {
                this.keepTimer = undefined
                this.release('not active again')
            }, this.keepMs)
            this.keepTimer.unref()
        }
    }

    private release(why: SvtSupervisorRelease): void {
        this.stopKeepTimer()
        if (!this.keeping) {
            return
        }
        this.keeping = false
        this.logger.warn(`This instance gives its work as the Supervisor up (${why === 'not active again'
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

    /**
     * A standby instance says so once a minute. Unlike two agents of one test setup, a second Supervisor is no mistake
     * (D1 of #471: it takes over when the first stops), so the line is no warning.
     */
    private startStandbyLog(): void {
        const say = () => this.logger.log('Another Supervisor instance is active: this one waits')
        say()
        this.standbyTimer = setInterval(say, SVT_SUPERVISOR_STANDBY_LOG_MS)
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
