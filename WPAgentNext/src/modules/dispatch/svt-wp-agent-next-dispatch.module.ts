import { Module } from '@nestjs/common'
import { DiscoveryModule } from '@nestjs/core'

import { SvtWpAgentNextDispatcher } from './svt-wp-agent-next-dispatcher.service'


/** The dispatcher. It finds the handlers by their decorator, so it imports none of them. */
@Module({
    imports: [DiscoveryModule],
    providers: [SvtWpAgentNextDispatcher],
    exports: [SvtWpAgentNextDispatcher],
})
export class SvtWpAgentNextDispatchModule {
}
