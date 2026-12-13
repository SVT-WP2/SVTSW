import { inject, Injectable } from '@angular/core'
import { EpicTestProcessingEvents, EpicTestProcessingEventsClient } from 'epic-ui/api'
import { concat, defer, map, merge, Observable, of } from 'rxjs'

import { EpicSupervisorMockSupervisor } from '../../supervisor'

import { EpicTestProcessingMockAgents } from './epic-test-processing-mock-agents.service'


/**
 * The stream of the states of the agents of the test setups in the mock mode: open at once, then the states of the
 * pretend agents in memory (`EpicTestProcessingMockAgents`): the states now, then every change and every 5 s; and, as
 * the event `supervisor` of the real stream (D18 of #471), the state of the pretend Supervisor
 * (`EpicSupervisorMockSupervisor`, #490): after the first states of the setups, then every change and every 5 s. It
 * never goes down.
 */
@Injectable()
export class EpicTestProcessingEventsClientMock extends EpicTestProcessingEventsClient {

    protected readonly agents = inject(EpicTestProcessingMockAgents)
    protected readonly supervisor = inject(EpicSupervisorMockSupervisor)

    override connect(): Observable<EpicTestProcessingEvents.Event> {
        return defer(() => concat(
            of<EpicTestProcessingEvents.Event>({ kind: 'status', status: 'open' }),
            merge(
                this.agents.states()
                    .pipe(
                        map((setupState): EpicTestProcessingEvents.Event => ({ kind: 'state', setupState })),
                    ),
                this.supervisor.states()
                    .pipe(
                        map((received): EpicTestProcessingEvents.Event => ({ kind: 'supervisor', received })),
                    ),
            ),
        ))
    }

}
