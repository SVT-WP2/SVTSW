import { Module } from '@nestjs/common'

import { SvtWpAgentNextSessionsModule } from '../../sessions'

import { SvtWpAgentNextSessionsHandlers } from './svt-wp-agent-next-sessions.handlers'


/** `OpenSession`, `CloseSession` and `TakeOverSession` of the agent (#432). The mock answers them with its own handlers. */
@Module({
    imports: [SvtWpAgentNextSessionsModule],
    providers: [SvtWpAgentNextSessionsHandlers],
})
export class SvtWpAgentNextSessionsHandlersModule {
}
