import { Module } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'

import { getSvtTestProcessingAgentConfigFactory, validateSvtTestProcessingAgentEnv } from '../config'
import { SvtTestProcessingAgentAccessModule } from '../modules/access'
import { SvtTestProcessingAgentDbModule } from '../modules/db'
import { SvtTestProcessingAgentDispatchModule } from '../modules/dispatch'
import { SvtTestProcessingAgentHandlersModule } from '../modules/handlers'
import { SvtTestProcessingAgentHealthModule } from '../modules/health'
import { SvtTestProcessingAgentKafkaModule } from '../modules/kafka'
import { SvtTestProcessingAgentRunModule } from '../modules/run'
import { SvtTestProcessingAgentStateModule } from '../modules/state'
import { SvtTestProcessingAgentToolsModule } from '../modules/tools'

import { SvtTestProcessingAgentLifecycle } from './svt-test-processing-agent-lifecycle.service'


@Module({
    imports: [
        ConfigModule.forRoot({
            isGlobal: true,
            // Resolved against the working directory: `npm start` and `node dist/main.js` run from TestProcessingAgent/,
            // where the committed `.env.<NODE_ENV>` files are. A container gets its variables from the environment.
            envFilePath: `.env.${process.env.NODE_ENV ?? 'development'}`,
            load: [getSvtTestProcessingAgentConfigFactory()],
            validate: validateSvtTestProcessingAgentEnv,
        }),
        SvtTestProcessingAgentDispatchModule,
        SvtTestProcessingAgentKafkaModule,
        SvtTestProcessingAgentStateModule,
        SvtTestProcessingAgentDbModule,
        // The access service of the handlers that need a user (StartTest, AbortTest).
        SvtTestProcessingAgentAccessModule,
        // The tools of the instance and the run of a test (#475); the lifecycle starts and stops them.
        SvtTestProcessingAgentToolsModule,
        SvtTestProcessingAgentRunModule,
        SvtTestProcessingAgentHandlersModule,
        SvtTestProcessingAgentHealthModule,
    ],
    providers: [SvtTestProcessingAgentLifecycle],
})
export class AppModule {
}
