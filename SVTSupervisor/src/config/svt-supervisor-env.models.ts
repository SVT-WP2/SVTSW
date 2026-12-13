// `@Type()` reads `design:type` metadata; Nest loads the polyfill in the app, the spec would not.
import 'reflect-metadata'

import { Transform, Type } from 'class-transformer'
import { IsEnum, IsInt, IsOptional, IsString, Matches, Max, Min } from 'class-validator'


/** Verbosity levels of the terminal log, as `SVT_DB_AGENT_LOGGER_TERM_VERBOSITY` of the DB agent, ascending. */
export enum SvtSupervisorLoggerVerbosity {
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
 * The environment variables of `svt-supervisor`, validated once at the start. A wrong value ends the start with a
 * message that names the variable. Later tickets add their variables here and to the table of `README.md`.
 */
export class SvtSupervisorEnvVars {

    /** The Kafka broker, `host:port`. */
    @Transform(trimmed)
    @IsString()
    @Matches(BROKER_PATTERN, { message: 'SVT_SUPERVISOR_KAFKA_BROKER must be host:port, for example localhost:9085' })
    SVT_SUPERVISOR_KAFKA_BROKER: string

    /** The port of `GET /health`. */
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(65535)
    SVT_SUPERVISOR_HTTP_PORT?: number

    /** The period of the state event: 1000 to 10000 ms. */
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1000)
    @Max(10000)
    SVT_SUPERVISOR_STATE_INTERVAL_MS?: number

    /** How long the Supervisor waits for a reply of the DB agent: 100 to 60000 ms. */
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(100)
    @Max(60000)
    SVT_SUPERVISOR_DB_TIMEOUT_MS?: number

    /** The period of the read of the queue (`GetSvtTestQueue`): 1000 to 600000 ms. */
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1000)
    @Max(600000)
    SVT_SUPERVISOR_QUEUE_READ_MS?: number

    @IsOptional()
    @IsEnum(SvtSupervisorLoggerVerbosity)
    SVT_SUPERVISOR_LOGGER_TERM_VERBOSITY?: SvtSupervisorLoggerVerbosity

}
