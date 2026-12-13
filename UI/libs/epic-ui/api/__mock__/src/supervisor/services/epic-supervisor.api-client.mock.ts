import { inject, Injectable } from '@angular/core'
import { EpicSupervisorApiClient } from 'epic-ui/api'
import { defer, delay, Observable, of } from 'rxjs'
import { EpicSupervisorStateReceived, EpicSupervisorTestsResult } from 'svt-ts-types'

import { EpicAuthMock } from '../../auth'
import { EpicSupervisorMock } from '../models'

import { EpicSupervisorMockSupervisor } from './epic-supervisor-mock-supervisor.service'


/**
 * The routes of the Supervisor in the mock mode, with no backend: each one asks the pretend Supervisor in memory
 * (`EpicSupervisorMockSupervisor`), as the mock user who is logged in. The answers have the shapes of the BFF; an item
 * that is `refused`, and a refusal of the whole request, have the texts of the Supervisor and of the BFF.
 */
@Injectable()
export class EpicSupervisorApiClientMock extends EpicSupervisorApiClient {

    protected readonly supervisor = inject(EpicSupervisorMockSupervisor)

    override fetchState(): Observable<EpicSupervisorStateReceived> {
        return defer(() => of(this.supervisor.received()))
            .pipe(
                delay(EpicSupervisorMock.DELAY_MS),
            )
    }

    override runTests(testIds: number[]): Observable<EpicSupervisorTestsResult> {
        return defer(() => this.supervisor.run(EpicAuthMock.getCurrentUser(), testIds))
    }

    override cancelTests(testIds: number[]): Observable<EpicSupervisorTestsResult> {
        return defer(() => this.supervisor.cancel(EpicAuthMock.getCurrentUser(), testIds))
    }

}
