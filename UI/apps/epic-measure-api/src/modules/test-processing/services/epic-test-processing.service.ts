import {
    Inject,
    Injectable,
    InternalServerErrorException,
    MessageEvent,
    NotFoundException,
    ServiceUnavailableException,
} from '@nestjs/common'
import { processKafkaReplyError } from 'epic/entities'
import {
    concat,
    defer,
    firstValueFrom,
    from,
    groupBy,
    interval,
    map,
    merge,
    mergeMap,
    Observable,
    of,
    switchMap,
    takeUntil,
    timer,
} from 'rxjs'
import {
    EPIC_TEST_PROCESSING_EVENTS_PING,
    EpicTestProcessingAbortResult,
    EpicTestProcessingEventsPing,
    EpicTestProcessingSetupState,
    EpicTestProcessingStartResult,
} from 'svt-ts-types'
import {
    SvtDbAgentKafkaSvtTests,
    SvtDbAgentKafkaSvtTestSetupConfigs,
    SvtTestProcessingAgentKafka,
} from 'svt-ts-types/kafka'

import { EpicTestProcessingNoReplyError, EpicTestProcessingSettings, EpicTestProcessingSvc } from '../models'

import { EpicTestProcessingKafkaService } from './epic-test-processing-kafka.service'
import { EpicTestProcessingStateService, readEpicTestProcessingState } from './epic-test-processing-state.service'

import SetupConfigs = SvtDbAgentKafkaSvtTestSetupConfigs


/**
 * What the routes of `/api/test-processing` do: the messages of the agents of the test setups with their waits, the
 * reads of the DB agent that find the setup of a test, the states that the BFF keeps, and the stream. The ids are
 * checked by the controller.
 */
@Injectable()
export class EpicTestProcessingService {

    constructor(
        private readonly kafka: EpicTestProcessingKafkaService,
        private readonly states: EpicTestProcessingStateService,
        @Inject(EpicTestProcessingSvc.SETTINGS) private readonly settings: EpicTestProcessingSettings,
    ) {
    }

    /** Every setup whose state the BFF has received since its start, sorted by the setup id. Asks nobody. */
    setups(): EpicTestProcessingSetupState[] {
        return this.states.setupStates()
    }

    /**
     * The state of the setup. While a state of it arrived in the last `onlineMs`, that one, with no request. Else
     * `GetState`, waiting `readWaitMs`: its reply is kept like a state event. With no reply: `online: false` and the
     * last state that the BFF has, or `null`.
     */
    async getState(testSetupId: number): Promise<EpicTestProcessingSetupState> {
        if (this.states.isOnline(testSetupId)) {
            return this.states.setupState(testSetupId)
        }
        try {
            const data = await firstValueFrom(this.kafka.request<SvtTestProcessingAgentKafka.GetStateReplyMessageData>(
                new SvtTestProcessingAgentKafka.GetStateMessage({ testSetupId }),
                this.settings.readWaitMs,
            ))
            const state = readEpicTestProcessingState(data.state)
            if (!state) {
                throw new InternalServerErrorException(EpicTestProcessingSvc.unreadableReplyMessage(testSetupId))
            }
            this.states.store(state)
        }
        catch (error) {
            if (!(error instanceof EpicTestProcessingNoReplyError)) {
                throw error
            }
        }
        return this.states.setupState(testSetupId)
    }

    /**
     * `StartTest` to the agent of the setup of the test, waiting `startWaitMs`. The setup comes from the DB agent
     * (`setupOfTest`); while no state of it arrived in the last `onlineMs`: `503 No agent serves test setup <id>` at
     * once, and nothing is sent. The agent checks everything again (the user, the test, its family, the setup); its
     * refusal is passed on with its status and text.
     */
    async start(testId: number): Promise<EpicTestProcessingStartResult> {
        const testSetupId = await this.setupOfTest(testId)
        this.requireOnline(testSetupId)
        const data = await this.send<SvtTestProcessingAgentKafka.StartTestReplyMessageData>(
            new SvtTestProcessingAgentKafka.StartTestMessage({ testSetupId, testId }),
            this.settings.startWaitMs,
        )
        if (typeof data.acceptedAt !== 'string') {
            throw new InternalServerErrorException(EpicTestProcessingSvc.unreadableReplyMessage(testSetupId))
        }
        return { testId, testSetupId, acceptedAt: data.acceptedAt }
    }

    /**
     * `AbortTest` to the agent of the setup that runs the test, waiting `abortWaitMs`. The setup is the one whose kept
     * state shows the test in `current`; when none does, the setup of the test in the DB (`setupOfTest`), whose agent
     * then says whether the test runs there. While no state of the setup arrived in the last `onlineMs`: `503` at once,
     * and nothing is sent.
     */
    async abort(testId: number): Promise<EpicTestProcessingAbortResult> {
        const testSetupId = this.states.setupRunning(testId) ?? await this.setupOfTest(testId)
        this.requireOnline(testSetupId)
        const data = await this.send<SvtTestProcessingAgentKafka.AbortTestReplyMessageData>(
            new SvtTestProcessingAgentKafka.AbortTestMessage({ testSetupId, testId }),
            this.settings.abortWaitMs,
        )
        if (typeof data.phase !== 'string') {
            throw new InternalServerErrorException(EpicTestProcessingSvc.unreadableReplyMessage(testSetupId))
        }
        return { testId, testSetupId, phase: data.phase }
    }

