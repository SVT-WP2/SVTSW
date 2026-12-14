import { Module } from '@nestjs/common'

import { SvtSupervisorKafkaModule } from '../kafka'

import { SvtSupervisorStatePublisher } from './svt-supervisor-state-publisher.service'
import { SvtSupervisorStateService } from './svt-supervisor-state.service'


/** The state document and its publisher. */
@Module({
    imports: [SvtSupervisorKafkaModule],
    providers: [SvtSupervisorStateService, SvtSupervisorStatePublisher],
    exports: [SvtSupervisorStateService, SvtSupervisorStatePublisher],
})
export class SvtSupervisorStateModule {
}
