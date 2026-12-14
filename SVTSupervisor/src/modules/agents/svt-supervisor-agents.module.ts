import { Module } from '@nestjs/common'

import { SvtSupervisorKafkaModule } from '../kafka'

import { SvtSupervisorAgentsClient } from './svt-supervisor-agents-client'
import { SVT_SUPERVISOR_AGENTS_DEFAULT_SETTINGS, SVT_SUPERVISOR_AGENTS_SETTINGS } from './svt-supervisor-agents.models'
import { SvtSupervisorAgents } from './svt-supervisor-agents.service'
import { SvtSupervisorKafkaAgentsClient } from './svt-supervisor-kafka-agents-client'


/**
 * The agents of the test setups: their states (`SvtSupervisorAgents`, watched in every instance), the client that sends
 * them `StartTest` and `AbortTest` (the DI token `SvtSupervisorAgentsClient`), and the waits and limits of the work with
 * them and the queue (`SVT_SUPERVISOR_AGENTS_SETTINGS`; a spec gives shorter ones). The lifecycle starts and stops the
 * consumer and the client; the loops of the setups (`modules/setups/`) write `setups` of the state.
 */
@Module({
    imports: [SvtSupervisorKafkaModule],
    providers: [
        { provide: SVT_SUPERVISOR_AGENTS_SETTINGS, useValue: SVT_SUPERVISOR_AGENTS_DEFAULT_SETTINGS },
        SvtSupervisorAgents,
        { provide: SvtSupervisorAgentsClient, useClass: SvtSupervisorKafkaAgentsClient },
    ],
    exports: [SVT_SUPERVISOR_AGENTS_SETTINGS, SvtSupervisorAgents, SvtSupervisorAgentsClient],
})
export class SvtSupervisorAgentsModule {
}
