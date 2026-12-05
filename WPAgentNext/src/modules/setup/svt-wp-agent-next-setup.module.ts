import { Module } from '@nestjs/common'

import { SvtWpAgentNextCommandPipelineModule } from '../commands/pipeline'
import { SvtWpAgentNextDbModule } from '../db'
import { SvtWpAgentNextKafkaModule } from '../kafka'
import { SvtWpAgentNextSessionsModule } from '../sessions'
import { SvtWpAgentNextStateModule } from '../state'

import { SvtWpAgentNextSetup } from './svt-wp-agent-next-setup.service'


/**
 * The setup of the machine (#433): `SetLoadedWafer` and `SetInstalledProbeCard`, which write the machine record through
 * the DB agent inside the session. The handlers of `handlers/setup/` answer the messages. The checks `waferLoaded` and
 * `aligned`, the orientations of `OpenProject` and `InitProbing` and the record of the alignments are part of the run of
 * the commands (`commands/pipeline`).
 */
@Module({
    imports: [
        SvtWpAgentNextKafkaModule,
        SvtWpAgentNextStateModule,
        SvtWpAgentNextDbModule,
        SvtWpAgentNextCommandPipelineModule,
        SvtWpAgentNextSessionsModule,
    ],
    providers: [SvtWpAgentNextSetup],
    exports: [SvtWpAgentNextSetup],
})
export class SvtWpAgentNextSetupModule {
}
