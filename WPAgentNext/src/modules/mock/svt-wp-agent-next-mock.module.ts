import { Module } from '@nestjs/common'

import { SvtWpAgentNextDbClient } from '../db'
import { SvtWpAgentNextKafkaModule } from '../kafka'
import { SvtWpAgentNextStateModule } from '../state'

import { SvtWpAgentNextMockAgent } from './svt-wp-agent-next-mock-agent.service'
import { SvtWpAgentNextMockDbClient } from './svt-wp-agent-next-mock-db-client'
import { SvtWpAgentNextMockHandlers } from './svt-wp-agent-next-mock.handlers'


/** The mock agent and its seven handlers; the client of the DB agent is a stand-in that sends nothing. */
@Module({
    imports: [SvtWpAgentNextStateModule, SvtWpAgentNextKafkaModule],
    providers: [
        SvtWpAgentNextMockAgent,
        SvtWpAgentNextMockHandlers,
        { provide: SvtWpAgentNextDbClient, useClass: SvtWpAgentNextMockDbClient },
    ],
    exports: [SvtWpAgentNextMockAgent, SvtWpAgentNextDbClient],
})
export class SvtWpAgentNextMockModule {
}
