import { Module } from '@nestjs/common'
import { TerminusModule } from '@nestjs/terminus'

import { SvtWpAgentNextKafkaModule } from '../kafka'

import { SvtWpAgentNextHealthController } from './svt-wp-agent-next-health.controller'


@Module({
    imports: [TerminusModule, SvtWpAgentNextKafkaModule],
    controllers: [SvtWpAgentNextHealthController],
})
export class SvtWpAgentNextHealthModule {
}
