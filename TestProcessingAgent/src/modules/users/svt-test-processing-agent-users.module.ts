import { Module } from '@nestjs/common'

import { SvtTestProcessingAgentDbModule } from '../db'

import { SvtTestProcessingAgentUsers } from './svt-test-processing-agent-users.service'


/** The users of the requests, read through the DB agent. */
@Module({
    imports: [SvtTestProcessingAgentDbModule],
    providers: [SvtTestProcessingAgentUsers],
    exports: [SvtTestProcessingAgentUsers],
})
export class SvtTestProcessingAgentUsersModule {
}