    /**
     * The stream of `GET /api/test-processing/events`, for `@Sse`, one for all setups (D2 of #470):
     *
     * - first one event for every setup that the BFF knows, as `setups` gives them (without asking an agent);
     * - then every state that the BFF keeps, as `{ testSetupId, online: true, receivedAt, state }`;
     * - when `onlineMs` pass without a state of a setup after an online one: one `{ testSetupId, online: false,
     *   receivedAt, state }` with its last state. The timer is per setup: a state of setup B does not reset that of A;
     * - every `pingMs` an event of the type `ping` with its time (`{ at }`): a keep-alive for the proxies, and, as it has
     *   data, an event that the browser dispatches, so that a page knows a quiet stream from a dead one.
     *
     * A state is an event without a type (the `onmessage` of an `EventSource`); its data is the JSON of an
     * `EpicTestProcessingSetupState`. The Observable never errors (NestJS would write an event `error` and end the
     * response), ends when the module stops, and a subscription holds nothing once it ends (the browser closed the
     * stream).
     */
    events(): Observable<MessageEvent> {
        return defer(() => {
            const updates = this.states.received$.pipe(
                map((received): EpicTestProcessingSetupState => ({
                    testSetupId: received.testSetupId,
                    online: true,
                    receivedAt: received.receivedAt,
                    state: received.state,
                })),
            )
            const states = concat(from(this.states.setupStates()), updates).pipe(
                groupBy((current) => current.testSetupId),
                mergeMap((setup) => setup.pipe(switchMap((current) => this.untilQuiet(current)))),
                map((current): MessageEvent => ({ data: current })),
            )
            const pings = interval(this.settings.pingMs).pipe(
                map((): MessageEvent => ({
                    type: EPIC_TEST_PROCESSING_EVENTS_PING,
                    data: { at: new Date().toISOString() } satisfies EpicTestProcessingEventsPing,
                })),
            )
            return merge(states, pings)
        }).pipe(
            takeUntil(this.states.stopped$),
        )
    }

    /** `current`, then, when it is online, the same with `online: false` once `onlineMs` passed since it was received. */
    private untilQuiet(current: EpicTestProcessingSetupState): Observable<EpicTestProcessingSetupState> {
        if (!current.online || current.receivedAt === null) {
            return of(current)
        }
        const quietMs = Math.max(0, Date.parse(current.receivedAt) + this.settings.onlineMs - Date.now())
        return concat(of(current), timer(quietMs).pipe(map((): EpicTestProcessingSetupState => ({ ...current, online: false }))))
    }

    /**
     * The setup of a test, from the DB agent: `GetAllSvtTests` with the id of the test (no item: `404 Test <n> not
     * found`), then `GetAllSvtTestSetupConfigs` with its `testSetupConfigId`, whose item has `setupId`. Each read waits
     * `dbReadWaitMs` (then `503`); a refusal of the DB agent becomes its HTTP error (`processKafkaReplyError`).
     */
    private setupOfTest(testId: number): Promise<number> {
        const noReply = EpicTestProcessingSvc.dbNoReplyMessage(testId)
        return processKafkaReplyError(async () => {
            const tests = await firstValueFrom(this.kafka.readDb<SvtDbAgentKafkaSvtTests.GetAllSvtTestsReplyMessageData>(
                new SvtDbAgentKafkaSvtTests.GetAllSvtTestsMessage({ filter: { ids: [testId] }, pager: { limit: 1, offset: 0 } }),
                this.settings.dbReadWaitMs,
                noReply,
            ))
            const test = tests?.items?.find((item) => item.id === testId)
            if (!test) {
                throw new NotFoundException(EpicTestProcessingSvc.testNotFoundMessage(testId))
            }
            const testSetupConfigId = test.testSetupConfigId
            const configs = await firstValueFrom(this.kafka.readDb<SetupConfigs.GetAllSvtTestSetupConfigsReplyMessageData>(
                new SetupConfigs.GetAllSvtTestSetupConfigsMessage({ filter: { ids: [testSetupConfigId] } }),
                this.settings.dbReadWaitMs,
                noReply,
            ))
            const config = configs?.items?.find((item) => item.id === testSetupConfigId)
            if (!config) {
                throw new InternalServerErrorException(EpicTestProcessingSvc.setupConfigNotFoundMessage(testId, testSetupConfigId))
            }
            return config.setupId
        })
    }

    /** `503 No agent serves test setup <id>` while no state of the setup arrived in the last `onlineMs`. */
    private requireOnline(testSetupId: number): void {
        if (!this.states.isOnline(testSetupId)) {
            throw new ServiceUnavailableException(EpicTestProcessingSvc.noAgentMessage(testSetupId))
        }
    }

    /** A request whose missing reply is `503 The agent of test setup <id> does not answer`. */
    private async send<TData extends Record<string, any>>(
        message: SvtTestProcessingAgentKafka.AnyRequestMessage,
        waitMs: number,
    ): Promise<TData> {
        try {
            return await firstValueFrom(this.kafka.request<TData>(message, waitMs))
        }
        catch (error) {
            if (error instanceof EpicTestProcessingNoReplyError) {
                throw new ServiceUnavailableException(error.message)
            }
            throw error
        }
    }

}
