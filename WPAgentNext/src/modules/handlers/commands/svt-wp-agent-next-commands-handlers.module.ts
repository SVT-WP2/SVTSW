import { Module } from '@nestjs/common'

import { SvtWpAgentNextToolModule } from '../../tool'

import { SvtWpAgentNextCommandsHandlers } from './svt-wp-agent-next-commands.handlers'


/** `GetCommands` of the agent (#429). The mock answers it with its own handler. */
@Module({
    imports: [SvtWpAgentNextToolModule],
    providers: [SvtWpAgentNextCommandsHandlers],
})
export class SvtWpAgentNextCommandsHandlersModule {
}
