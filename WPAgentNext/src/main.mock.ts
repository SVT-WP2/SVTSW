import { Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { NestFactory } from '@nestjs/core'

// The file, not the barrel `./app`, whose `AppModule` would run the agent's `ConfigModule.forRoot` in the mock.
import { SvtWpAgentNextLifecycle } from './app/svt-wp-agent-next-lifecycle.service'
import { getSvtWpAgentNextLogLevels } from './config'
import { SvtWpAgentNextMockAppModule, SvtWpAgentNextMockConfig } from './modules/mock'


// The second entry point of the app (A22, #441): the mock agent. `main.ts` (the agent) does not change with it.

// As the agent: an unhandled rejection is logged, never the end of the process.
process.on('unhandledRejection', (reason: unknown) => {
    Logger.error('An unhandled rejection', reason instanceof Error ? reason.stack : String(reason), 'SvtWpAgentNextMock')
})

async function bootstrap() {
    const app = await NestFactory.create(SvtWpAgentNextMockAppModule, {
        logger: getSvtWpAgentNextLogLevels(process.env.SVT_WP_AGENT_NEXT_LOGGER_TERM_VERBOSITY),
    })
    const configService = app.get(ConfigService<SvtWpAgentNextMockConfig, true>)
    app.useLogger(configService.get('logLevels', { infer: true }))
    app.enableShutdownHooks()

    await app.init()
    const machineName = configService.get('machineName', { infer: true })
    // One line, at the level that every verbosity shows: this process is not the agent.
    Logger.warn(
        `This is the MOCK of WPAgentNext for ${machineName}, not the agent: a simulated machine, with its sessions, setup and users in `
        + 'memory; no tool, no DB agent, no prober',
        'SvtWpAgentNextMock',
    )
    await app.get(SvtWpAgentNextLifecycle).start()

    const httpPort = configService.get('httpPort', { infer: true })
    await app.listen(httpPort)
    const version = configService.get('version', { infer: true })
    Logger.log(`🚀 SvtWpAgentNext MOCK ${version} of ${machineName} is running on: http://localhost:${httpPort} (GET /health)`)
}

bootstrap().catch((error: unknown) => {
    Logger.error('The mock of SvtWpAgentNext failed to start', error instanceof Error ? error.stack : String(error))
    process.exit(1)
})
