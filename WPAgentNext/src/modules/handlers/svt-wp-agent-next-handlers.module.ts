import { Module } from '@nestjs/common'

import { SvtWpAgentNextStateModule } from '../state'

import { SvtWpAgentNextStateHandlers } from './state'


/**
 * One provider per group of messages, each marked with `@SvtWpAgentNextHandlers()`; the dispatcher finds them. A ticket
 * that makes the agent answer a message adds its group here (#429 `GetCommands`, #430 `ExecuteCommand`, #432 the
 * sessions, #433 the setup).
 */
@Module({
    imports: [SvtWpAgentNextStateModule],
    providers: [SvtWpAgentNextStateHandlers],
})
export class SvtWpAgentNextHandlersModule {
}
