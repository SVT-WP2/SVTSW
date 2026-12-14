import { Module } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'

import { getSvtSupervisorConfigFactory, validateSvtSupervisorEnv } from '../config'
import { SvtSupervisorAccessModule } from '../modules/access'
import { SvtSupervisorAgentsModule } from '../modules/agents'
import { SvtSupervisorDbModule } from '../modules/db'
import { SvtSupervisorDispatchModule } from '../modules/dispatch'
import { SvtSupervisorHandlersModule } from '../modules/handlers'
import { SvtSupervisorHealthModule } from '../modules/health'
import { SvtSupervisorKafkaModule } from '../modules/kafka'
import { SvtSupervisorQueueModule } from '../modules/queue'
import { SvtSupervisorSetupsModule } from '../modules/setups'
import { SvtSupervisorStateModule } from '../modules/state'

import { SvtSupervisorLifecycle } from './svt-supervisor-lifecycle.service'


@Module({
    imports: [
        ConfigModule.forRoot({
            isGlobal: true,
            // Resolved against the working directory: `npm start` and `node dist/main.js` run from SVTSupervisor/, where
            // the committed `.env.<NODE_ENV>` files are. A container gets its variables from the environment.
            envFilePath: `.env.${process.env.NODE_ENV ?? 'development'}`,
            load: [getSvtSupervisorConfigFactory()],
            validate: validateSvtSupervisorEnv,
        }),
        SvtSupervisorDispatchModule,
        SvtSupervisorKafkaModule,
        SvtSupervisorStateModule,
        SvtSupervisorDbModule,
        // The access service of the handlers that need a user (RunTests, CancelTests).
        SvtSupervisorAccessModule,
        // The agents of the test setups, watched in every instance, and the client that sends them StartTest and AbortTest;
        // the lifecycle starts and stops them.
        SvtSupervisorAgentsModule,
        // The queue in the DB and the loops of the setups: they work only while the instance is active.
        SvtSupervisorQueueModule,
        SvtSupervisorSetupsModule,
        SvtSupervisorHandlersModule,
        SvtSupervisorHealthModule,
    ],
    providers: [SvtSupervisorLifecycle],
})
export class AppModule {
}
