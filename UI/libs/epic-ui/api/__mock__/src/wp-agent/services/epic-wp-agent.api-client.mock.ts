import { inject, Injectable } from '@angular/core'
import { EpicWpAgentApiClient } from 'epic-ui/api'
import { defer, delay, Observable, of } from 'rxjs'
import {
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

import { EpicAuthMock } from '../../auth'

import { EpicWpAgentMockAgents } from './epic-wp-agent-mock-agents.service'


const DELAY_MS = 200

/**
 * The routes of the WP agent in the mock mode, with no backend: each one asks the small agent of the machine in memory
 * (`EpicWpAgentMockAgents`), as the mock user who is logged in. A refusal is the BFF's error body with the agent's text.
 */
@Injectable()
export class EpicWpAgentApiClientMock extends EpicWpAgentApiClient {

    protected readonly agents = inject(EpicWpAgentMockAgents)

    override fetchState(wpMachineName: string): Observable<EpicWpAgentMachineState> {
        return defer(() => of(this.agents.get(wpMachineName).currentMachineState()))
            .pipe(
                delay(DELAY_MS),
            )
    }

    override fetchCommands(wpMachineName: string): Observable<EpicWpAgentCommandList> {
        return defer(() => of(this.agents.get(wpMachineName).commandList()))
            .pipe(
                delay(DELAY_MS),
            )
    }

    override executeCommand(
        wpMachineName: string,
        request: EpicWpAgentExecuteCommandRequest,
    ): Observable<EpicWpAgentExecuteCommandResponse> {
        return defer(() => this.agents.get(wpMachineName).execute(EpicAuthMock.getCurrentUser(), request))
    }

    override runFunction<TFunction extends EpicWpAgentFunction>(
        wpMachineName: string,
        fn: TFunction,
        request: EpicWpAgentFunctionRequestOf<TFunction>,
    ): Observable<EpicWpAgentFunctionResponse> {
        return defer(() => this.agents.get(wpMachineName).runFunction(EpicAuthMock.getCurrentUser(), fn, request))
    }

    override openSession(wpMachineName: string, request: EpicWpAgentOpenSessionRequest = {}): Observable<EpicWpAgentSessionResponse> {
        return defer(() => this.agents.get(wpMachineName).openSession(EpicAuthMock.getCurrentUser(), request))
            .pipe(
                delay(DELAY_MS),
            )
    }

    override closeSession(wpMachineName: string): Observable<EpicWpAgentSessionResponse> {
        return defer(() => this.agents.get(wpMachineName).closeSession(EpicAuthMock.getCurrentUser()))
            .pipe(
                delay(DELAY_MS),
            )
    }

    override setLoadedWafer(
        wpMachineName: string,
        request: EpicWpAgentSetLoadedWaferRequest,
    ): Observable<EpicWpAgentSetLoadedWaferResponse> {
        return defer(() => this.agents.get(wpMachineName).setLoadedWafer(EpicAuthMock.getCurrentUser(), request))
            .pipe(
                delay(DELAY_MS),
            )
    }

    override setInstalledProbeCard(
        wpMachineName: string,
        request: EpicWpAgentSetInstalledProbeCardRequest,
    ): Observable<EpicWpAgentSetInstalledProbeCardResponse> {
        return defer(() => this.agents.get(wpMachineName).setInstalledProbeCard(EpicAuthMock.getCurrentUser(), request))
            .pipe(
                delay(DELAY_MS),
            )
    }

}
