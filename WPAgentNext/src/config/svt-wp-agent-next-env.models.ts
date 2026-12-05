// `@Type()` reads `design:type` metadata; Nest loads the polyfill in the app, the spec would not.
import 'reflect-metadata'

import { Transform, Type } from 'class-transformer'
import {
    IsBooleanString,
    IsEnum,
    IsIn,
    IsInt,
    IsOptional,
    IsString,
    Length,
    Matches,
    Max,
    Min,
    ValidateBy,
    ValidationArguments,
} from 'class-validator'

import { SVT_WP_AGENT_NEXT_TOOL_LOG_LEVELS, svtWpAgentNextToolCommandProblem } from './svt-wp-agent-next-tool-command'


/** Verbosity levels of the terminal log, as `SVT_DB_AGENT_LOGGER_TERM_VERBOSITY` of the DB agent, ascending. */
export enum SvtWpAgentNextLoggerVerbosity {
    PRODUCTION = 'PRODUCTION',
    STANDARD = 'STANDARD',
    VERBOSE = 'VERBOSE',
    DEBUG = 'DEBUG',
}

/** `host:port`, the port 1 to 65535. */
const BROKER_PATTERN = /^[^\s:/,]+:([1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5])$/

function trimmed({ value }: { value: unknown }): unknown {
    return typeof value === 'string' ? value.trim() : value
}

/**
 * The environment variables of `svt-wp-agent-next`, validated once at the start. A wrong value ends the start with a
 * message that names the variable. Later tickets add their variables here and to the table of `README.md`.
 */
export class SvtWpAgentNextEnvVars {

    /** The `WaferProbeMachine.name` that this instance serves: trimmed, 1 to 50 characters (the column of the DB). */
    @Transform(trimmed)
    @IsString()
    @Length(1, 50, { message: 'SVT_WP_AGENT_NEXT_MACHINE_NAME must be the name of a wafer probe machine: 1 to 50 characters' })
    SVT_WP_AGENT_NEXT_MACHINE_NAME: string

    /** The Kafka broker, `host:port`. */
    @Transform(trimmed)
    @IsString()
    @Matches(BROKER_PATTERN, { message: 'SVT_WP_AGENT_NEXT_KAFKA_BROKER must be host:port, for example localhost:9085' })
    SVT_WP_AGENT_NEXT_KAFKA_BROKER: string

    /** The port of `GET /health`. */
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(65535)
    SVT_WP_AGENT_NEXT_HTTP_PORT?: number

    /**
     * The period of the state event and of the read from the DB: 1000 to 10000 ms. The BFF counts an agent as offline
     * after 15 s without a state.
     */
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1000)
    @Max(10000)
    SVT_WP_AGENT_NEXT_STATE_INTERVAL_MS?: number

    /** How long the agent waits for a reply of the DB agent: 100 to 60000 ms. */
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(100)
    @Max(60000)
    SVT_WP_AGENT_NEXT_DB_TIMEOUT_MS?: number

    /**
     * The read during a session (#432, A14): while a session is open, the tool is connected and no command runs, the
     * agent reads the machine (`ShowStatus`) when its copy of the facts is older than this: 1000 to 600000 ms. Apart from
     * the period of the state event: the run on the machine (#438) decides its value.
     */
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1000)
    @Max(600000)
    SVT_WP_AGENT_NEXT_MACHINE_READ_MS?: number

    @IsOptional()
    @IsEnum(SvtWpAgentNextLoggerVerbosity)
    SVT_WP_AGENT_NEXT_LOGGER_TERM_VERBOSITY?: SvtWpAgentNextLoggerVerbosity

    /** The tool runs on its simulator (`serve --mock`), and `agent.mock` of the state is true. `true`, `false`, `1` or `0`. */
    @IsOptional()
    @IsBooleanString()
    SVT_WP_AGENT_NEXT_TOOL_MOCK?: string

    /**
     * The program of the tool and its first words; `serve` or `describe` and the options follow. A value that starts with
     * `[` is a JSON list of words (a path with a space needs it), else it is split at spaces. Blank: `python3 -m wptool`.
     */
    @IsOptional()
    @ValidateBy({
        name: 'isToolCommand',
        validator: {
            validate: (value: unknown) => svtWpAgentNextToolCommandProblem(value) === null,
            defaultMessage: (args?: ValidationArguments) =>
                `SVT_WP_AGENT_NEXT_TOOL_COMMAND ${svtWpAgentNextToolCommandProblem(args?.value) ?? 'is wrong'}`,
        },
    })
    SVT_WP_AGENT_NEXT_TOOL_COMMAND?: string

    /** `--log-level` of the tool: what of its log reaches the log of the agent. */
    @IsOptional()
    @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim().toUpperCase() : value)
    @IsIn(SVT_WP_AGENT_NEXT_TOOL_LOG_LEVELS, {
        message: `SVT_WP_AGENT_NEXT_TOOL_LOG_LEVEL must be one of ${SVT_WP_AGENT_NEXT_TOOL_LOG_LEVELS.join(', ')}`,
    })
    SVT_WP_AGENT_NEXT_TOOL_LOG_LEVEL?: string

    /** The child processes get `WPTOOL_TESTING=1` (the test commands of the tool). For tests and the local stack only. */
    @IsOptional()
    @IsBooleanString()
    SVT_WP_AGENT_NEXT_TOOL_TESTING?: string

}
