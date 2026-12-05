import { randomUUID } from 'node:crypto'

import { Inject, Injectable, InternalServerErrorException, MessageEvent, ServiceUnavailableException } from '@nestjs/common'
import { concat, defer, filter, firstValueFrom, interval, map, merge, Observable, of, switchMap, takeUntil, timer } from 'rxjs'
import {
    EPIC_WP_AGENT_EVENTS_PING,
    EpicWpAgentCommandList,
    EpicWpAgentEventsPing,
    EpicWpAgentExecuteCommandPending,
    EpicWpAgentExecuteCommandRequest,
    EpicWpAgentExecuteCommandResponse,
    EpicWpAgentFunction,
    epicWpAgentFunctionRule,
    EpicWpAgentFunctionRequestOf,
    EpicWpAgentFunctionResponse,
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


/** The `data` of a function's message: the frame, and the keys of the function that the body has. */
type EpicWpAgentFunctionData = SvtWpAgentNextKafka.FunctionRequestData & Record<string, unknown>

/** The message of each function (#462): every function is its own message type, also when it is one command of the tool. */
const FUNCTION_MESSAGES: Readonly<Record<EpicWpAgentFunction, (data: EpicWpAgentFunctionData) => SvtWpAgentNextKafka.AnyRequestMessage>> = {
    [EpicWpAgentFunction.Connect]: (data) => new SvtWpAgentNextKafka.ConnectMessage(data),
    [EpicWpAgentFunction.Disconnect]: (data) => new SvtWpAgentNextKafka.DisconnectMessage(data),
    [EpicWpAgentFunction.MoveChuckToSeparation]: (data) => new SvtWpAgentNextKafka.MoveChuckToSeparationMessage(data),
    [EpicWpAgentFunction.MoveChuckToOffAxis]: (data) => new SvtWpAgentNextKafka.MoveChuckToOffAxisMessage(data),
    [EpicWpAgentFunction.MoveChuckToSafePosition]: (data) => new SvtWpAgentNextKafka.MoveChuckToSafePositionMessage(data),
    [EpicWpAgentFunction.AlignLoadedWafer]: (data) =>
        new SvtWpAgentNextKafka.AlignLoadedWaferMessage(data as SvtWpAgentNextKafka.AlignLoadedWaferMessageData),
    [EpicWpAgentFunction.MoveChuckToProbingArea]: (data) => new SvtWpAgentNextKafka.MoveChuckToProbingAreaMessage(data),
    [EpicWpAgentFunction.MoveToDie]: (data) => new SvtWpAgentNextKafka.MoveToDieMessage(data as SvtWpAgentNextKafka.MoveToDieMessageData),
    [EpicWpAgentFunction.Contact]: (data) => new SvtWpAgentNextKafka.ContactMessage(data),
}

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
    executeCommand(wpMachineName: string, body: EpicWpAgentExecuteCommandRequest): Promise<EpicWpAgentExecuteCommandResponse> {
        return this.sendCommand<SvtWpAgentNextKafka.ExecuteCommandReplyMessageData, EpicWpAgentExecuteCommandResponse>(
            wpMachineName,
            'command',
            body.requestId,
            (requestId) => new SvtWpAgentNextKafka.ExecuteCommandMessage({
                wpMachineName,
                command: body.command,
                ...(body.params !== undefined && body.params !== null ? { params: body.params } : {}),
                requestId,
            }),
            (data) => ({ requestId: data.requestId, pending: false, command: data.command, result: data.result, warnings: data.warnings }),
        )
    }

    /**
     * A function (#462, #463) as its own message, as `executeCommand` sends a command: the `requestId` of the body or a
     * new UUID, the keys of the function that the body has (the table's `params`, never with `null`), waiting
     * `commandWaitMs`: the reply, or `{ requestId, pending: true }`. While the agent is not online: `503` at once, and
     * nothing is sent. No `sessionId`: the page is a manual client (#459).
     */
    runFunction<TFunction extends EpicWpAgentFunction>(
        wpMachineName: string,
        fn: TFunction,
        body: EpicWpAgentFunctionRequestOf<TFunction>,
    ): Promise<EpicWpAgentFunctionResponse> {
        const given = body as Record<string, unknown>
        // The DTOs refuse `null` (`400`); a key with `null` that came another way is not sent either: the contract has none.
        const keys = (epicWpAgentFunctionRule(fn)?.params ?? []).filter((key) => given[key] !== undefined && given[key] !== null)
        return this.sendCommand<SvtWpAgentNextKafka.FunctionReplyMessageData, EpicWpAgentFunctionResponse>(
            wpMachineName,
            'function',
            body.requestId,
            (requestId) => FUNCTION_MESSAGES[fn]({
                wpMachineName,
                ...Object.fromEntries(keys.map((key) => [key, given[key]])),
                requestId,
            }),
            (data) => ({ requestId: data.requestId, pending: false, result: data.result, warnings: data.warnings }),
        )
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

    /**
     * A request that may run long (a command, a function): `503` at once while the agent is not online, and nothing is
     * sent; else `message` with the `requestId` given or a new UUID, waiting `commandWaitMs`. The reply as `answer` makes
     * it, or `{ requestId, pending: true }` when none came: the result then arrives in `lastResult` of the state.
     */
    private async sendCommand<TData extends Record<string, any>, TAnswer>(
        wpMachineName: string,
        what: 'command' | 'function',
        requestId: string | undefined,
        message: (requestId: string) => SvtWpAgentNextKafka.AnyRequestMessage,
        answer: (data: TData) => TAnswer,
    ): Promise<TAnswer | EpicWpAgentExecuteCommandPending> {
        if (!this.states.isOnline(wpMachineName)) {
            throw new ServiceUnavailableException(EpicWpAgentSvc.notOnlineMessage(wpMachineName, this.settings.onlineMs, what))
        }
        const id = requestId ?? randomUUID()
        try {
            return answer(await firstValueFrom(this.kafka.request<TData>(message(id), this.settings.commandWaitMs)))
        }
        catch (error) {
            if (error instanceof EpicWpAgentNoReplyError) {
                return { requestId: id, pending: true }
            }
            throw error
        }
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
