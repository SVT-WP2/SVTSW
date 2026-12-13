import { Module } from '@nestjs/common'
import { DiscoveryModule } from '@nestjs/core'

import { SvtTestProcessingAgentDispatcher } from './svt-test-processing-agent-dispatcher.service'


/** The dispatcher. It finds the handlers by their decorator, so it imports none of them. */
@Module({
    imports: [DiscoveryModule],
    providers: [SvtTestProcessingAgentDispatcher],
    exports: [SvtTestProcessingAgentDispatcher],
})
export class SvtTestProcessingAgentDispatchModule {
}
