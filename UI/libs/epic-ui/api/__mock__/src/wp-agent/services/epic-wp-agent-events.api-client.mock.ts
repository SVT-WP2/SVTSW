import { inject, Injectable } from '@angular/core'
import { EpicWpAgentEvents, EpicWpAgentEventsClient } from 'epic-ui/api'
import { concat, defer, map, Observable, of } from 'rxjs'

import { EpicWpAgentMockAgents } from './epic-wp-agent-mock-agents.service'


/**
 * The stream of the states in the mock mode: open at once, then the state of the small agent of the machine in memory
 * (`EpicWpAgentMockAgents`), every change and every 5 s. It never goes down.
 */
@Injectable()
export class EpicWpAgentEventsClientMock extends EpicWpAgentEventsClient {

    protected readonly agents = inject(EpicWpAgentMockAgents)

    override connect(wpMachineName: string): Observable<EpicWpAgentEvents.Event> {
        return defer(() => concat(
            of<EpicWpAgentEvents.Event>({ kind: 'status', status: 'open' }),
            this.agents.get(wpMachineName).states$
                .pipe(
                    map((machineState): EpicWpAgentEvents.Event => ({ kind: 'state', machineState })),
                ),
        ))
    }

}
