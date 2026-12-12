import { Module } from '@nestjs/common'

import { SvtTestProcessingAgentUsersModule } from '../users'

import { SvtTestProcessingAgentAccess } from './svt-test-processing-agent-access.service'


/** Who may send a message: the user of the header and its role (`require(context, minimumRole)`). */
@Module({
    imports: [SvtTestProcessingAgentUsersModule],
    providers: [SvtTestProcessingAgentAccess],
    exports: [SvtTestProcessingAgentAccess],
})
export class SvtTestProcessingAgentAccessModule {
}
