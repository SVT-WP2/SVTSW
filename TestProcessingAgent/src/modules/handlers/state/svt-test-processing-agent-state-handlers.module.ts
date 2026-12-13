import { Module } from '@nestjs/common'

import { SvtTestProcessingAgentStateModule } from '../../state'

import { SvtTestProcessingAgentStateHandlers } from './svt-test-processing-agent-state.handlers'


/** `GetState`. */
@Module({
    imports: [SvtTestProcessingAgentStateModule],
    providers: [SvtTestProcessingAgentStateHandlers],
})
export class SvtTestProcessingAgentStateHandlersModule {
}
