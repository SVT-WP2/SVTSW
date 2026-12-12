// `@Type()` reads `design:type` metadata; Nest loads the polyfill in the app, the spec would not.
import 'reflect-metadata'

import { isAbsolute, resolve, sep } from 'node:path'

import { Transform, Type } from 'class-transformer'
import { IsEnum, IsInt, IsOptional, IsString, Matches, Max, Min, ValidateBy } from 'class-validator'
import { SvtTestProcessingAgentKafka } from 'svt-ts-types/kafka'


/** Verbosity levels of the terminal log, as `SVT_DB_AGENT_LOGGER_TERM_VERBOSITY` of the DB agent, ascending. */
export enum SvtTestProcessingAgentLoggerVerbosity {
    PRODUCTION = 'PRODUCTION',
    STANDARD = 'STANDARD',
    VERBOSE = 'VERBOSE',
    DEBUG = 'DEBUG',
}

/** The levels of the log of a tool (`--log-level` of the tool kit), from the most to the least. */
export enum SvtTestProcessingAgentToolLogLevel {
    DEBUG = 'DEBUG',
    INFO = 'INFO',
    WARNING = 'WARNING',
    ERROR = 'ERROR',
    CRITICAL = 'CRITICAL',
}

/** The tool of one test family: the family and the command line of its tool, as a list of words. */
export type SvtTestProcessingAgentToolCommand = {
    family: string
    words: string[]
}

/** The longest name of a family: the column `SvtTestType.family` is `varchar(100)`. */
const MAX_FAMILY_LENGTH = 100

/** What `SVT_TEST_PROCESSING_AGENT_TOOLS` must be, and an example; the message of a wrong value adds why. */
const TOOLS_RULE = 'SVT_TEST_PROCESSING_AGENT_TOOLS must be a JSON object from a test family to the command line of its tool, '
    + 'as a list of words, for example {"Dummy": ["dummytool"]}'

/**
 * The program of a command line as the agent starts it: a relative path (a word with a `/`, or the separator of the
 * system) is resolved against `cwd`, because the agent runs `describe` in the temporary folder and `serve` in the output
 * folder of the test; an absolute path, and a bare name that the system finds on the `PATH`, stay as they are.
 */
export function svtTestProcessingAgentProgramOf(word: string, cwd = process.cwd()): string {
    const hasSeparator = word.includes('/') || word.includes(sep)
    return hasSeparator && !isAbsolute(word) ? resolve(cwd, word) : word
}

/**
 * The tools of `SVT_TEST_PROCESSING_AGENT_TOOLS`, sorted by family, or why the value is wrong. `{}` is allowed: the
 * instance runs no test. A family is a text of 1 to 100 characters without spaces at its ends; a command is a list of
 * one or more words, each a text that is not empty (the program first; no shell). A program given by a relative path is
 * resolved against `cwd`, the working directory of the agent (`svtTestProcessingAgentProgramOf`).
 */
export function svtTestProcessingAgentToolsOf(
    value: unknown,
    cwd = process.cwd(),
): { tools: SvtTestProcessingAgentToolCommand[] } | { error: string } {
    if (typeof value !== 'string' || value.trim() === '') {
        return { error: 'it is not set' }
    }
    let parsed: unknown
    try {
        parsed = JSON.parse(value)
    }
    catch {
        return { error: 'it is not JSON' }
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        return { error: 'it is not a JSON object' }
    }
    const tools: SvtTestProcessingAgentToolCommand[] = []
    for (const [family, words] of Object.entries(parsed)) {
        if (family === '' || family.length > MAX_FAMILY_LENGTH || family.trim() !== family) {
            return { error: `the family ${JSON.stringify(family)} must be 1 to 100 characters long, without spaces at its start or end` }
        }
        if (!Array.isArray(words) || words.length === 0 || !words.every((word) => typeof word === 'string' && word !== '')) {
            return { error: `the command of ${JSON.stringify(family)} is not a list of words, each a text that is not empty` }
        }
        const [program, ...rest] = words as string[]
        tools.push({ family, words: [svtTestProcessingAgentProgramOf(program, cwd), ...rest] })
    }
    return { tools: tools.sort((a, b) => a.family < b.family ? -1 : a.family > b.family ? 1 : 0) }
}

/** `host:port`, the port 1 to 65535. */
const BROKER_PATTERN = /^[^\s:/,]+:([1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5])$/

/** The id of a test setup in plain decimal form: a PostgreSQL `integer` from 1 to 2147483647 (`MAX_ID` of the contract). */
const SETUP_ID_PATTERN = /^[1-9][0-9]{0,9}$/

