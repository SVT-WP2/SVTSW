import { inject, Injectable } from '@angular/core'
import { EpicTestProcessingApiClient } from 'epic-ui/api'
import { defer, delay, Observable, of } from 'rxjs'
import { EpicTestProcessingAbortResult, EpicTestProcessingSetupState, EpicTestProcessingStartResult } from 'svt-ts-types'

import { EpicAuthMock } from '../../auth'
import { EpicTestProcessingMock } from '../models'

import { EpicTestProcessingMockAgents } from './epic-test-processing-mock-agents.service'


/**
 * The routes of the agents of the test setups in the mock mode, with no backend: each one asks the pretend agents in memory
 * (`EpicTestProcessingMockAgents`), as the mock user who is logged in. A refusal is the BFF's error body with the text of
 * the BFF or of the agent.
 */
@Injectable()
export class EpicTestProcessingApiClientMock extends EpicTestProcessingApiClient {

    protected readonly agents = inject(EpicTestProcessingMockAgents)

    override fetchSetups(): Observable<EpicTestProcessingSetupState[]> {
        return defer(() => of(this.agents.setups()))
            .pipe(
                delay(EpicTestProcessingMock.DELAY_MS),
            )
    }

    override fetchSetupState(testSetupId: number): Observable<EpicTestProcessingSetupState> {
        return defer(() => of(this.agents.setupState(testSetupId)))
            .pipe(
                delay(EpicTestProcessingMock.DELAY_MS),
            )
    }

    override startTest(testId: number): Observable<EpicTestProcessingStartResult> {
        return defer(() => this.agents.start(EpicAuthMock.getCurrentUser(), testId))
    }

    override abortTest(testId: number): Observable<EpicTestProcessingAbortResult> {
        return this.agents.abort(testId)
    }

}
