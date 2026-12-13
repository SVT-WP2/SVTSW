import { randomBytes } from 'node:crypto'

import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Consumer, Kafka, KafkaMessage, logLevel } from 'kafkajs'
import { concat, defer, EMPTY, map, Observable, of, ReplaySubject, Subject, switchMap, takeUntil, timer } from 'rxjs'
import { EpicSupervisorState, EpicSupervisorStateReceived } from 'svt-ts-types'
import { SvtSupervisorKafka } from 'svt-ts-types/kafka'

import { EpicSupervisorSettings, EpicSupervisorSvc } from '../models'


/** The subject of the log lines of the consumer. */
const CONSUMER = 'The consumer of the state events of the Supervisor'

/** A text that `Date.parse` reads. */
function isEpicSupervisorTime(value: unknown): value is string {
    return typeof value === 'string' && !Number.isNaN(Date.parse(value))
}

/**
 * A state document of the Supervisor as the BFF takes it: an object with an integer `seq`, a `sentAt` and a
 * `supervisor.startedAt` that are times (what the rule of `isOlderEpicSupervisorState` reads). The rest is the
 * Supervisor's: the BFF passes it on as it came. `null` for anything else.
 */
export function readEpicSupervisorState(value: unknown): EpicSupervisorState | null {
    if (value === null || typeof value !== 'object') {
        return null
    }
    const state = value as Partial<EpicSupervisorState>
    const supervisor = state.supervisor as Partial<EpicSupervisorState['supervisor']> | null | undefined
    if (!Number.isInteger(state.seq) || !isEpicSupervisorTime(state.sentAt)
        || supervisor === null || typeof supervisor !== 'object' || !isEpicSupervisorTime(supervisor.startedAt)) {
        return null
    }
    return state as EpicSupervisorState
}

/**
 * `state` is older than `kept`, by the rule of the contract (`svt.supervisor.kafka.yaml`, "State events": the last event
 * of a stopping Supervisor can come after the first events of the one that took over, with a higher `seq`):
 *
 * - **the same run** (the same `supervisor.startedAt`): a lower `seq`, or the same `seq` with an earlier `sentAt`. An
 *   event has the next `seq`; the reply of `GetState` has the `seq` of the last event and `sentAt` of the moment it was
 *   made, so a reply that an event overtook is older, and so is an event that arrives after the reply made after it (the
 *   rule of the module `test-processing`);
 * - **a later run**: never older;
 * - **an earlier run**: older while the kept run is online (`keptIsOnline`: it sent within the last 15 s); after 15 s
 *   of silence of the kept run, the earlier run is the active one again, and its state is taken.
 *
 * `seq` is never compared across runs.
 */
export function isOlderEpicSupervisorState(state: EpicSupervisorState, kept: EpicSupervisorState, keptIsOnline: boolean): boolean {
    const run = Date.parse(state.supervisor.startedAt)
    const keptRun = Date.parse(kept.supervisor.startedAt)
    if (run === keptRun) {
        return state.seq < kept.seq || (state.seq === kept.seq && Date.parse(state.sentAt) < Date.parse(kept.sentAt))
    }
    return run < keptRun && keptIsOnline
}

/**
 * The state events of the Supervisor (`svt.supervisor.state`), for the module and for the stream of the module
 * `test-processing`:
 *
 * - It reads the topic with kafkajs directly, in a consumer group that is new at every start of the BFF
 *   (`epic-ui.supervisor-state.<random>`), with no stored offsets (`autoCommit: false`) and `fromBeginning: false`:
 *   after a restart of the BFF it replays no old states. The consumer starts in the background, never delays or fails
 *   the start of the app, connects again `consumerRetryMs` after a start that failed or a crash that kafkajs does not
 *   restart itself, and leaves its group in `onModuleDestroy`. The BFF runs with no Supervisor and no events.
 * - It keeps one state, the newest by `isOlderEpicSupervisorState`, with the time it arrived, and gives every state that
 *   it keeps to `received$`. A reply of `GetState` is kept the same way (`store`), so that "online" means the same on
 *   every route: a state of the Supervisor arrived in the last `onlineMs`.
 * - A record that cannot be read is logged and dropped.
 *
 * The module exports it: the stream of `test-processing` takes the states from `stream()` and reads no topic of the
 * Supervisor itself.
 */
