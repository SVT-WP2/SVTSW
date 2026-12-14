import { Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { NestFactory } from '@nestjs/core'

import { AppModule, SvtSupervisorLifecycle } from './app'
import { getSvtSupervisorLogLevels, SvtSupervisorConfig } from './config'


// An unhandled rejection ends a Node 22 process. Nothing may stop the Supervisor (as A15 of WPAgentNext): it is logged.
process.on('unhandledRejection', (reason: unknown) => {
    Logger.error('An unhandled rejection', reason instanceof Error ? reason.stack : String(reason), 'SvtSupervisor')
})

async function bootstrap() {
    // The log levels are needed before the ConfigModule has validated the environment, hence the raw read; the
    // validated value is applied again once the application exists. A wrong variable ends the start here.
    const app = await NestFactory.create(AppModule, {
        logger: getSvtSupervisorLogLevels(process.env.SVT_SUPERVISOR_LOGGER_TERM_VERBOSITY),
    })
    const configService = app.get(ConfigService<SvtSupervisorConfig, true>)
    app.useLogger(configService.get('logLevels', { infer: true }))
    app.enableShutdownHooks()

    // The handlers are registered by the dispatcher's module-init hook, before the consumer of requests starts.
    await app.init()
    await app.get(SvtSupervisorLifecycle).start()

    const httpPort = configService.get('httpPort', { infer: true })
    await app.listen(httpPort)
    const version = configService.get('version', { infer: true })
    Logger.log(`SvtSupervisor ${version} is running on: http://localhost:${httpPort} (GET /health)`)
}

bootstrap().catch((error: unknown) => {
    Logger.error('SvtSupervisor failed to start', error instanceof Error ? error.stack : String(error))
    process.exit(1)
})
