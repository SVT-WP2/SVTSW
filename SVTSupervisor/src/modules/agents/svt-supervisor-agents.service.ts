import { Inject, Injectable, Logger } from '@nestjs/common'
import { Consumer, KafkaMessage } from 'kafkajs'
import { EpicTestProcessingState } from 'svt-ts-types'
import { SvtTestProcessingAgentKafka } from 'svt-ts-types/kafka'

import { errorText, SVT_SUPERVISOR_INSTANCE_ID, SvtSupervisorKafkaFactory } from '../kafka'

import {
    isOlderSvtSupervisorAgentState,
    readSvtSupervisorAgentState,
    SVT_SUPERVISOR_AGENTS_GROUP_PREFIX,
    SVT_SUPERVISOR_AGENTS_MAX_WAIT_MS,
    SVT_SUPERVISOR_AGENTS_SETTINGS,
    SvtSupervisorAgent,
    SvtSupervisorAgentStateListener,
    SvtSupervisorAgentsSettings,
} from './svt-supervisor-agents.models'


/** One setup in the store: what the Supervisor knows of its agent, and the timer that marks it offline. */
type SvtSupervisorAgentEntry = SvtSupervisorAgent & { timer?: NodeJS.Timeout }

/** A key of a state record that the log prints as it is: the setup id as a text. */
const SAFE_KEY = /^[0-9]{1,10}$/

/**
 * The agents of the test setups, as their state events show them (`svt.test-processing-agent.state`), modelled on the
 * state service of the BFF (`epic-test-processing-state.service.ts`):
 *
 * - **The consumer** reads the topic with kafkajs directly, in a consumer group that is new at every start
 *   (`svt-supervisor.agents-state.<instance id>`, the id of this run of the instance), with no stored offsets
 *   (`autoCommit: false`) and `fromBeginning: false`: after a start the Supervisor replays no old states. It starts in
 *   the background, never delays or fails the start, and connects again `consumerRetryMs` after a start that failed or a
 *   crash that kafkajs does not restart itself. A fetch waits at most 1 s (`SVT_SUPERVISOR_AGENTS_MAX_WAIT_MS`), so that
 *   the stop does not wait long for it. **It runs in every instance, active or standby**, so that an instance that
 *   becomes active knows the agents at once.
 * - **The store** keeps the last state of each setup (by `testSetupId`) with the time it came. A state of the same run
 *   of the agent (`agent.startedAt`) with a lower `seq` than the kept one is dropped; a state of a new run is taken as it
 *   comes. A record that is no `TestSetupState` event of the contract is logged and dropped.
 * - **Online**: a state of the setup came within `agentOnlineMs` (15 s). Each setup has its own timer, which a state of
 *   that setup starts again and which marks the setup offline when it runs out: a state of setup B never touches the
 *   timer of setup A.
 * - **Listeners**: `onState` hears every state that the store keeps, `onOffline` every setup that goes offline. #486
 *   hangs the loop of a setup on them.
 */
@Injectable()
export class SvtSupervisorAgents {

    private readonly logger = new Logger(SvtSupervisorAgents.name)
    private readonly agents = new Map<number, SvtSupervisorAgentEntry>()
    private readonly stateListeners = new Set<SvtSupervisorAgentStateListener>()
    private readonly offlineListeners = new Set<(agent: SvtSupervisorAgent) => void>()
    private readonly groupId: string
    private consumer: Consumer | null = null
    private starting: Promise<void> | null = null
    private retryTimer: NodeJS.Timeout | null = null
    /** Not started yet, or stopped: the consumer does not run. */
    private stopped = true
    /** Stopped: no timer of a setup runs any more (a store before the start, in a spec, starts its timer). */
    private ended = false
    /** The consumer could not start, or crashed, and that was logged: the next failure goes to debug only. */
    private failing = false

