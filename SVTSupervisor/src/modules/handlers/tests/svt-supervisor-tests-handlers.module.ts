import { Module } from '@nestjs/common'

import { SvtSupervisorAccessModule } from '../../access'
import { SvtSupervisorAgentsModule } from '../../agents'
import { SvtSupervisorDbModule } from '../../db'
import { SvtSupervisorSetupsModule } from '../../setups'

import { SvtSupervisorTestsHandlers } from './svt-supervisor-tests.handlers'


/** `RunTests` and `CancelTests`. */
@Module({
    imports: [SvtSupervisorAccessModule, SvtSupervisorAgentsModule, SvtSupervisorDbModule, SvtSupervisorSetupsModule],
    providers: [SvtSupervisorTestsHandlers],
})
export class SvtSupervisorTestsHandlersModule {
}
