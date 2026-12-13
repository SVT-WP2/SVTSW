import { Module } from '@nestjs/common'

import { SvtSupervisorAgentsModule } from '../agents'
import { SvtSupervisorDbModule } from '../db'
import { SvtSupervisorKafkaModule } from '../kafka'
import { SvtSupervisorQueueModule } from '../queue'
import { SvtSupervisorStateModule } from '../state'

import { SvtSupervisorSetups } from './svt-supervisor-setups.service'


/** The loop of each test setup (only in the instance that works), and the `setups` of the state. */
@Module({
    imports: [
        SvtSupervisorAgentsModule,
        SvtSupervisorDbModule,
        SvtSupervisorKafkaModule,
        SvtSupervisorQueueModule,
        SvtSupervisorStateModule,
    ],
    providers: [SvtSupervisorSetups],
    exports: [SvtSupervisorSetups],
})
export class SvtSupervisorSetupsModule {
}
