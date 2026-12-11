import { Module } from '@nestjs/common'

import { SvtWpAgentNextCommandsHandlersModule } from './commands'
import { SvtWpAgentNextFunctionsHandlersModule } from './functions'
import { SvtWpAgentNextSessionsHandlersModule } from './sessions'
import { SvtWpAgentNextSetupHandlersModule } from './setup'
import { SvtWpAgentNextStateHandlersModule } from './state'


/**
 * The handlers of the agent: one module per group of messages, each provider marked with `@SvtWpAgentNextHandlers()`;
 * the dispatcher finds them. A ticket that makes the agent answer a message adds its group here (#430 `ExecuteCommand`,
 * #432 the sessions, #433 the setup, #462 the functions). The mock imports `SvtWpAgentNextStateHandlersModule` only: it
 * answers the other messages itself.
 */
@Module({
    imports: [
        SvtWpAgentNextStateHandlersModule,
        SvtWpAgentNextCommandsHandlersModule,
        SvtWpAgentNextSessionsHandlersModule,
        SvtWpAgentNextSetupHandlersModule,
        SvtWpAgentNextFunctionsHandlersModule,
    ],
})
export class SvtWpAgentNextHandlersModule {
}
