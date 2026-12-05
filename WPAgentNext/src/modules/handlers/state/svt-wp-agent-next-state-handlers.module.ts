import { Module } from '@nestjs/common'

import { SvtWpAgentNextStateModule } from '../../state'

import { SvtWpAgentNextStateHandlers } from './svt-wp-agent-next-state.handlers'


/** `GetState`: the same in the agent and in the mock. */
@Module({
    imports: [SvtWpAgentNextStateModule],
    providers: [SvtWpAgentNextStateHandlers],
})
export class SvtWpAgentNextStateHandlersModule {
}
