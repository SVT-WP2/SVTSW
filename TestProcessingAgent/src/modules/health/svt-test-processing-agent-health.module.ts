import { Module } from '@nestjs/common'
import { TerminusModule } from '@nestjs/terminus'

import { SvtTestProcessingAgentKafkaModule } from '../kafka'

import { SvtTestProcessingAgentHealthController } from './svt-test-processing-agent-health.controller'


@Module({
    imports: [TerminusModule, SvtTestProcessingAgentKafkaModule],
    controllers: [SvtTestProcessingAgentHealthController],
})
export class SvtTestProcessingAgentHealthModule {
}
