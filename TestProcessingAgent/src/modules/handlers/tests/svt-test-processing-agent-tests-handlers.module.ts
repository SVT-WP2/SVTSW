import { Module } from '@nestjs/common'

import { SvtTestProcessingAgentAccessModule } from '../../access'
import { SvtTestProcessingAgentRunModule } from '../../run'

import { SvtTestProcessingAgentTestsHandlers } from './svt-test-processing-agent-tests.handlers'


/** `StartTest` and `AbortTest`. */
@Module({
    imports: [SvtTestProcessingAgentAccessModule, SvtTestProcessingAgentRunModule],
    providers: [SvtTestProcessingAgentTestsHandlers],
})
export class SvtTestProcessingAgentTestsHandlersModule {
}