@Injectable()
export class EpicSupervisorStateService implements OnModuleInit, OnModuleDestroy {

    /** Every state that the service keeps, as `online: true`, in the order it keeps them. Completes when the module stops. */
    readonly received$: Observable<EpicSupervisorStateReceived>
    /** Emits once, and completes, when the module stops: the streams end then. */
    readonly stopped$: Observable<void>

    private readonly logger = new Logger(EpicSupervisorStateService.name)
    private kept: { state: EpicSupervisorState; receivedAt: string; receivedAtMs: number } | null = null
    private readonly receivedSubject = new Subject<EpicSupervisorStateReceived>()
    private readonly stoppedSubject = new ReplaySubject<void>(1)
    private readonly groupId = `${EpicSupervisorSvc.STATE_GROUP_PREFIX}${randomBytes(4).toString('hex')}`
    private consumer: Consumer | null = null
    private starting: Promise<void> | null = null
    private retryTimer: ReturnType<typeof setTimeout> | null = null
    private stopped = false
    /** The consumer could not start, or crashed, and that was logged: the next failure goes to debug only. */
    private failing = false

    constructor(
        private readonly configService: ConfigService,
        @Inject(EpicSupervisorSvc.SETTINGS) private readonly settings: EpicSupervisorSettings,
    ) {
        this.received$ = this.receivedSubject.asObservable()
        this.stopped$ = this.stoppedSubject.asObservable()
    }

    /** The consumer group of this run of the BFF. */
    get consumerGroupId(): string {
        return this.groupId
    }

    onModuleInit(): void {
        this.start()
    }

    async onModuleDestroy(): Promise<void> {
        this.stopped = true
        if (this.retryTimer) {
            clearTimeout(this.retryTimer)
            this.retryTimer = null
        }
        await this.starting
        const consumer = this.consumer
        this.consumer = null
        await consumer?.disconnect()
            .catch((error: unknown) => this.logger.warn(`${CONSUMER} did not stop cleanly: ${String(error)}`))
        this.stoppedSubject.next()
        this.stoppedSubject.complete()
        this.receivedSubject.complete()
    }

    /** What the BFF knows of the Supervisor now: online or not, and the kept state (or `null`). Asks nobody. */
    stateReceived(): EpicSupervisorStateReceived {
        const kept = this.kept
        if (!kept) {
            return { online: false, receivedAt: null, state: null }
        }
        return { online: this.isFresh(kept.receivedAtMs), receivedAt: kept.receivedAt, state: kept.state }
    }

    /** A state of the Supervisor arrived in the last `onlineMs`. */
    isOnline(): boolean {
        return this.kept !== null && this.isFresh(this.kept.receivedAtMs)
    }

    /**
     * Keeps `state` with the time now, and gives it to `received$`; a state that is older than the kept one
     * (`isOlderEpicSupervisorState`) is not kept, and the result is `null`.
     */
    store(state: EpicSupervisorState): EpicSupervisorStateReceived | null {
        const kept = this.kept
        if (kept && isOlderEpicSupervisorState(state, kept.state, this.isFresh(kept.receivedAtMs))) {
            return null
        }
        const receivedAtMs = Date.now()
        const receivedAt = new Date(receivedAtMs).toISOString()
        this.kept = { state, receivedAt, receivedAtMs }
        const received: EpicSupervisorStateReceived = { online: true, receivedAt, state }
        this.receivedSubject.next(received)
        return received
    }

    /** Reads one record of the state topic and keeps its state (`store`); a record that cannot be read is logged and dropped. */
    receive(message: Pick<KafkaMessage, 'value' | 'key' | 'offset'>): EpicSupervisorStateReceived | null {
        let event: { type?: unknown; data?: { state?: unknown } } | null = null
        try {
            event = JSON.parse(message.value?.toString('utf8') ?? '') as typeof event
        }
        catch {
            event = null
        }
        const state = event?.type === SvtSupervisorKafka.EventType.SupervisorState
            ? readEpicSupervisorState(event.data?.state)
            : null
        if (!state) {
            this.logger.warn(`A record of ${SvtSupervisorKafka.TopicName.State} at offset ${message.offset} `
                + `(key ${message.key?.toString('utf8') ?? 'none'}) is no state event of the contract: dropped`)
            return null
        }
        return this.store(state)
    }

