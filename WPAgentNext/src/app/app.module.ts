import { Module } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'

import { getSvtWpAgentNextConfigFactory, validateSvtWpAgentNextEnv } from '../config'
import { SvtWpAgentNextDbModule } from '../modules/db'
import { SvtWpAgentNextDispatchModule } from '../modules/dispatch'
import { SvtWpAgentNextHandlersModule } from '../modules/handlers'
import { SvtWpAgentNextHealthModule } from '../modules/health'
import { SvtWpAgentNextKafkaModule } from '../modules/kafka'
import { SvtWpAgentNextOldAgentModule } from '../modules/old-agent'
import { SvtWpAgentNextSessionsModule } from '../modules/sessions'
import { SvtWpAgentNextStateModule } from '../modules/state'
import { SvtWpAgentNextToolModule } from '../modules/tool'

import { SvtWpAgentNextLifecycle } from './svt-wp-agent-next-lifecycle.service'


@Module({
    imports: [
        ConfigModule.forRoot({
            isGlobal: true,
            // Resolved against the working directory: `npm start` and `node dist/main.js` run from WPAgentNext/, where
            // the committed `.env.<NODE_ENV>` files are. A container gets its variables from the environment.
            envFilePath: `.env.${process.env.NODE_ENV ?? 'development'}`,
            load: [getSvtWpAgentNextConfigFactory()],
            validate: validateSvtWpAgentNextEnv,
        }),
        SvtWpAgentNextDispatchModule,
        SvtWpAgentNextKafkaModule,
        SvtWpAgentNextStateModule,
        SvtWpAgentNextDbModule,
        SvtWpAgentNextToolModule,
        SvtWpAgentNextHandlersModule,
        SvtWpAgentNextOldAgentModule,
        SvtWpAgentNextSessionsModule,
        SvtWpAgentNextHealthModule,
    ],
    providers: [SvtWpAgentNextLifecycle],
})
export class AppModule {
}
