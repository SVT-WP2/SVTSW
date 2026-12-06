import { Module } from '@nestjs/common'

import { SvtWpAgentNextCommandPipelineModule } from '../../commands/pipeline'
import { SvtWpAgentNextToolModule } from '../../tool'

import { SvtWpAgentNextCommandsHandlers } from './svt-wp-agent-next-commands.handlers'


/** `GetCommands` (#429) and `ExecuteCommand` (#430) of the agent. The mock answers them with its own handlers. */
@Module({
    imports: [SvtWpAgentNextToolModule, SvtWpAgentNextCommandPipelineModule],
    providers: [SvtWpAgentNextCommandsHandlers],
})
export class SvtWpAgentNextCommandsHandlersModule {
}
