import { LogLevel } from '@nestjs/common'
import { ConfigFactory } from '@nestjs/config'
import { plainToInstance } from 'class-transformer'
import { validateSync, ValidationError } from 'class-validator'

import {
    SVT_WP_AGENT_NEXT_DEFAULT_DB_TIMEOUT_MS,
    SVT_WP_AGENT_NEXT_DEFAULT_HTTP_PORT,
    SVT_WP_AGENT_NEXT_DEFAULT_MACHINE_READ_MS,
    SVT_WP_AGENT_NEXT_DEFAULT_STATE_INTERVAL_MS,
    SVT_WP_AGENT_NEXT_DEFAULT_TOOL_LOG_LEVEL,
    SvtWpAgentNextConfig,
} from './svt-wp-agent-next-config.models'
import { SvtWpAgentNextEnvVars, SvtWpAgentNextLoggerVerbosity } from './svt-wp-agent-next-env.models'
import { svtWpAgentNextToolCommandWords } from './svt-wp-agent-next-tool-command'


const LOG_LEVELS_BY_VERBOSITY: Record<SvtWpAgentNextLoggerVerbosity, LogLevel[]> = {
    [SvtWpAgentNextLoggerVerbosity.PRODUCTION]: ['error', 'warn'],
    [SvtWpAgentNextLoggerVerbosity.STANDARD]: ['error', 'warn', 'log'],
    [SvtWpAgentNextLoggerVerbosity.VERBOSE]: ['error', 'warn', 'log', 'verbose'],
    [SvtWpAgentNextLoggerVerbosity.DEBUG]: ['error', 'warn', 'log', 'verbose', 'debug'],
}

/**
 * Nest log levels for a verbosity. A missing or unknown value falls back to `STANDARD`, so the logger can be configured
 * from the raw environment before it has been validated.
 */
export function getSvtWpAgentNextLogLevels(verbosity: string | undefined): LogLevel[] {
    const level = isLoggerVerbosity(verbosity) ? verbosity : SvtWpAgentNextLoggerVerbosity.STANDARD
    return [...LOG_LEVELS_BY_VERBOSITY[level]]
}

/**
 * Parses and validates a raw environment (`process.env` or a test double). Throws one `Error` whose message lists every
 * wrong variable.
 */
export function parseSvtWpAgentNextEnv(source: Record<string, unknown>): SvtWpAgentNextEnvVars {
    const env = plainToInstance(SvtWpAgentNextEnvVars, source)
    const errors = validateSync(env, { forbidUnknownValues: false })
    if (errors.length) {
        throw new Error(`Invalid svt-wp-agent-next environment:\n${errors.map(formatValidationError).join('\n')}`)
    }
    return env
}

/**
 * `validate` hook of `ConfigModule.forRoot`: ends the start on a wrong environment and otherwise returns it unchanged
 * (the ConfigModule copies the result into `process.env`).
 */
export function validateSvtWpAgentNextEnv(source: Record<string, unknown>): Record<string, unknown> {
    parseSvtWpAgentNextEnv(source)
    return source
}

/** The typed configuration for a raw environment. Throws like {@link parseSvtWpAgentNextEnv}. */
export function createSvtWpAgentNextConfig(source: Record<string, unknown>): SvtWpAgentNextConfig {
    const env = parseSvtWpAgentNextEnv(source)
    return {
        machineName: env.SVT_WP_AGENT_NEXT_MACHINE_NAME,
        httpPort: env.SVT_WP_AGENT_NEXT_HTTP_PORT ?? SVT_WP_AGENT_NEXT_DEFAULT_HTTP_PORT,
        stateIntervalMs: env.SVT_WP_AGENT_NEXT_STATE_INTERVAL_MS ?? SVT_WP_AGENT_NEXT_DEFAULT_STATE_INTERVAL_MS,
        dbTimeoutMs: env.SVT_WP_AGENT_NEXT_DB_TIMEOUT_MS ?? SVT_WP_AGENT_NEXT_DEFAULT_DB_TIMEOUT_MS,
        machineReadMs: env.SVT_WP_AGENT_NEXT_MACHINE_READ_MS ?? SVT_WP_AGENT_NEXT_DEFAULT_MACHINE_READ_MS,
        logLevels: getSvtWpAgentNextLogLevels(env.SVT_WP_AGENT_NEXT_LOGGER_TERM_VERBOSITY),
        kafka: {
            brokers: [env.SVT_WP_AGENT_NEXT_KAFKA_BROKER],
        },
        toolMock: isTrue(env.SVT_WP_AGENT_NEXT_TOOL_MOCK),
        toolCommand: svtWpAgentNextToolCommandWords(env.SVT_WP_AGENT_NEXT_TOOL_COMMAND),
        toolLogLevel: env.SVT_WP_AGENT_NEXT_TOOL_LOG_LEVEL ?? SVT_WP_AGENT_NEXT_DEFAULT_TOOL_LOG_LEVEL,
        toolTesting: isTrue(env.SVT_WP_AGENT_NEXT_TOOL_TESTING),
        version: versionOf(source),
    }
}

/** `load` entry of `ConfigModule.forRoot`: the typed configuration built from `process.env`. */
export function getSvtWpAgentNextConfigFactory(): ConfigFactory<SvtWpAgentNextConfig> {
    return () => createSvtWpAgentNextConfig(process.env)
}

/** A validated `@IsBooleanString()` flag: `true` or `1` is on; `false`, `0` and absent are off. */
function isTrue(value: string | undefined): boolean {
    return value === 'true' || value === '1'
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

function isLoggerVerbosity(value: string | undefined): value is SvtWpAgentNextLoggerVerbosity {
    return value !== undefined && (Object.values(SvtWpAgentNextLoggerVerbosity) as string[]).includes(value)
}

function formatValidationError(error: ValidationError): string {
    const constraints = Object.values(error.constraints ?? {}).join('; ')
    return `  - ${error.property}: ${constraints || 'invalid value'}`
}
