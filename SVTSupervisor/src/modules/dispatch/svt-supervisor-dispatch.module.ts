import { Module } from '@nestjs/common'
import { DiscoveryModule } from '@nestjs/core'

import { SvtSupervisorDispatcher } from './svt-supervisor-dispatcher.service'


/** The dispatcher. It finds the handlers by their decorator, so it imports none of them. */
@Module({
    imports: [DiscoveryModule],
    providers: [SvtSupervisorDispatcher],
    exports: [SvtSupervisorDispatcher],
})
export class SvtSupervisorDispatchModule {
}
