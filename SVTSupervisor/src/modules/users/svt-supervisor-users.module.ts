import { Module } from '@nestjs/common'

import { SvtSupervisorDbModule } from '../db'

import { SvtSupervisorUsers } from './svt-supervisor-users.service'


/** The users of the requests, read through the DB agent. */
@Module({
    imports: [SvtSupervisorDbModule],
    providers: [SvtSupervisorUsers],
    exports: [SvtSupervisorUsers],
})
export class SvtSupervisorUsersModule {
}
