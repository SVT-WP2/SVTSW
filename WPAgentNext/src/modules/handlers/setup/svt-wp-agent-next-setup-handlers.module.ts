import { Module } from '@nestjs/common'

import { SvtWpAgentNextSetupModule } from '../../setup'

import { SvtWpAgentNextSetupHandlers } from './svt-wp-agent-next-setup.handlers'


/** `SetLoadedWafer` and `SetInstalledProbeCard` of the agent (#433). The mock answers them with its own handlers. */
@Module({
    imports: [SvtWpAgentNextSetupModule],
    providers: [SvtWpAgentNextSetupHandlers],
})
export class SvtWpAgentNextSetupHandlersModule {
}
