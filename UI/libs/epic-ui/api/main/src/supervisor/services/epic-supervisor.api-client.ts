import { HttpClient } from '@angular/common/http'
import { inject, Injectable } from '@angular/core'
import { Observable } from 'rxjs'
import { EpicSupervisorStateReceived, EpicSupervisorTestsRequest, EpicSupervisorTestsResult } from 'svt-ts-types'

import { epicSupervisorUrl } from '../models'


/**
 * The routes of the Supervisor (`/api/supervisor/…`, the BFF of #488), one method per route. `runTests` and `cancelTests`
 * answer one item per test (`queued`, `cancelled`, `aborting`, or `refused` with the Supervisor's text): a `200` does not
 * mean that every test was queued or cancelled. A refusal of the whole request arrives as the HTTP status with the text
 * of the BFF or of the Supervisor in `error.message` (`toEpicApiErrorMessage`), for example `503 The Supervisor does not
 * run: tests cannot be queued or cancelled now`. The state of the Supervisor also comes in the stream of the test setups
 * (the event `supervisor` of `EpicTestProcessingEventsClient`): there is no stream of the Supervisor (D18 of #471).
 */
@Injectable({ providedIn: 'root' })
export class EpicSupervisorApiClient {

    // DI
    protected readonly httpClient = inject(HttpClient)

    /** What the BFF knows of the Supervisor: `online`, and its last state (also while it is not online), or `null`. */
    fetchState(): Observable<EpicSupervisorStateReceived> {
        return this.httpClient.get<EpicSupervisorStateReceived>(epicSupervisorUrl('state'))
    }

    /** `RunTests`: each test into the queue of its setup (1 to 100 different ids). */
    runTests(testIds: number[]): Observable<EpicSupervisorTestsResult> {
        const body: EpicSupervisorTestsRequest = { testIds }
        return this.httpClient.post<EpicSupervisorTestsResult>(epicSupervisorUrl('tests/run'), body)
    }

    /** `CancelTests`: a waiting test ends as `CANCELLED`, a running one is aborted through its agent. */
    cancelTests(testIds: number[]): Observable<EpicSupervisorTestsResult> {
        const body: EpicSupervisorTestsRequest = { testIds }
        return this.httpClient.post<EpicSupervisorTestsResult>(epicSupervisorUrl('tests/cancel'), body)
    }

}
