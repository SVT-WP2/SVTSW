import { Module } from '@nestjs/common'

import { SvtSupervisorStateModule } from '../../state'

import { SvtSupervisorStateHandlers } from './svt-supervisor-state.handlers'


/** `GetState`. */
@Module({
    imports: [SvtSupervisorStateModule],
    providers: [SvtSupervisorStateHandlers],
})
export class SvtSupervisorStateHandlersModule {
}
