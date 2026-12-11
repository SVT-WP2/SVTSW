import { inject, Injectable, Injector } from '@angular/core'
import { EpicWafersApiClient, EpicWpProjectsApiClient } from 'epic-ui/api'
import { map } from 'rxjs'

import { getMockEpicWpMachinesList } from '../../wp'
import { EpicWpAgentMockAgent, EpicWpAgentMockDb } from '../models'


/**
 * The small WP agents of the mock mode, one per machine name, shared by the mock of the routes
 * (`EpicWpAgentApiClientMock`) and the mock of the stream (`EpicWpAgentEventsClientMock`). `CERN WP` starts free and not
 * connected; `Prague WP` starts held by a user of another browser, connected, with a wafer and an alignment. Their "DB"
 * for `AlignLoadedWafer` is the clients of the WP projects and of the wafers (the mock ones in the mode with no backend),
 * taken when an alignment asks.
 */
@Injectable({ providedIn: 'root' })
export class EpicWpAgentMockAgents {

    protected readonly agents = new Map<string, EpicWpAgentMockAgent>()
    protected readonly injector = inject(Injector)
    protected readonly db: EpicWpAgentMockDb = {
        projects: () => this.injector.get(EpicWpProjectsApiClient).fetchAll(),
        // The mock wafers client gives no wafer (not an error) for an id that it does not have.
        waferTypeIdOf: (waferId) => this.injector.get(EpicWafersApiClient).fetchOne(waferId)
            .pipe(
                map((wafer) => wafer?.waferTypeId ?? null),
            ),
    }

    get(wpMachineName: string): EpicWpAgentMockAgent {
        const key = wpMachineName.trim().toLowerCase()
        let agent = this.agents.get(key)
        if (!agent) {
            const record = getMockEpicWpMachinesList().find((machine) => machine.name.toLowerCase() === key)
            agent = new EpicWpAgentMockAgent(
                {
                    id: record?.id ?? 9001,
                    name: record?.name ?? wpMachineName.trim(),
                    address: record?.hostName ?? '192.0.2.10',
                    port: record?.connectionPort ?? 35555,
                },
                record?.id === 2 ? 'heldByOther' : 'free',
                this.db,
            )
            this.agents.set(key, agent)
        }
        return agent
    }

}