    constructor(
        private readonly kafkaFactory: SvtSupervisorKafkaFactory,
        @Inject(SVT_SUPERVISOR_AGENTS_SETTINGS) private readonly settings: SvtSupervisorAgentsSettings,
        @Inject(SVT_SUPERVISOR_INSTANCE_ID) instanceId: string,
    ) {
        this.groupId = `${SVT_SUPERVISOR_AGENTS_GROUP_PREFIX}${instanceId}`
    }

    /** The consumer group of this run. */
    get consumerGroupId(): string {
        return this.groupId
    }

    /** Starts the consumer in the background: the start of the Supervisor does not wait for it. */
    start(): void {
        this.stopped = false
        this.ended = false
        this.connectInBackground()
    }

    /** Stops the consumer (it leaves its group) and every timer of the setups. The store stays as it was. */
    async stop(): Promise<void> {
        this.stopped = true
        this.ended = true
        if (this.retryTimer) {
            clearTimeout(this.retryTimer)
            this.retryTimer = null
        }
        for (const entry of this.agents.values()) {
            clearTimeout(entry.timer)
            entry.timer = undefined
        }
        await this.starting
        const consumer = this.consumer
        this.consumer = null
        await consumer?.disconnect()
            .catch((error: unknown) => this.logger.debug(`The consumer of the agents' states did not stop cleanly: ${errorText(error)}`))
    }

    /** Every setup whose agent was seen since the start, sorted by the setup id, as copies. */
    list(): SvtSupervisorAgent[] {
        return [...this.agents.keys()].sort((a, b) => a - b).map((testSetupId) => this.copy(this.agents.get(testSetupId)!))
    }

    /** What the Supervisor knows of the agent of the setup, as a copy; `undefined` when it never saw it. */
    agent(testSetupId: number): SvtSupervisorAgent | undefined {
        const entry = this.agents.get(testSetupId)
        return entry && this.copy(entry)
    }

    /**
     * Called with every state that the store keeps, and what the Supervisor knew of the agent before it (`undefined` for
     * the first state of a setup): a listener sees a setup come online, or a test leave `current`. Returns the function
     * that removes the listener.
     */
    onState(listener: SvtSupervisorAgentStateListener): () => void {
        this.stateListeners.add(listener)
        return () => this.stateListeners.delete(listener)
    }

    /** Called when a setup goes offline: no state of its agent within `agentOnlineMs`. Returns the function that removes it. */
    onOffline(listener: (agent: SvtSupervisorAgent) => void): () => void {
        this.offlineListeners.add(listener)
        return () => this.offlineListeners.delete(listener)
    }

    /** Reads one record of the state topic and keeps its state (`store`); a record that cannot be read is logged and dropped. */
    receive(message: Pick<KafkaMessage, 'value' | 'key' | 'offset'>): SvtSupervisorAgent | null {
        let event: unknown = null
        try {
            event = JSON.parse(message.value?.toString('utf8') ?? '')
        }
        catch {
            event = null
        }
        const value = typeof event === 'object' && event !== null ? event as { type?: unknown; data?: { state?: unknown } } : null
        const state = value?.type === SvtTestProcessingAgentKafka.EventType.TestSetupState
            ? readSvtSupervisorAgentState(value.data?.state)
            : null
        if (!state) {
            const key = message.key?.toString('utf8')
            const keyText = key === undefined ? 'none' : SAFE_KEY.test(key) ? key : '<invalid key>'
            this.logger.warn(`A record of ${SvtTestProcessingAgentKafka.TopicName.State} at offset ${message.offset} `
                + `(key ${keyText}) is no state event of the contract: dropped`)
            return null
        }
        return this.store(state)
    }

