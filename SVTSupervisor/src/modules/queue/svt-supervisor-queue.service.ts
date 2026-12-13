import { Inject, Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { SvtDbAgentKafkaSvtTests } from 'svt-ts-types/kafka'

import { SvtSupervisorConfig } from '../../config'
import { SVT_SUPERVISOR_AGENTS_SETTINGS, SvtSupervisorAgentsSettings } from '../agents'
import { SvtSupervisorDbClient } from '../db'
import { errorText } from '../kafka'
import { SvtSupervisorStateService } from '../state'

import { readSvtSupervisorQueue, SvtSupervisorQueueRead } from './svt-supervisor-queue.models'


/**
 * The queue of the tests, as the Supervisor reads it from the DB (D2): the Supervisor keeps no queue of its own that it
 * could not read again.
 *
 * - **The read**: `GetSvtTestQueue` with `pager: { limit: queueLimit, offset: 0 }` and no filter. The items come in their
 *   order; they are split by `testSetupId`. `queue.waiting` of the state is `totalCount`, `queue.readAt` the time of the
 *   read (as it began).
 * - **`db` of the state** is written by every read, by the rules of the agent's reader of its setup: `reachable` after a
 *   `Success` with data that the Supervisor can read, else `false` and `lastError` says why; `checkedAt` the time of the
 *   read, answered or not. A read that failed keeps the last queue, and is tried again after `retryMs`.
 * - **When**: {@link request} (the loops of the setups and the handlers ask for a read after what they learn), when the
 *   instance works ({@link start}) and the DB client is ready, when the DB client becomes ready, and every
 *   `SVT_SUPERVISOR_QUEUE_READ_MS`. **One read runs at a time**; a request during a read makes one more read after it.
 * - **The marks** ({@link mark}): one counter for the reads and for what the loops learn of a setup. A read takes its
 *   number as it begins, so a loop knows whether a read began after the last thing it learned (rule 4 of a start: never
 *   start from an old read).
 * - **Only while the instance works** ({@link start} to {@link stop}): a standby instance reads nothing, and a read that
 *   was on its way when the instance stopped working changes nothing.
 * - **A known limit**: with more waiting tests than `queueLimit`, a setup whose tests are all behind the limit waits until
 *   the queue is shorter. One warning in the log says so.
 */
@Injectable()
export class SvtSupervisorQueue {

    private readonly logger = new Logger(SvtSupervisorQueue.name)
    private readonly listeners = new Set<() => void>()
    private readonly readMs: number
    private counter = 0
    private lastRead: SvtSupervisorQueueRead | null = null
    private lastError: string | null = null
    private running = false
    private generation = 0
    private reading = false
    private again = false
    private overLimit = false
    private periodTimer?: NodeJS.Timeout
    private retryTimer?: NodeJS.Timeout

    constructor(
        configService: ConfigService<SvtSupervisorConfig, true>,
        private readonly db: SvtSupervisorDbClient,
        private readonly state: SvtSupervisorStateService,
        @Inject(SVT_SUPERVISOR_AGENTS_SETTINGS) private readonly settings: SvtSupervisorAgentsSettings,
    ) {
        this.readMs = configService.get('queueReadMs', { infer: true })
        this.db.onReady(() => this.request())
    }

    /** The next number of the counter of the reads and the marks of the loops: higher than every number before it. */
    mark(): number {
        this.counter += 1
        return this.counter
    }

    /** The last read that the DB agent answered; `null` before the first one (a standby instance reads nothing). */
    get last(): SvtSupervisorQueueRead | null {
        return this.lastRead
    }

    /** Why the last read failed; `null` when it worked, or before the first read. */
    get failure(): string | null {
        return this.lastError
    }

    /** A read runs now. */
    get busy(): boolean {
        return this.reading
    }

    /** Called after every read of the queue, answered or not. Returns the function that removes the listener. */
    onRead(listener: () => void): () => void {
        this.listeners.add(listener)
        return () => this.listeners.delete(listener)
    }

    /** The instance works: a read now (when the DB client is ready, else when it gets ready), then every period. */
    start(): void {
        if (this.running) {
            return
        }
        this.running = true
        this.generation += 1
        this.periodTimer = setInterval(() => this.request(), this.readMs)
        if (this.db.isReady) {
            this.request()
        }
    }

    /**
     * The instance does not work any more: no read, and a read on its way changes nothing. The last read stays, for the
     * last state event of a stop; it is old for every loop when the instance works again (`SvtSupervisorSetups` marks
     * every setup then).
     */
    stop(): void {
        this.running = false
        this.generation += 1
        this.again = false
        clearInterval(this.periodTimer)
        this.periodTimer = undefined
        clearTimeout(this.retryTimer)
        this.retryTimer = undefined
    }

    /** Asks for a read: now, or after the read that runs. Nothing while the instance does not work. */
    request(): void {
        if (!this.running) {
            return
        }
        if (this.reading) {
            this.again = true
            return
        }
        void this.read()
    }

    private async read(): Promise<void> {
        this.reading = true
        const generation = this.generation
        const began = this.mark()
        const at = new Date().toISOString()
        let outcome: ReturnType<typeof readSvtSupervisorQueue>
        try {
            const data: SvtDbAgentKafkaSvtTests.GetSvtTestQueueData = { pager: { limit: this.settings.queueLimit, offset: 0 } }
            outcome = readSvtSupervisorQueue(await this.db.request(SvtDbAgentKafkaSvtTests.MessageType.GetSvtTestQueue, data))
        }
        catch (error) {
            outcome = { error: errorText(error) }
        }
        this.reading = false
        if (generation === this.generation) {
            this.took(outcome, began, at)
        }
        if (this.again) {
            this.again = false
            this.request()
        }
    }

    private took(outcome: ReturnType<typeof readSvtSupervisorQueue>, began: number, at: string): void {
        if ('error' in outcome) {
            if (this.lastError === null) {
                this.logger.warn(`The queue cannot be read (${outcome.error}): nothing new is started; tried again in `
                    + `${this.settings.retryMs / 1000} s`)
            }
            else {
                this.logger.debug(`The queue cannot be read (${outcome.error})`)
            }
            this.lastError = outcome.error
            this.state.update({ db: { reachable: false, checkedAt: at, lastError: outcome.error } })
            if (!this.retryTimer) {
                this.retryTimer = setTimeout(() => {
                    this.retryTimer = undefined
                    this.request()
                }, this.settings.retryMs)
            }
        }
        else {
            if (this.lastError !== null) {
                this.logger.log('The queue can be read again')
            }
            this.lastError = null
            this.lastRead = { began, at, setups: outcome.setups, total: outcome.total, got: outcome.got }
            this.warnOverLimit(outcome.total, outcome.got)
            this.state.update({
                db: { reachable: true, checkedAt: at, lastError: null },
                queue: { readAt: at, waiting: outcome.total },
            })
        }
        for (const listener of [...this.listeners]) {
            try {
                listener()
            }
            catch (error) {
                this.logger.error('A listener of the queue failed', error instanceof Error ? error.stack : String(error))
            }
        }
    }

    /** Says once that tests wait behind the limit of the read, and again only after the queue was shorter. */
    private warnOverLimit(total: number, got: number): void {
        if (total <= got) {
            this.overLimit = false
            return
        }
        if (!this.overLimit) {
            this.logger.warn(`${total} tests wait, more than the ${this.settings.queueLimit} that one read of the queue takes: a test `
                + 'setup whose waiting tests are all behind them waits until the queue is shorter')
        }
        this.overLimit = true
    }

}
