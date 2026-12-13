import { Module } from '@nestjs/common'

import { SvtTestProcessingAgentStateModule } from '../state'
import { SvtTestProcessingAgentToolModule } from '../tool'

import { SvtTestProcessingAgentTools } from './svt-test-processing-agent-tools.service'


/** The tools of this instance: their `describe`, and `tools` of the state. */
@Module({
    imports: [SvtTestProcessingAgentStateModule, SvtTestProcessingAgentToolModule],
    providers: [SvtTestProcessingAgentTools],
    exports: [SvtTestProcessingAgentTools],
})
export class SvtTestProcessingAgentToolsModule {
}
