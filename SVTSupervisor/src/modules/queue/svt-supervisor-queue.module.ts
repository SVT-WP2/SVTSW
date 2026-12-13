import { Module } from '@nestjs/common'

import { SvtSupervisorAgentsModule } from '../agents'
import { SvtSupervisorDbModule } from '../db'
import { SvtSupervisorStateModule } from '../state'

import { SvtSupervisorQueue } from './svt-supervisor-queue.service'


/** The queue of the tests, read from the DB agent (`GetSvtTestQueue`); `db` and `queue` of the state. */
@Module({
    imports: [SvtSupervisorAgentsModule, SvtSupervisorDbModule, SvtSupervisorStateModule],
    providers: [SvtSupervisorQueue],
    exports: [SvtSupervisorQueue],
})
export class SvtSupervisorQueueModule {
}
