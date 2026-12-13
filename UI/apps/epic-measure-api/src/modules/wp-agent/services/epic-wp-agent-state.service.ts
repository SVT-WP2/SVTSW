import { randomBytes } from 'node:crypto'

import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Consumer, Kafka, KafkaMessage, logLevel } from 'kafkajs'
import { Observable, ReplaySubject, Subject } from 'rxjs'
import { EpicDateTimeString, EpicWpAgentMachineState, EpicWpAgentState } from 'svt-ts-types'
import { SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import { EpicWpAgentSettings, EpicWpAgentSvc, epicWpAgentMachineKey } from '../models'


/** A state document of a machine, as it reached the BFF: a state event, or the reply of `GetState`. */
export type EpicWpAgentStateReceived = {
    /** `state.wpMachineName`: the name of the agent's configuration. */
    wpMachineName: string
    receivedAt: EpicDateTimeString
    state: EpicWpAgentState
}

/**
 * A state document as the BFF takes it: an object with a machine name that is not empty, a number `seq` and a text
 * `sentAt`. The rest is the agent's: the BFF passes it on as it came. `null` for anything else.
 */
export function readEpicWpAgentState(value: unknown): EpicWpAgentState | null {
    if (value === null || typeof value !== 'object') {
        return null
    }
    const state = value as Partial<EpicWpAgentState>
    if (typeof state.wpMachineName !== 'string' || !state.wpMachineName.trim().length
        || typeof state.seq !== 'number' || typeof state.sentAt !== 'string') {
        return null
    }
    return state as EpicWpAgentState
}

/**
 * `state` is older than `kept`, both of the same run of the agent (`agent.startedAt`): a lower `seq`, or the same `seq`
 * with an earlier `sentAt`. An event has the next `seq`; the reply of `GetState` has the `seq` of the last event and
 * `sentAt` of the moment it was made. So a reply of `GetState` that an event overtook is older, and so is an event that
 * arrives after the reply of `GetState` made after it (the reply topic and the state topic are not read in one order).
 * A state of another run is never older: it is taken as it comes.
 */
export function isOlderEpicWpAgentState(state: EpicWpAgentState, kept: EpicWpAgentState): boolean {
    if (state.agent?.startedAt !== kept.agent?.startedAt) {
        return false
    }
    return state.seq < kept.seq || (state.seq === kept.seq && Date.parse(state.sentAt) < Date.parse(kept.sentAt))
}

/**
 * The state events of the WP agents (`svt.wp-agent-next.state`), for the rest of the module:
 *
 * - It reads the topic with kafkajs directly, in a consumer group that is new at every start of the BFF
 *   (`epic-ui.wp-agent-state.<random>`), with no stored offsets (`autoCommit: false`) and `fromBeginning: false`: after
 *   a restart of the BFF it replays no old states. The consumer starts in the background, never delays or fails the
 *   start of the app, connects again `consumerRetryMs` after a start that failed or a crash that kafkajs does not
 *   restart itself, and leaves its group in `onModuleDestroy`. The BFF runs with no agent and no events.
 * - It keeps the last state of each machine (by the name trimmed and in lower case, as the agent compares it) with the
 *   time it arrived, and gives every state that it keeps to `received$`. A reply of `GetState` is kept the same way
 *   (`store`), so that "online" means the same on every route: a state of the machine arrived in the last `onlineMs`.
 * - A record that cannot be read is logged and dropped.
 */
@Injectable()
export class EpicWpAgentStateService implements OnModuleInit, OnModuleDestroy {

    /** Every state that the service keeps, in the order it keeps them. Completes when the module stops. */
    readonly received$: Observable<EpicWpAgentStateReceived>
    /** Emits once, and completes, when the module stops: the streams end then. */
    readonly stopped$: Observable<void>

    private readonly logger = new Logger(EpicWpAgentStateService.name)
    private readonly states = new Map<string, EpicWpAgentStateReceived & { receivedAtMs: number }>()
    private readonly receivedSubject = new Subject<EpicWpAgentStateReceived>()
    private readonly stoppedSubject = new ReplaySubject<void>(1)
    private readonly groupId = `${EpicWpAgentSvc.STATE_GROUP_PREFIX}${randomBytes(4).toString('hex')}`
    private consumer: Consumer | null = null
    private starting: Promise<void> | null = null
    private retryTimer: ReturnType<typeof setTimeout> | null = null
    private stopped = false
    /** The consumer could not start, or crashed, and that was logged: the next failure goes to debug only. */
    private failing = false

    constructor(
        private readonly configService: ConfigService,
        @Inject(EpicWpAgentSvc.SETTINGS) private readonly settings: EpicWpAgentSettings,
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
            .catch((error: unknown) => this.logger.warn(`The consumer of the state events did not stop cleanly: ${String(error)}`))
        this.stoppedSubject.next()
        this.stoppedSubject.complete()
        this.receivedSubject.complete()
    }

    /** What the BFF knows of the machine now: online or not, and its last state (or `null`). Asks nobody. */
    machineState(wpMachineName: string): EpicWpAgentMachineState {
        const last = this.states.get(epicWpAgentMachineKey(wpMachineName))
        if (!last) {
            return { online: false, receivedAt: null, state: null }
        }
        return { online: this.isFresh(last.receivedAtMs), receivedAt: last.receivedAt, state: last.state }
    }

    /** A state of the machine arrived in the last `onlineMs`. */
    isOnline(wpMachineName: string): boolean {
        const last = this.states.get(epicWpAgentMachineKey(wpMachineName))
        return last !== undefined && this.isFresh(last.receivedAtMs)
    }

    /**
     * Keeps `state` as the last state of its machine, with the time now, and gives it to `received$`. A state of the
     * same run of the agent (`agent.startedAt`) that is older than the one kept is not kept, and the result is `null`:
     * see `isOlderEpicWpAgentState`.
     */
    store(state: EpicWpAgentState): EpicWpAgentStateReceived | null {
        const key = epicWpAgentMachineKey(state.wpMachineName)
        const last = this.states.get(key)
        if (last && isOlderEpicWpAgentState(state, last.state)) {
            return null
        }
        const receivedAtMs = Date.now()
        const received: EpicWpAgentStateReceived = {
            wpMachineName: state.wpMachineName,
            receivedAt: new Date(receivedAtMs).toISOString(),
            state,
        }
        this.states.set(key, { ...received, receivedAtMs })
        this.receivedSubject.next(received)
        return received
    }

    /** Reads one record of the state topic and keeps its state (`store`); a record that cannot be read is logged and dropped. */
    receive(message: Pick<KafkaMessage, 'value' | 'key' | 'offset'>): EpicWpAgentStateReceived | null {
        let event: { type?: unknown; data?: { state?: unknown } } | null = null
        try {
            event = JSON.parse(message.value?.toString('utf8') ?? '') as typeof event
        }
        catch {
            event = null
        }
        const state = event?.type === SvtWpAgentNextKafka.EventType.WpMachineState ? readEpicWpAgentState(event.data?.state) : null
        if (!state) {
            this.logger.warn(`A record of ${SvtWpAgentNextKafka.TopicName.State} at offset ${message.offset} `
                + `(key ${message.key?.toString('utf8') ?? 'none'}) is no state event of the contract: dropped`)
            return null
        }
        return this.store(state)
    }

    /** The kafkajs client of the consumer; a unit spec gives a fake. */
    protected createKafka(): Kafka {
        const broker = this.configService.get<string>('KAFKA_BROKER') || 'localhost:9092'
        return new Kafka({ clientId: EpicWpAgentSvc.STATE_CLIENT_ID, brokers: [broker], logLevel: logLevel.NOTHING })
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
                this.logger.warn(`The consumer of the state events crashed (${String(payload.error)}): kafkajs starts it again`)
                return
            }
            void this.replace(consumer, payload.error)
        })
        try {
            await consumer.connect()
            await consumer.subscribe({ topics: [SvtWpAgentNextKafka.TopicName.State], fromBeginning: false })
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
            this.logger.log('The consumer of the state events runs again')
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
        const text = `The consumer of the state events ${what} (${error instanceof Error ? error.message : String(error)}): `
            + `it tries again every ${Math.round(this.settings.consumerRetryMs / 1000)} s; meanwhile the BFF gets no state events`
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
