import { inject, Injectable } from '@angular/core'
import { EpicTestProcessingEvents, EpicTestProcessingEventsClient } from 'epic-ui/api'
import { concat, defer, map, Observable, of } from 'rxjs'

import { EpicTestProcessingMockAgents } from './epic-test-processing-mock-agents.service'


/**
 * The stream of the states of the agents of the test setups in the mock mode: open at once, then the states of the
 * pretend agents in memory (`EpicTestProcessingMockAgents`): the states now, then every change and every 5 s. It never
 * goes down.
 */
@Injectable()
export class EpicTestProcessingEventsClientMock extends EpicTestProcessingEventsClient {

    protected readonly agents = inject(EpicTestProcessingMockAgents)

    override connect(): Observable<EpicTestProcessingEvents.Event> {
        return defer(() => concat(
            of<EpicTestProcessingEvents.Event>({ kind: 'status', status: 'open' }),
            this.agents.states()
                .pipe(
                    map((setupState): EpicTestProcessingEvents.Event => ({ kind: 'state', setupState })),
                ),
        ))
    }

}
