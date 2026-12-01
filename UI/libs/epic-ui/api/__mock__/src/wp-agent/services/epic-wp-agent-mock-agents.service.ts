import { Injectable } from '@angular/core'

import { getMockEpicWpMachinesList } from '../../wp'
import { EpicWpAgentMockAgent } from '../models'


/**
 * The small WP agents of the mock mode, one per machine name, shared by the mock of the routes
 * (`EpicWpAgentApiClientMock`) and the mock of the stream (`EpicWpAgentEventsClientMock`). `CERN WP` starts free and not
 * connected; `Prague WP` starts held by a user of another browser, connected, with a wafer and an alignment.
 */
@Injectable({ providedIn: 'root' })
export class EpicWpAgentMockAgents {

    protected readonly agents = new Map<string, EpicWpAgentMockAgent>()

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
            )
            this.agents.set(key, agent)
        }
        return agent
    }

}