    /**
     * The states of the Supervisor for a stream (the events `supervisor` of `GET /api/test-processing/events`):
     *
     * - first the kept state, when there is one, as `stateReceived()` gives it (`online` of now);
     * - then every state that the service keeps (`received$`), as `{ online: true, receivedAt, state }`;
     * - when `onlineMs` pass without a state after an online one: one `{ online: false, receivedAt, state }` with the last
     *   state. The next state makes it online again.
     *
     * Never errors, ends when the module stops, and a subscription holds nothing once it ends (no timer).
     */
    stream(): Observable<EpicSupervisorStateReceived> {
        return defer(() => {
            const kept = this.stateReceived()
            return concat(kept.state ? of(kept) : EMPTY, this.received$)
        }).pipe(
            switchMap((current) => this.untilQuiet(current)),
            takeUntil(this.stopped$),
        )
    }

    /** The kafkajs client of the consumer; a unit spec gives a fake. */
    protected createKafka(): Kafka {
        const broker = this.configService.get<string>('KAFKA_BROKER') || 'localhost:9092'
        return new Kafka({ clientId: EpicSupervisorSvc.STATE_CLIENT_ID, brokers: [broker], logLevel: logLevel.NOTHING })
    }

    /** `current`, then, when it is online, the same with `online: false` once `onlineMs` passed since it was received. */
    private untilQuiet(current: EpicSupervisorStateReceived): Observable<EpicSupervisorStateReceived> {
        if (!current.online || current.receivedAt === null) {
            return of(current)
        }
        const quietMs = Math.max(0, Date.parse(current.receivedAt) + this.settings.onlineMs - Date.now())
        return concat(of(current), timer(quietMs).pipe(map((): EpicSupervisorStateReceived => ({ ...current, online: false }))))
    }

    private isFresh(receivedAtMs: number): boolean {
        return Date.now() - receivedAtMs < this.settings.onlineMs
    }

    private start(): void {
        if (this.stopped || this.starting !== null || this.consumer !== null) {
            return
        }
        this.starting = this.connect()
            .catch((error: unknown) => this.failed('could not start', error))
            .finally(() => {
                this.starting = null
            })
    }

    private async connect(): Promise<void> {
        const consumer = this.createKafka().consumer({ groupId: this.groupId })
        this.consumer = consumer
        consumer.on(consumer.events.CRASH, ({ payload }) => {
            if (payload.restart) {
                this.logger.warn(`${CONSUMER} crashed (${String(payload.error)}): kafkajs starts it again`)
                return
            }
            void this.replace(consumer, payload.error)
        })
        try {
            await consumer.connect()
            await consumer.subscribe({ topics: [SvtSupervisorKafka.TopicName.State], fromBeginning: false })
            await consumer.run({
                autoCommit: false,
                eachMessage: ({ message }) => {
                    this.receive(message)
                    return Promise.resolve()
                },
            })
        }
        catch (error) {
            this.consumer = null
            await consumer.disconnect().catch(() => undefined)
            throw error
        }
        if (this.failing) {
            this.logger.log(`${CONSUMER} runs again`)
        }
        this.failing = false
    }

    /** A crash that kafkajs does not restart: a new consumer after `consumerRetryMs`. */
    private async replace(consumer: Consumer, error: unknown): Promise<void> {
        if (this.consumer !== consumer) {
            return
        }
        this.consumer = null
        await consumer.disconnect().catch(() => undefined)
        this.failed('crashed', error)
    }

    private failed(what: string, error: unknown): void {
        if (this.stopped) {
            return
        }
        const text = `${CONSUMER} ${what} (${error instanceof Error ? error.message : String(error)}): it tries again every `
            + `${Math.round(this.settings.consumerRetryMs / 1000)} s; meanwhile the BFF gets no state of the Supervisor`
        if (this.failing) {
            this.logger.debug(text)
        }
        else {
            this.logger.warn(text)
        }
        this.failing = true
        this.retryTimer = setTimeout(() => {
            this.retryTimer = null
            this.start()
        }, this.settings.consumerRetryMs)
    }

}
