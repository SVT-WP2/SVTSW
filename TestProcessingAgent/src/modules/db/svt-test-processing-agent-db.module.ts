import { Module } from '@nestjs/common'

import { SvtTestProcessingAgentKafkaModule } from '../kafka'
import { SvtTestProcessingAgentStateModule } from '../state'

import { SvtTestProcessingAgentDbClient } from './svt-test-processing-agent-db-client'
import { SvtTestProcessingAgentKafkaDbClient } from './svt-test-processing-agent-kafka-db-client'
import { SvtTestProcessingAgentSetupReader } from './svt-test-processing-agent-setup-reader.service'


/** The client of the DB agent (the DI token `SvtTestProcessingAgentDbClient`) and the periodic read of the record of the setup. */
@Module({
    imports: [SvtTestProcessingAgentKafkaModule, SvtTestProcessingAgentStateModule],
    providers: [
        { provide: SvtTestProcessingAgentDbClient, useClass: SvtTestProcessingAgentKafkaDbClient },
        SvtTestProcessingAgentSetupReader,
    ],
    exports: [SvtTestProcessingAgentDbClient, SvtTestProcessingAgentSetupReader],
})
export class SvtTestProcessingAgentDbModule {
}
