import { Module } from '@nestjs/common'

import { SvtWpAgentNextFunctionsModule } from '../../functions'

import { SvtWpAgentNextFunctionsHandlers } from './svt-wp-agent-next-functions.handlers'


/** The functions of the agent (#462). The mock answers them with its own handlers. */
@Module({
    imports: [SvtWpAgentNextFunctionsModule],
    providers: [SvtWpAgentNextFunctionsHandlers],
})
export class SvtWpAgentNextFunctionsHandlersModule {
}