    /**
     * Keeps `state` as the last state of its setup, with the time now, starts the timer of the setup again, and tells the
     * listeners of `onState`. A state of the same run of the agent with a lower `seq` than the kept one is not kept, and
     * the result is `null`.
     */
    store(state: EpicTestProcessingState): SvtSupervisorAgent | null {
        const testSetupId = state.testSetupId
        const kept = this.agents.get(testSetupId)
        if (kept && isOlderSvtSupervisorAgentState(state, kept.state)) {
            this.logger.debug(`An older state of the agent of test setup ${testSetupId} (seq ${state.seq} < ${kept.state.seq}): dropped`)
            return null
        }
        if (!kept) {
            this.logger.log(`The agent of test setup ${testSetupId} is seen`)
        }
        else if (!kept.online) {
            this.logger.log(`The agent of test setup ${testSetupId} is online again`)
        }
        const previous = kept && this.copy(kept)
        clearTimeout(kept?.timer)
        const entry: SvtSupervisorAgentEntry = {
            testSetupId,
            state: structuredClone(state),
            receivedAt: new Date().toISOString(),
            online: true,
        }
        if (!this.ended) {
            entry.timer = setTimeout(() => this.wentOffline(entry), this.settings.agentOnlineMs)
        }
        this.agents.set(testSetupId, entry)
        for (const listener of [...this.stateListeners]) {
            this.tell(() => listener(this.copy(entry), previous && structuredClone(previous)))
        }
        return this.copy(entry)
    }

    private wentOffline(entry: SvtSupervisorAgentEntry): void {
        entry.timer = undefined
        if (this.agents.get(entry.testSetupId) !== entry || !entry.online) {
            return
        }
        entry.online = false
        this.logger.warn(`The agent of test setup ${entry.testSetupId} sent no state for ${this.settings.agentOnlineMs / 1000} s: `
            + 'it is offline')
        for (const listener of [...this.offlineListeners]) {
            this.tell(() => listener(this.copy(entry)))
        }
    }

    /** Calls one listener; one that throws is logged and does not stop the others. */
    private tell(call: () => void): void {
        try {
            call()
        }
        catch (error) {
            this.logger.error('A listener of the agents failed', error instanceof Error ? error.stack : String(error))
        }
    }

    private copy(entry: SvtSupervisorAgentEntry): SvtSupervisorAgent {
        return {
            testSetupId: entry.testSetupId,
            state: structuredClone(entry.state),
            receivedAt: entry.receivedAt,
            online: entry.online,
        }
    }

    private connectInBackground(): void {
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
        const consumer = this.kafkaFactory.create('-agents')
            .consumer({ groupId: this.groupId, maxWaitTimeInMs: SVT_SUPERVISOR_AGENTS_MAX_WAIT_MS })
        this.consumer = consumer
        consumer.on(consumer.events.CRASH, ({ payload }) => {
            if (payload.restart) {
                this.logger.warn(`The consumer of the states of the agents crashed (${errorText(payload.error)}): kafkajs starts it again`)
                return
            }
            void this.replace(consumer, payload.error)
        })
        try {
            await consumer.connect()
            await consumer.subscribe({ topics: [SvtTestProcessingAgentKafka.TopicName.State], fromBeginning: false })
            await consumer.run({
                autoCommit: false,
                eachMessage: ({ message }) => {
                    try {
                        this.receive(message)
                    }
                    catch (error) {
                        this.logger.error('A state of an agent could not be handled', error instanceof Error ? error.stack : String(error))
                    }
                    return Promise.resolve()
                },
            })
        }
        catch (error) {
            if (this.consumer === consumer) {
                this.consumer = null
            }
            await consumer.disconnect().catch(() => undefined)
            throw error
        }
        if (this.stopped || this.consumer !== consumer) {
            // The Supervisor stopped while the consumer joined: it must not run on.
            await consumer.disconnect().catch(() => undefined)
            return
        }
        this.logger.log(`Consuming ${SvtTestProcessingAgentKafka.TopicName.State} as group ${this.groupId}`)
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
        const text = `The consumer of the states of the agents ${what} (${errorText(error)}): it tries again every `
            + `${Math.round(this.settings.consumerRetryMs / 1000)} s; meanwhile the Supervisor learns nothing new of the agents`
        if (this.failing) {
            this.logger.debug(text)
        }
        else {
            this.logger.warn(text)
        }
        this.failing = true
        this.retryTimer = setTimeout(() => {
            this.retryTimer = null
            this.connectInBackground()
        }, this.settings.consumerRetryMs)
    }

}
