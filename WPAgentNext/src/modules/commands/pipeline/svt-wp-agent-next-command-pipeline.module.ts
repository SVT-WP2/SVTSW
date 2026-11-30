import { Module } from '@nestjs/common'

import { SvtWpAgentNextDbModule } from '../../db'
import { SvtWpAgentNextKafkaModule } from '../../kafka'
import { SvtWpAgentNextStateModule } from '../../state'
import { SvtWpAgentNextToolModule } from '../../tool'
import { SvtWpAgentNextUsersModule } from '../../users'

import { SvtWpAgentNextCommandPipeline } from './svt-wp-agent-next-command-pipeline.service'
import { SVT_WP_AGENT_NEXT_COMMAND_DEFAULT_SETTINGS, SVT_WP_AGENT_NEXT_COMMAND_SETTINGS } from './svt-wp-agent-next-command-settings'
import { SvtWpAgentNextOperationSlot } from './svt-wp-agent-next-operation-slot.service'
import { SvtWpAgentNextOwnReads } from './svt-wp-agent-next-own-reads.service'
import { SvtWpAgentNextRequirements } from './svt-wp-agent-next-requirements.service'


/**
 * The run of the commands (#430): the operation slot, the requirement checks, the reads of the agent's own and the
 * pipeline of `ExecuteCommand`. The slot and the checks are exported for the session and setup messages (#432, #433).
 * The mock agent does not use it: it answers `ExecuteCommand` itself.
 */
@Module({
    imports: [
        SvtWpAgentNextKafkaModule,
        SvtWpAgentNextStateModule,
        SvtWpAgentNextDbModule,
        SvtWpAgentNextToolModule,
        SvtWpAgentNextUsersModule,
    ],
    providers: [
        { provide: SVT_WP_AGENT_NEXT_COMMAND_SETTINGS, useValue: SVT_WP_AGENT_NEXT_COMMAND_DEFAULT_SETTINGS },
        SvtWpAgentNextOperationSlot,
        SvtWpAgentNextRequirements,
        SvtWpAgentNextOwnReads,
        SvtWpAgentNextCommandPipeline,
    ],
    exports: [SvtWpAgentNextOperationSlot, SvtWpAgentNextRequirements, SvtWpAgentNextOwnReads, SvtWpAgentNextCommandPipeline],
})
export class SvtWpAgentNextCommandPipelineModule {
}
