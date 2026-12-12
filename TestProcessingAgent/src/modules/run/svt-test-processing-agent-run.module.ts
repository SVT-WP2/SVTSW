import { Module } from '@nestjs/common'

import { SvtTestProcessingAgentDbModule } from '../db'
import { SvtTestProcessingAgentKafkaModule } from '../kafka'
import { SvtTestProcessingAgentStateModule } from '../state'
import { SvtTestProcessingAgentToolModule } from '../tool'
import { SvtTestProcessingAgentToolsModule } from '../tools'

import { SvtTestProcessingAgentRuns } from './svt-test-processing-agent-runs.service'


/** The run of the tests of the setup: the slot, `StartTest` and `AbortTest` after their first checks, the tool of a test, its record. */
@Module({
    imports: [
        SvtTestProcessingAgentStateModule,
        SvtTestProcessingAgentDbModule,
        SvtTestProcessingAgentKafkaModule,
        SvtTestProcessingAgentToolModule,
        SvtTestProcessingAgentToolsModule,
    ],
    providers: [SvtTestProcessingAgentRuns],
    exports: [SvtTestProcessingAgentRuns],
})
export class SvtTestProcessingAgentRunModule {
}
