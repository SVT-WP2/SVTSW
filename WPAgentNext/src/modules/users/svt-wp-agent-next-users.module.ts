import { Module } from '@nestjs/common'

import { SvtWpAgentNextDbModule } from '../db'

import { SvtWpAgentNextUsers } from './svt-wp-agent-next-users.service'


/** The users of the requests, read through the DB agent (A9). */
@Module({
    imports: [SvtWpAgentNextDbModule],
    providers: [SvtWpAgentNextUsers],
    exports: [SvtWpAgentNextUsers],
})
export class SvtWpAgentNextUsersModule {
}
