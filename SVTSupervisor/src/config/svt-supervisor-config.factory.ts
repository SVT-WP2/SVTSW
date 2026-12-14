import { LogLevel } from '@nestjs/common'
import { ConfigFactory } from '@nestjs/config'
import { plainToInstance } from 'class-transformer'
import { validateSync, ValidationError } from 'class-validator'

import {
    SVT_SUPERVISOR_DEFAULT_DB_TIMEOUT_MS,
    SVT_SUPERVISOR_DEFAULT_HTTP_PORT,
    SVT_SUPERVISOR_DEFAULT_QUEUE_READ_MS,
    SVT_SUPERVISOR_DEFAULT_STATE_INTERVAL_MS,
    SvtSupervisorConfig,
} from './svt-supervisor-config.models'
import { SvtSupervisorEnvVars, SvtSupervisorLoggerVerbosity } from './svt-supervisor-env.models'


const LOG_LEVELS_BY_VERBOSITY: Record<SvtSupervisorLoggerVerbosity, LogLevel[]> = {
    [SvtSupervisorLoggerVerbosity.PRODUCTION]: ['error', 'warn'],
    [SvtSupervisorLoggerVerbosity.STANDARD]: ['error', 'warn', 'log'],
    [SvtSupervisorLoggerVerbosity.VERBOSE]: ['error', 'warn', 'log', 'verbose'],
    [SvtSupervisorLoggerVerbosity.DEBUG]: ['error', 'warn', 'log', 'verbose', 'debug'],
}

/**
 * Nest log levels for a verbosity. A missing or unknown value falls back to `STANDARD`, so the logger can be configured
 * from the raw environment before it has been validated.
 */
export function getSvtSupervisorLogLevels(verbosity: string | undefined): LogLevel[] {
    const level = isLoggerVerbosity(verbosity) ? verbosity : SvtSupervisorLoggerVerbosity.STANDARD
    return [...LOG_LEVELS_BY_VERBOSITY[level]]
}

/**
 * Parses and validates a raw environment (`process.env` or a test double). Throws one `Error` whose message lists every
 * wrong variable.
 */
export function parseSvtSupervisorEnv(source: Record<string, unknown>): SvtSupervisorEnvVars {
    const env = plainToInstance(SvtSupervisorEnvVars, source)
    const errors = validateSync(env, { forbidUnknownValues: false })
    if (errors.length) {
        throw new Error(`Invalid svt-supervisor environment:\n${errors.map(formatValidationError).join('\n')}`)
    }
    return env
}

/**
 * `validate` hook of `ConfigModule.forRoot`: ends the start on a wrong environment and otherwise returns it unchanged
 * (the ConfigModule copies the result into `process.env`).
 */
export function validateSvtSupervisorEnv(source: Record<string, unknown>): Record<string, unknown> {
    parseSvtSupervisorEnv(source)
    return source
}

/** The typed configuration for a raw environment. Throws like {@link parseSvtSupervisorEnv}. */
export function createSvtSupervisorConfig(source: Record<string, unknown>): SvtSupervisorConfig {
    const env = parseSvtSupervisorEnv(source)
    return {
        httpPort: env.SVT_SUPERVISOR_HTTP_PORT ?? SVT_SUPERVISOR_DEFAULT_HTTP_PORT,
        stateIntervalMs: env.SVT_SUPERVISOR_STATE_INTERVAL_MS ?? SVT_SUPERVISOR_DEFAULT_STATE_INTERVAL_MS,
        dbTimeoutMs: env.SVT_SUPERVISOR_DB_TIMEOUT_MS ?? SVT_SUPERVISOR_DEFAULT_DB_TIMEOUT_MS,
        queueReadMs: env.SVT_SUPERVISOR_QUEUE_READ_MS ?? SVT_SUPERVISOR_DEFAULT_QUEUE_READ_MS,
        logLevels: getSvtSupervisorLogLevels(env.SVT_SUPERVISOR_LOGGER_TERM_VERBOSITY),
        kafka: {
            brokers: [env.SVT_SUPERVISOR_KAFKA_BROKER],
        },
        version: versionOf(source),
    }
}

/** `load` entry of `ConfigModule.forRoot`: the typed configuration built from `process.env`. */
export function getSvtSupervisorConfigFactory(): ConfigFactory<SvtSupervisorConfig> {
    return () => createSvtSupervisorConfig(process.env)
}

function versionOf(source: Record<string, unknown>): string {
    for (const key of ['APP_VERSION', 'npm_package_version']) {
        const value = source[key]
        if (typeof value === 'string' && value.trim() !== '') {
            return value.trim()
        }
    }
    return 'local'
}

function isLoggerVerbosity(value: string | undefined): value is SvtSupervisorLoggerVerbosity {
    return value !== undefined && (Object.values(SvtSupervisorLoggerVerbosity) as string[]).includes(value)
}

function formatValidationError(error: ValidationError): string {
    const constraints = Object.values(error.constraints ?? {}).join('; ')
    return `  - ${error.property}: ${constraints || 'invalid value'}`
}
