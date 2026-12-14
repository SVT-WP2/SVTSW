import { Module } from '@nestjs/common'
import { TerminusModule } from '@nestjs/terminus'

import { SvtSupervisorKafkaModule } from '../kafka'

import { SvtSupervisorHealthController } from './svt-supervisor-health.controller'


@Module({
    imports: [TerminusModule, SvtSupervisorKafkaModule],
    controllers: [SvtSupervisorHealthController],
})
export class SvtSupervisorHealthModule {
}
