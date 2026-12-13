import { resolve } from 'node:path'

import { LogLevel } from '@nestjs/common'
import { ConfigFactory } from '@nestjs/config'
import { plainToInstance } from 'class-transformer'
import { validateSync, ValidationError } from 'class-validator'

import {
    SVT_TEST_PROCESSING_AGENT_DEFAULT_DB_TIMEOUT_MS,
    SVT_TEST_PROCESSING_AGENT_DEFAULT_HTTP_PORT,
    SVT_TEST_PROCESSING_AGENT_DEFAULT_SETUP_READ_MS,
    SVT_TEST_PROCESSING_AGENT_DEFAULT_STATE_INTERVAL_MS,
    SVT_TEST_PROCESSING_AGENT_DEFAULT_TOOL_LOG_LEVEL,
    SvtTestProcessingAgentConfig,
} from './svt-test-processing-agent-config.models'
import {
    SvtTestProcessingAgentEnvVars,
    SvtTestProcessingAgentLoggerVerbosity,
    svtTestProcessingAgentSetupIdOf,
    svtTestProcessingAgentToolsOf,
} from './svt-test-processing-agent-env.models'


const LOG_LEVELS_BY_VERBOSITY: Record<SvtTestProcessingAgentLoggerVerbosity, LogLevel[]> = {
    [SvtTestProcessingAgentLoggerVerbosity.PRODUCTION]: ['error', 'warn'],
    [SvtTestProcessingAgentLoggerVerbosity.STANDARD]: ['error', 'warn', 'log'],
    [SvtTestProcessingAgentLoggerVerbosity.VERBOSE]: ['error', 'warn', 'log', 'verbose'],
    [SvtTestProcessingAgentLoggerVerbosity.DEBUG]: ['error', 'warn', 'log', 'verbose', 'debug'],
}

/**
 * Nest log levels for a verbosity. A missing or unknown value falls back to `STANDARD`, so the logger can be configured
 * from the raw environment before it has been validated.
 */
export function getSvtTestProcessingAgentLogLevels(verbosity: string | undefined): LogLevel[] {
    const level = isLoggerVerbosity(verbosity) ? verbosity : SvtTestProcessingAgentLoggerVerbosity.STANDARD
    return [...LOG_LEVELS_BY_VERBOSITY[level]]
}

/**
 * Parses and validates a raw environment (`process.env` or a test double). Throws one `Error` whose message lists every
 * wrong variable.
 */
export function parseSvtTestProcessingAgentEnv(source: Record<string, unknown>): SvtTestProcessingAgentEnvVars {
    const env = plainToInstance(SvtTestProcessingAgentEnvVars, source)
    const errors = validateSync(env, { forbidUnknownValues: false })
    if (errors.length) {
        throw new Error(`Invalid svt-test-processing-agent environment:\n${errors.map(formatValidationError).join('\n')}`)
    }
    return env
}

/**
 * `validate` hook of `ConfigModule.forRoot`: ends the start on a wrong environment and otherwise returns it unchanged
 * (the ConfigModule copies the result into `process.env`).
 */
export function validateSvtTestProcessingAgentEnv(source: Record<string, unknown>): Record<string, unknown> {
    parseSvtTestProcessingAgentEnv(source)
    return source
}

/** The typed configuration for a raw environment. Throws like {@link parseSvtTestProcessingAgentEnv}. */
export function createSvtTestProcessingAgentConfig(source: Record<string, unknown>): SvtTestProcessingAgentConfig {
    const env = parseSvtTestProcessingAgentEnv(source)
    return {
        // Validated above: the id is there and in its range.
        testSetupId: svtTestProcessingAgentSetupIdOf(env.SVT_TEST_PROCESSING_AGENT_SETUP_ID)!,
        httpPort: env.SVT_TEST_PROCESSING_AGENT_HTTP_PORT ?? SVT_TEST_PROCESSING_AGENT_DEFAULT_HTTP_PORT,
        stateIntervalMs: env.SVT_TEST_PROCESSING_AGENT_STATE_INTERVAL_MS ?? SVT_TEST_PROCESSING_AGENT_DEFAULT_STATE_INTERVAL_MS,
        dbTimeoutMs: env.SVT_TEST_PROCESSING_AGENT_DB_TIMEOUT_MS ?? SVT_TEST_PROCESSING_AGENT_DEFAULT_DB_TIMEOUT_MS,
        setupReadMs: env.SVT_TEST_PROCESSING_AGENT_SETUP_READ_MS ?? SVT_TEST_PROCESSING_AGENT_DEFAULT_SETUP_READ_MS,
        tools: toolsOf(env.SVT_TEST_PROCESSING_AGENT_TOOLS),
        resultsDir: resolve(env.SVT_TEST_PROCESSING_AGENT_RESULTS_DIR),
        toolLogLevel: env.SVT_TEST_PROCESSING_AGENT_TOOL_LOG_LEVEL ?? SVT_TEST_PROCESSING_AGENT_DEFAULT_TOOL_LOG_LEVEL,
        logLevels: getSvtTestProcessingAgentLogLevels(env.SVT_TEST_PROCESSING_AGENT_LOGGER_TERM_VERBOSITY),
        kafka: {
            brokers: [env.SVT_TEST_PROCESSING_AGENT_KAFKA_BROKER],
        },
        version: versionOf(source),
    }
}

/** `load` entry of `ConfigModule.forRoot`: the typed configuration built from `process.env`. */
export function getSvtTestProcessingAgentConfigFactory(): ConfigFactory<SvtTestProcessingAgentConfig> {
    return () => createSvtTestProcessingAgentConfig(process.env)
}

/** The tools of a value that was validated. */
function toolsOf(value: string) {
    const read = svtTestProcessingAgentToolsOf(value)
    if ('error' in read) {
        throw new Error(`Invalid svt-test-processing-agent environment: SVT_TEST_PROCESSING_AGENT_TOOLS: ${read.error}`)
    }
    return read.tools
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

function isLoggerVerbosity(value: string | undefined): value is SvtTestProcessingAgentLoggerVerbosity {
    return value !== undefined && (Object.values(SvtTestProcessingAgentLoggerVerbosity) as string[]).includes(value)
}

function formatValidationError(error: ValidationError): string {
    const constraints = Object.values(error.constraints ?? {}).join('; ')
    return `  - ${error.property}: ${constraints || 'invalid value'}`
}
