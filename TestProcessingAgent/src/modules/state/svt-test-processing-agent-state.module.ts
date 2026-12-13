import { Module } from '@nestjs/common'

import { SvtTestProcessingAgentKafkaModule } from '../kafka'

import { SvtTestProcessingAgentStatePublisher } from './svt-test-processing-agent-state-publisher.service'
import { SvtTestProcessingAgentStateService } from './svt-test-processing-agent-state.service'


/** The state document and its publisher. */
@Module({
    imports: [SvtTestProcessingAgentKafkaModule],
    providers: [SvtTestProcessingAgentStateService, SvtTestProcessingAgentStatePublisher],
    exports: [SvtTestProcessingAgentStateService, SvtTestProcessingAgentStatePublisher],
})
export class SvtTestProcessingAgentStateModule {
}
