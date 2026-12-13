import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'

import { SvtTestProcessingAgentConfig } from '../../config'

import { SVT_TEST_PROCESSING_AGENT_KEEP_SETUP_MS, SVT_TEST_PROCESSING_AGENT_STANDBY_LOG_MS } from './svt-test-processing-agent-kafka.models'


/**
 * The part this instance plays for its test setup:
 *
 * - `joining`: the consumer of requests is not a member of its group (the start, a crash, the stop);
 * - `active`: its consumer holds the partition of the request topic, so it gets the requests of the setup;
 * - `standby`: its consumer is a member without the partition: another instance with the same setup id serves it.
 *
 * Only an active instance acts: it sends state events and reads the DB. Later tickets add what an instance does when it
 * becomes active and when it gives the setup up (#475: the tests).
 */
export type SvtTestProcessingAgentInstanceRole = 'joining' | 'active' | 'standby'

/** What a listener of {@link SvtTestProcessingAgentInstanceService.onActive} learns. */
export type SvtTestProcessingAgentActivation = {
    /** The first time in this run of the process that this instance is active. */
    first: boolean
}

/**
 * Why an instance gives its setup up ({@link SvtTestProcessingAgentInstanceService.onRelease}): it became standby (another
 * instance holds the partition), the agent stops, or it was not active again within 30 s of losing the partition.
 */
export type SvtTestProcessingAgentRelease = 'standby' | 'stop' | 'not active again'

@Injectable()
export class SvtTestProcessingAgentInstanceService implements OnApplicationShutdown {

    private readonly logger = new Logger(SvtTestProcessingAgentInstanceService.name)
    private readonly testSetupId: number
    private readonly keepMs = SVT_TEST_PROCESSING_AGENT_KEEP_SETUP_MS
    private readonly activeListeners = new Set<(activation: SvtTestProcessingAgentActivation) => void>()
    private readonly releaseListeners = new Set<(why: SvtTestProcessingAgentRelease) => void>()
    private currentRole: SvtTestProcessingAgentInstanceRole = 'joining'
    private activations = 0
    private keeping = false
    private stopped = false
    private standbyTimer?: NodeJS.Timeout
    private keepTimer?: NodeJS.Timeout

    constructor(configService: ConfigService<SvtTestProcessingAgentConfig, true>) {
        this.testSetupId = configService.get('testSetupId', { infer: true })
    }

    get role(): SvtTestProcessingAgentInstanceRole {
        return this.currentRole
    }

    get isActive(): boolean {
        return this.currentRole === 'active'
    }

    /**
     * The instance keeps its setup: it is active, or it lost the partition less than 30 s ago without becoming standby
     * (a crash of its consumer of requests, which kafkajs starts again). It runs nothing new while it is not active (the
     * rule of WPAgentNext, the owner's decision of 2026-12-01).
     */
    get keepsSetup(): boolean {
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

    /** Called at the stop of the agent, when its consumer of requests leaves: it gives the setup up at once. */
    stop(): void {
        this.stopped = true
        this.become('joining')
        this.release('stop')
    }

    /** Called each time the instance becomes active. Returns the function that removes the listener. */
    onActive(listener: (activation: SvtTestProcessingAgentActivation) => void): () => void {
        this.activeListeners.add(listener)
        return () => this.activeListeners.delete(listener)
    }

    /**
     * Called each time the instance gives its setup up: when it becomes standby, when the agent stops, and when it was
     * not active again within 30 s of losing the partition. Not when it loses the partition for a moment and has it
     * again within that time. Returns the function that removes the listener.
     */
    onRelease(listener: (why: SvtTestProcessingAgentRelease) => void): () => void {
        this.releaseListeners.add(listener)
        return () => this.releaseListeners.delete(listener)
    }

    onApplicationShutdown(): void {
        this.stopStandbyLog()
        this.stopKeepTimer()
    }

    private become(role: SvtTestProcessingAgentInstanceRole): void {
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
            this.logger.log(`This instance serves test setup ${this.testSetupId} now`)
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
                `This instance does not serve test setup ${this.testSetupId} for now (its consumer of requests is no member of `
                + `its group): it keeps the setup for ${this.keepMs / 1000} s and runs nothing meanwhile`,
            )
            this.keepTimer = setTimeout(() => {
                this.keepTimer = undefined
                this.release('not active again')
            }, this.keepMs)
            this.keepTimer.unref()
        }
    }

    private release(why: SvtTestProcessingAgentRelease): void {
        this.stopKeepTimer()
        if (!this.keeping) {
            return
        }
        this.keeping = false
        this.logger.warn(`This instance gives test setup ${this.testSetupId} up (${why === 'not active again'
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
            `Another agent instance serves test setup ${this.testSetupId}: this one waits. Two instances with one setup id `
            + 'are a mistake of configuration: stop one of them.',
        )
        say()
        this.standbyTimer = setInterval(say, SVT_TEST_PROCESSING_AGENT_STANDBY_LOG_MS)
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
