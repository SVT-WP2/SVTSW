import { Module } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'

// The file, not the barrel `../../app`: the barrel also exports the agent's `AppModule`, and importing that file runs the
// agent's `ConfigModule.forRoot` (it reads and checks the environment of the agent) in the mock too.
import { SvtWpAgentNextLifecycle } from '../../app/svt-wp-agent-next-lifecycle.service'
import { SvtWpAgentNextDispatchModule } from '../dispatch'
import { SvtWpAgentNextHandlersModule } from '../handlers'
import { SvtWpAgentNextHealthModule } from '../health'
import { SvtWpAgentNextKafkaModule } from '../kafka'
import { SvtWpAgentNextStateModule } from '../state'

import { getSvtWpAgentNextMockConfigFactory, validateSvtWpAgentNextMockEnv } from './svt-wp-agent-next-mock-config'
import { SvtWpAgentNextMockModule } from './svt-wp-agent-next-mock.module'


/**
 * The application of the mock (`main.mock.ts`): the Kafka layer, the dispatcher, the state and its publisher, `GetState`
 * and the health check of #428 as they are, the start and the stop of #428 (`SvtWpAgentNextLifecycle`), and the mock in
 * place of the DB module and of the agent's later modules. The configuration is the agent's with the mock's three
 * variables.
 *
 * A file of its own: `ConfigModule.forRoot` reads and checks the environment as soon as this file is imported.
 */
@Module({
    imports: [
        ConfigModule.forRoot({
            isGlobal: true,
            // As the agent: `.env.<NODE_ENV>` of the working directory (WPAgentNext/); the environment wins over it.
            envFilePath: `.env.${process.env.NODE_ENV ?? 'development'}`,
            load: [getSvtWpAgentNextMockConfigFactory()],
            validate: validateSvtWpAgentNextMockEnv,
        }),
        SvtWpAgentNextDispatchModule,
        SvtWpAgentNextKafkaModule,
        SvtWpAgentNextStateModule,
        SvtWpAgentNextHandlersModule,
        SvtWpAgentNextHealthModule,
        SvtWpAgentNextMockModule,
    ],
    providers: [SvtWpAgentNextLifecycle],
})
export class SvtWpAgentNextMockAppModule {
}