/** The setup id of a value of `SVT_TEST_PROCESSING_AGENT_SETUP_ID` (trimmed), or `null` when it is not one. */
export function svtTestProcessingAgentSetupIdOf(value: unknown): number | null {
    if (typeof value !== 'string') {
        return null
    }
    const text = value.trim()
    return SETUP_ID_PATTERN.test(text) && Number(text) <= SvtTestProcessingAgentKafka.MAX_ID ? Number(text) : null
}

function trimmed({ value }: { value: unknown }): unknown {
    return typeof value === 'string' ? value.trim() : value
}

/**
 * The environment variables of `svt-test-processing-agent`, validated once at the start. A wrong value ends the start
 * with a message that names the variable. Later tickets add their variables here and to the table of `README.md`.
 */
export class SvtTestProcessingAgentEnvVars {

    /** The `SvtTestSetup.id` that this instance serves: an integer from 1 to 2147483647, in plain decimal form. */
    @ValidateBy({
        name: 'isTestSetupId',
        validator: {
            validate: (value: unknown) => svtTestProcessingAgentSetupIdOf(value) !== null,
            defaultMessage: () => 'SVT_TEST_PROCESSING_AGENT_SETUP_ID must be the id of a test setup: an integer from 1 to 2147483647',
        },
    })
    SVT_TEST_PROCESSING_AGENT_SETUP_ID: string

    /** The Kafka broker, `host:port`. */
    @Transform(trimmed)
    @IsString()
    @Matches(BROKER_PATTERN, { message: 'SVT_TEST_PROCESSING_AGENT_KAFKA_BROKER must be host:port, for example localhost:9085' })
    SVT_TEST_PROCESSING_AGENT_KAFKA_BROKER: string

    /** The port of `GET /health`. */
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(65535)
    SVT_TEST_PROCESSING_AGENT_HTTP_PORT?: number

    /** The period of the state event: 1000 to 10000 ms. */
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1000)
    @Max(10000)
    SVT_TEST_PROCESSING_AGENT_STATE_INTERVAL_MS?: number

    /** How long the agent waits for a reply of the DB agent: 100 to 60000 ms. */
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(100)
    @Max(60000)
    SVT_TEST_PROCESSING_AGENT_DB_TIMEOUT_MS?: number

    /** The period of the read of the record of the setup from the DB agent: 1000 to 600000 ms. */
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1000)
    @Max(600000)
    SVT_TEST_PROCESSING_AGENT_SETUP_READ_MS?: number

    @IsOptional()
    @IsEnum(SvtTestProcessingAgentLoggerVerbosity)
    SVT_TEST_PROCESSING_AGENT_LOGGER_TERM_VERBOSITY?: SvtTestProcessingAgentLoggerVerbosity

    /** The tools of this instance (#475): a JSON object from a family to the command line of its tool. `{}`: no test runs. */
    @ValidateBy({
        name: 'isToolCommands',
        validator: {
            validate: (value: unknown) => 'tools' in svtTestProcessingAgentToolsOf(value),
            defaultMessage: (args) => {
                const read = svtTestProcessingAgentToolsOf(args?.value)
                return 'error' in read ? `${TOOLS_RULE}: ${read.error}` : TOOLS_RULE
            },
        },
    })
    SVT_TEST_PROCESSING_AGENT_TOOLS: string

    /** The folder of the files of the tests of this setup (#475): an absolute path. */
    @Transform(trimmed)
    @ValidateBy({
        name: 'isAbsolutePath',
        validator: {
            validate: (value: unknown) => typeof value === 'string' && value !== '' && isAbsolute(value),
            defaultMessage: () => 'SVT_TEST_PROCESSING_AGENT_RESULTS_DIR must be an absolute path: the folder of the files of the '
                + 'tests of this setup, for example /var/lib/svt-test-processing-agent/results',
        },
    })
    SVT_TEST_PROCESSING_AGENT_RESULTS_DIR: string

    /** The log level given to a tool (`--log-level`). */
    @IsOptional()
    @IsEnum(SvtTestProcessingAgentToolLogLevel, {
        message: 'SVT_TEST_PROCESSING_AGENT_TOOL_LOG_LEVEL must be one of DEBUG, INFO, WARNING, ERROR, CRITICAL',
    })
    SVT_TEST_PROCESSING_AGENT_TOOL_LOG_LEVEL?: SvtTestProcessingAgentToolLogLevel

}
