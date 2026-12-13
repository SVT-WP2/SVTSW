import { Module } from '@nestjs/common'

import { SvtTestProcessingAgentStateHandlersModule } from './state'
import { SvtTestProcessingAgentTestsHandlersModule } from './tests'


/**
 * The handlers of the agent: one module per group of messages, each provider marked with
 * `@SvtTestProcessingAgentHandlers()`; the dispatcher finds them: `state/` (`GetState`) and `tests/` (`StartTest`,
 * `AbortTest`, #475). A ticket that makes the agent answer a message adds its group here.
 */
@Module({
    imports: [
        SvtTestProcessingAgentStateHandlersModule,
        SvtTestProcessingAgentTestsHandlersModule,
    ],
})
export class SvtTestProcessingAgentHandlersModule {
}
