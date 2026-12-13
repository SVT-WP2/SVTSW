import { Module } from '@nestjs/common'

import { SvtWpAgentNextCommandPipelineModule } from '../commands/pipeline'
import { SvtWpAgentNextDbModule } from '../db'
import { SvtWpAgentNextStateModule } from '../state'

import { SvtWpAgentNextFunctions } from './svt-wp-agent-next-functions.service'


/**
 * The functions of the agent (#462): `Connect`, `Disconnect`, the moves, `AlignLoadedWafer`, `MoveToDie` and `Contact`,
 * each its own message type, run by the pipeline of the commands (the second way in). The handlers of
 * `handlers/functions/` answer the messages. The mock agent answers them itself, by the same table and rules.
 */
@Module({
    imports: [SvtWpAgentNextStateModule, SvtWpAgentNextDbModule, SvtWpAgentNextCommandPipelineModule],
    providers: [SvtWpAgentNextFunctions],
    exports: [SvtWpAgentNextFunctions],
})
export class SvtWpAgentNextFunctionsModule {
}
