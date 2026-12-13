import { Module } from '@nestjs/common'

import { SvtSupervisorUsersModule } from '../users'

import { SvtSupervisorAccess } from './svt-supervisor-access.service'


/** Who may send a message: the user of the header and its role (`require(context, minimumRole)`). */
@Module({
    imports: [SvtSupervisorUsersModule],
    providers: [SvtSupervisorAccess],
    exports: [SvtSupervisorAccess],
})
export class SvtSupervisorAccessModule {
}
