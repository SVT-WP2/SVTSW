import { HttpClient } from '@angular/common/http'
import { inject, Injectable } from '@angular/core'
import { Observable } from 'rxjs'
import { EpicTestProcessingAbortResult, EpicTestProcessingSetupState, EpicTestProcessingStartResult } from 'svt-ts-types'

import { epicTestProcessingUrl } from '../models'


/**
 * The routes of the agents of the test setups (`/api/test-processing/…`, the BFF of #477), one method per route. A
 * refusal of the agent arrives as the HTTP status with the agent's text in `error.message` (`toEpicApiErrorMessage`): a
 * page shows it as it is. The agent's `Unauthorized` is a `403`, so a `401` is always the session of the browser. The
 * stream of the states is `EpicTestProcessingEventsClient`.
 */
@Injectable({ providedIn: 'root' })
export class EpicTestProcessingApiClient {

    // DI
    protected readonly httpClient = inject(HttpClient)

    /** Every setup whose state the BFF got since its start, online or not, sorted by the setup id. */
    fetchSetups(): Observable<EpicTestProcessingSetupState[]> {
        return this.httpClient.get<EpicTestProcessingSetupState[]>(epicTestProcessingUrl('setups'))
    }

    /** The state of one setup; `online: false` when no agent serves it now (its last state, or `null`). */
    fetchSetupState(testSetupId: number): Observable<EpicTestProcessingSetupState> {
        return this.httpClient.get<EpicTestProcessingSetupState>(epicTestProcessingUrl(`setups/${testSetupId}/state`))
    }

    /**
     * `StartTest` to the agent of the setup of the test: it answers when the test is accepted and its start recorded, not
     * when it ends. The run is in the state events.
     */
    startTest(testId: number): Observable<EpicTestProcessingStartResult> {
        return this.httpClient.post<EpicTestProcessingStartResult>(epicTestProcessingUrl(`tests/${testId}/start`), {})
    }

    /** `AbortTest`: it answers when the abort is under way (`aborting`, or `recording`); the end is in the state events. */
    abortTest(testId: number): Observable<EpicTestProcessingAbortResult> {
        return this.httpClient.post<EpicTestProcessingAbortResult>(epicTestProcessingUrl(`tests/${testId}/abort`), {})
    }

}
