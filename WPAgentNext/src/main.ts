import { Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { NestFactory } from '@nestjs/core'

import { AppModule, SvtWpAgentNextLifecycle } from './app'
import { getSvtWpAgentNextLogLevels, SvtWpAgentNextConfig } from './config'


// An unhandled rejection ends a Node 22 process. Nothing may stop the agent (A15): it is logged.
process.on('unhandledRejection', (reason: unknown) => {
    Logger.error('An unhandled rejection', reason instanceof Error ? reason.stack : String(reason), 'SvtWpAgentNext')
})

async function bootstrap() {
    // The log levels are needed before the ConfigModule has validated the environment, hence the raw read; the
    // validated value is applied again once the application exists. A wrong variable ends the start here.
    const app = await NestFactory.create(AppModule, {
        logger: getSvtWpAgentNextLogLevels(process.env.SVT_WP_AGENT_NEXT_LOGGER_TERM_VERBOSITY),
    })
    const configService = app.get(ConfigService<SvtWpAgentNextConfig, true>)
    app.useLogger(configService.get('logLevels', { infer: true }))
    app.enableShutdownHooks()

    // The handlers are registered by the dispatcher's module-init hook, before the consumer of requests starts.
    await app.init()
    await app.get(SvtWpAgentNextLifecycle).start()

    const httpPort = configService.get('httpPort', { infer: true })
    await app.listen(httpPort)
    const machineName = configService.get('machineName', { infer: true })
    const version = configService.get('version', { infer: true })
    Logger.log(`🚀 SvtWpAgentNext ${version} of ${machineName} is running on: http://localhost:${httpPort} (GET /health)`)
}

bootstrap().catch((error: unknown) => {
    Logger.error('SvtWpAgentNext failed to start', error instanceof Error ? error.stack : String(error))
    process.exit(1)
})
