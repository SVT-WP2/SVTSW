import { Module } from '@nestjs/common'

import { SvtWpAgentNextCommandPipelineModule } from '../commands/pipeline'
import { SvtWpAgentNextDbModule } from '../db'
import { SvtWpAgentNextKafkaModule } from '../kafka'
import { SvtWpAgentNextStateModule } from '../state'
import { SvtWpAgentNextUsersModule } from '../users'

import { SvtWpAgentNextSessions } from './svt-wp-agent-next-sessions.service'


/**
 * The session that holds the machine (#432): the three session messages, the session in the state, and its close at the
 * stop and after a crash. The lifecycle calls its stop step; the handlers of `handlers/sessions/` answer the messages.
 */
@Module({
    imports: [
        SvtWpAgentNextKafkaModule,
        SvtWpAgentNextStateModule,
        SvtWpAgentNextDbModule,
        SvtWpAgentNextUsersModule,
        SvtWpAgentNextCommandPipelineModule,
    ],
    providers: [SvtWpAgentNextSessions],
    exports: [SvtWpAgentNextSessions],
})
export class SvtWpAgentNextSessionsModule {
}
