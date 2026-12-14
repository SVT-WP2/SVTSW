import { Module } from '@nestjs/common'

import { SvtSupervisorStateHandlersModule } from './state'
import { SvtSupervisorTestsHandlersModule } from './tests'


/**
 * The handlers of the Supervisor: one module per group of messages, each provider marked with `@SvtSupervisorHandlers()`;
 * the dispatcher finds them: `state/` (`GetState`), `tests/` (`RunTests`, `CancelTests`). A ticket that makes the
 * Supervisor answer a message adds its group here.
 */
@Module({
    imports: [
        SvtSupervisorStateHandlersModule,
        SvtSupervisorTestsHandlersModule,
    ],
})
export class SvtSupervisorHandlersModule {
}
