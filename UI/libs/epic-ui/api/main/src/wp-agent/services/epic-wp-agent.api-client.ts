import { HttpClient } from '@angular/common/http'
import { inject, Injectable } from '@angular/core'
import { Observable } from 'rxjs'
import {
    EPIC_WP_AGENT_FUNCTION_ROUTES,
    EpicWpAgentCommandList,
    EpicWpAgentExecuteCommandRequest,
    EpicWpAgentExecuteCommandResponse,
    EpicWpAgentFunction,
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

import { epicWpAgentMachineUrl } from '../models'


/**
 * The routes of the WP agent of one machine (`/api/wp-agent/machines/:wpMachineName/…`, the BFF of #435), one method
 * per route. `wpMachineName` is the `name` of the machine record; it is URL-encoded here. A status of the agent arrives
 * as the HTTP status with the agent's text in `error.message` (`toEpicApiErrorMessage`); its `Unauthorized` is a `403`,
 * so a `401` is always the session of the browser. The stream of the states is `EpicWpAgentEventsClient`.
 */
@Injectable({ providedIn: 'root' })
export class EpicWpAgentApiClient {

    // DI
    protected readonly httpClient = inject(HttpClient)

    /** `{ online, receivedAt, state }`: the last state of the machine that the BFF has; `online: false` after 15 s without one. */
    fetchState(wpMachineName: string): Observable<EpicWpAgentMachineState> {
        return this.httpClient.get<EpicWpAgentMachineState>(epicWpAgentMachineUrl(wpMachineName, 'state'))
    }

    /** The command list of the agent (`GetCommands`). */
    fetchCommands(wpMachineName: string): Observable<EpicWpAgentCommandList> {
        return this.httpClient.get<EpicWpAgentCommandList>(epicWpAgentMachineUrl(wpMachineName, 'commands'))
    }

    /**
     * `ExecuteCommand`: `pending: false` with the reply when the agent replied within 20 s (`200`); `pending: true` when
     * the command may still run (`202`): its result arrives in `lastResult` of the state, with the same `requestId`.
     */
    executeCommand(wpMachineName: string, request: EpicWpAgentExecuteCommandRequest): Observable<EpicWpAgentExecuteCommandResponse> {
        return this.httpClient.post<EpicWpAgentExecuteCommandResponse>(epicWpAgentMachineUrl(wpMachineName, 'commands'), request)
    }

    /**
     * A function of the agent (#462, #463), `POST .../functions/<route>`: answered as `executeCommand` is, `pending:
     * false` with the reply (`200`) or `pending: true` (`202`; the result arrives in `lastResult` of the state with the
     * same `requestId`).
     */
    runFunction<TFunction extends EpicWpAgentFunction>(
        wpMachineName: string,
        fn: TFunction,
        request: EpicWpAgentFunctionRequestOf<TFunction>,
    ): Observable<EpicWpAgentFunctionResponse> {
        const url = epicWpAgentMachineUrl(wpMachineName, `functions/${EPIC_WP_AGENT_FUNCTION_ROUTES[fn]}`)
        return this.httpClient.post<EpicWpAgentFunctionResponse>(url, request)
    }

    /** `OpenSession` (take control), or `TakeOverSession` with `takeOver: true` (the role `Expert` or higher). */
    openSession(wpMachineName: string, request: EpicWpAgentOpenSessionRequest = {}): Observable<EpicWpAgentSessionResponse> {
        return this.httpClient.post<EpicWpAgentSessionResponse>(epicWpAgentMachineUrl(wpMachineName, 'session'), request)
    }

    /** `CloseSession` (release): the owner only. */
    closeSession(wpMachineName: string): Observable<EpicWpAgentSessionResponse> {
        return this.httpClient.delete<EpicWpAgentSessionResponse>(epicWpAgentMachineUrl(wpMachineName, 'session'))
    }

    /** `SetLoadedWafer`: needs the open session of the sender; `waferId: null` unloads. */
    setLoadedWafer(wpMachineName: string, request: EpicWpAgentSetLoadedWaferRequest): Observable<EpicWpAgentSetLoadedWaferResponse> {
        return this.httpClient.put<EpicWpAgentSetLoadedWaferResponse>(epicWpAgentMachineUrl(wpMachineName, 'loaded-wafer'), request)
    }

    /** `SetInstalledProbeCard`: needs the open session of the sender and the role `Expert`; `probeCardId: null` removes it. */
    setInstalledProbeCard(
        wpMachineName: string,
        request: EpicWpAgentSetInstalledProbeCardRequest,
    ): Observable<EpicWpAgentSetInstalledProbeCardResponse> {
        const url = epicWpAgentMachineUrl(wpMachineName, 'installed-probe-card')
        return this.httpClient.put<EpicWpAgentSetInstalledProbeCardResponse>(url, request)
    }

}
