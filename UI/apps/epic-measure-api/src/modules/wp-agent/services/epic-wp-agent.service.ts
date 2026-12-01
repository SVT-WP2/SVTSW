import { randomUUID } from 'node:crypto'

import { Inject, Injectable, InternalServerErrorException, MessageEvent, ServiceUnavailableException } from '@nestjs/common'
import { concat, defer, filter, firstValueFrom, interval, map, merge, Observable, of, switchMap, takeUntil, timer } from 'rxjs'
import {
    EPIC_WP_AGENT_EVENTS_PING,
    EpicWpAgentCommandList,
    EpicWpAgentEventsPing,
    EpicWpAgentExecuteCommandRequest,
    EpicWpAgentExecuteCommandResponse,
    EpicWpAgentMachineState,
    EpicWpAgentOpenSessionRequest,
    EpicWpAgentSessionResponse,
    EpicWpAgentSetInstalledProbeCardRequest,
    EpicWpAgentSetInstalledProbeCardResponse,
    EpicWpAgentSetLoadedWaferRequest,
    EpicWpAgentSetLoadedWaferResponse,
} from 'svt-ts-types'
import { SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import { epicWpAgentMachineKey, EpicWpAgentNoReplyError, EpicWpAgentSettings, EpicWpAgentSvc } from '../models'

import { EpicWpAgentKafkaService } from './epic-wp-agent-kafka.service'
import { EpicWpAgentStateService, readEpicWpAgentState } from './epic-wp-agent-state.service'


/**
 * What the routes of `/api/wp-agent/machines/:wpMachineName` do: the messages of the WP agent with their waits, the
 * state that the BFF keeps, and the stream. `wpMachineName` is checked and trimmed by the controller.
 */
@Injectable()
export class EpicWpAgentService {

    constructor(
        private readonly kafka: EpicWpAgentKafkaService,
        private readonly states: EpicWpAgentStateService,
        @Inject(EpicWpAgentSvc.SETTINGS) private readonly settings: EpicWpAgentSettings,
    ) {
    }

    /**
     * The state of the machine. While a state of it arrived in the last `onlineMs`, that one, with no request. Else
     * `GetState`, waiting `readWaitMs`: its reply is kept like a state event. With no reply: `online: false` and the
     * last state that the BFF has, or `null`.
     */
    async getState(wpMachineName: string): Promise<EpicWpAgentMachineState> {
        if (this.states.isOnline(wpMachineName)) {
            return this.states.machineState(wpMachineName)
        }
        try {
            const data = await firstValueFrom(this.kafka.request<SvtWpAgentNextKafka.GetStateReplyMessageData>(
                new SvtWpAgentNextKafka.GetStateMessage({ wpMachineName }),
                this.settings.readWaitMs,
            ))
            const state = readEpicWpAgentState(data.state)
            if (!state) {
                throw new InternalServerErrorException(EpicWpAgentSvc.unreadableReplyMessage(wpMachineName))
            }
            this.states.store(state)
        }
        catch (error) {
            if (!(error instanceof EpicWpAgentNoReplyError)) {
                throw error
            }
        }
        return this.states.machineState(wpMachineName)
    }

    /** `GetCommands`, waiting `readWaitMs`. */
    async getCommands(wpMachineName: string): Promise<EpicWpAgentCommandList> {
        const data = await this.send<SvtWpAgentNextKafka.GetCommandsReplyMessageData>(
            new SvtWpAgentNextKafka.GetCommandsMessage({ wpMachineName }),
            this.settings.readWaitMs,
        )
        return { toolVersion: data.toolVersion, commands: data.commands }
    }

    /**
     * `ExecuteCommand`, with the `requestId` of the body or a new UUID, waiting `commandWaitMs`: the reply, or
     * `{ requestId, pending: true }` when none came (the command may still run, and its result arrives in `lastResult`
     * of the state with that `requestId`). While the agent is not online: `503` at once, and nothing is sent.
     */
    async executeCommand(wpMachineName: string, body: EpicWpAgentExecuteCommandRequest): Promise<EpicWpAgentExecuteCommandResponse> {
        if (!this.states.isOnline(wpMachineName)) {
            throw new ServiceUnavailableException(EpicWpAgentSvc.notOnlineMessage(wpMachineName, this.settings.onlineMs))
        }
        const requestId = body.requestId ?? randomUUID()
        const message = new SvtWpAgentNextKafka.ExecuteCommandMessage({
            wpMachineName,
            command: body.command,
            ...(body.params !== undefined && body.params !== null ? { params: body.params } : {}),
            requestId,
        })
        try {
            const data = await firstValueFrom(this.kafka.request<SvtWpAgentNextKafka.ExecuteCommandReplyMessageData>(
                message,
                this.settings.commandWaitMs,
            ))
            return { requestId: data.requestId, pending: false, command: data.command, result: data.result, warnings: data.warnings }
        }
        catch (error) {
            if (error instanceof EpicWpAgentNoReplyError) {
                return { requestId, pending: true }
            }
            throw error
        }
    }

    /** `OpenSession`, or `TakeOverSession` with `takeOver: true`, waiting `changeWaitMs`. */
    async openSession(wpMachineName: string, body: EpicWpAgentOpenSessionRequest): Promise<EpicWpAgentSessionResponse> {
        const data = { wpMachineName, ...(body.process !== undefined && body.process !== null ? { process: body.process } : {}) }
        const message = body.takeOver === true
            ? new SvtWpAgentNextKafka.TakeOverSessionMessage(data)
            : new SvtWpAgentNextKafka.OpenSessionMessage(data)
        const reply = await this.send<SvtWpAgentNextKafka.SessionReplyMessageData>(message, this.settings.changeWaitMs)
        return { session: reply.session }
    }

    /** `CloseSession`, waiting `changeWaitMs`: the session as it was closed. */
    async closeSession(wpMachineName: string): Promise<EpicWpAgentSessionResponse> {
        const reply = await this.send<SvtWpAgentNextKafka.CloseSessionReplyMessageData>(
            new SvtWpAgentNextKafka.CloseSessionMessage({ wpMachineName }),
            this.settings.changeWaitMs,
        )
        return { session: reply.session }
    }

    /** `SetLoadedWafer`, waiting `changeWaitMs`. */
    async setLoadedWafer(wpMachineName: string, body: EpicWpAgentSetLoadedWaferRequest): Promise<EpicWpAgentSetLoadedWaferResponse> {
        const reply = await this.send<SvtWpAgentNextKafka.SetLoadedWaferReplyMessageData>(
            new SvtWpAgentNextKafka.SetLoadedWaferMessage({ wpMachineName, waferId: body.waferId, orientation: body.orientation }),
            this.settings.changeWaitMs,
        )
        return { setup: reply.setup, alignment: reply.alignment }
    }

    /** `SetInstalledProbeCard`, waiting `changeWaitMs`. */
    async setInstalledProbeCard(
        wpMachineName: string,
        body: EpicWpAgentSetInstalledProbeCardRequest,
    ): Promise<EpicWpAgentSetInstalledProbeCardResponse> {
        const reply = await this.send<SvtWpAgentNextKafka.SetInstalledProbeCardReplyMessageData>(
            new SvtWpAgentNextKafka.SetInstalledProbeCardMessage({
                wpMachineName,
                probeCardId: body.probeCardId,
                orientation: body.orientation,
            }),
            this.settings.changeWaitMs,
        )
        return { setup: reply.setup }
    }

    /**
     * The stream of `GET .../events`, for `@Sse`:
     *
     * - first the state that the BFF has now (as `machineState`, without asking the agent);
     * - then every state of the machine that the BFF keeps, as `{ online: true, receivedAt, state }`;
     * - when `onlineMs` pass with none after an online one, one `{ online: false, receivedAt, state }` with the last
     *   state;
     * - every `pingMs` an event of the type `ping` with its time (`{ at }`): a keep-alive for the proxies, and, as it has
     *   data, an event that the browser dispatches, so that the page knows a quiet stream from a dead one.
     *
     * A state is an event without a type (the `onmessage` of an `EventSource`); its data is the JSON of an
     * `EpicWpAgentMachineState`. The Observable never errors (NestJS would write an event `error` and end the response),
     * ends when the module stops, and a subscription holds nothing once it ends (the browser closed the stream).
     */
    events(wpMachineName: string): Observable<MessageEvent> {
        const key = epicWpAgentMachineKey(wpMachineName)
        return defer(() => {
            const updates = this.states.received$.pipe(
                filter((received) => epicWpAgentMachineKey(received.wpMachineName) === key),
                map((received): EpicWpAgentMachineState => ({ online: true, receivedAt: received.receivedAt, state: received.state })),
            )
            const states = concat(of(this.states.machineState(wpMachineName)), updates).pipe(
                switchMap((current) => {
                    if (!current.online || current.receivedAt === null) {
                        return of(current)
                    }
                    const quietMs = Math.max(0, Date.parse(current.receivedAt) + this.settings.onlineMs - Date.now())
                    return concat(of(current), timer(quietMs).pipe(map((): EpicWpAgentMachineState => ({ ...current, online: false }))))
                }),
                map((current): MessageEvent => ({ data: current })),
            )
            const pings = interval(this.settings.pingMs).pipe(
                map((): MessageEvent => ({
                    type: EPIC_WP_AGENT_EVENTS_PING,
                    data: { at: new Date().toISOString() } satisfies EpicWpAgentEventsPing,
                })),
            )
            return merge(states, pings)
        }).pipe(
            takeUntil(this.states.stopped$),
        )
    }

    /** A request whose missing reply is `503 The WP agent of <name> does not answer`. */
    private async send<TData extends Record<string, any>>(message: SvtWpAgentNextKafka.AnyRequestMessage, waitMs: number): Promise<TData> {
        try {
            return await firstValueFrom(this.kafka.request<TData>(message, waitMs))
        }
        catch (error) {
            if (error instanceof EpicWpAgentNoReplyError) {
                throw new ServiceUnavailableException(error.message)
            }
            throw error
        }
    }

}
