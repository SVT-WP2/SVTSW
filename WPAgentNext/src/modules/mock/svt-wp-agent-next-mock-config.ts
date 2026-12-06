// `@Type()` reads `design:type` metadata; Nest loads the polyfill in the app, the spec would not.
import 'reflect-metadata'

import { ConfigFactory } from '@nestjs/config'
import { plainToInstance, Transform, TransformFnParams, Type } from 'class-transformer'
import { IsInt, IsNumber, IsOptional, IsString, Max, Min, validateSync, ValidationError } from 'class-validator'

import { createSvtWpAgentNextConfig, SvtWpAgentNextConfig, SvtWpAgentNextEnvVars } from '../../config'


/** The id of the machine record that the mock pretends the DB has. */
export const SVT_WP_AGENT_NEXT_MOCK_DEFAULT_MACHINE_ID = 9001
/** The factor of every simulated duration: 1 is the time of the ticket, 0.1 ten times faster. */
export const SVT_WP_AGENT_NEXT_MOCK_DEFAULT_SPEED = 1

/** The configuration of the mock: that of the agent (#428), with `toolMock` always true, and the mock's own part. */
export type SvtWpAgentNextMockConfig = SvtWpAgentNextConfig & {
    mock: {
        /** `SVT_WP_AGENT_NEXT_MOCK_MACHINE_ID`: the id of the machine record in the mock's memory. */
        machineId: number
        /** `SVT_WP_AGENT_NEXT_MOCK_USERS`: the path of the users file, or `null` for the default rule. */
        usersFile: string | null
        /** `SVT_WP_AGENT_NEXT_MOCK_SPEED`: the factor of every simulated duration. */
        speed: number
    }
}

/** An empty or blank variable counts as absent. `@Type` has converted `value` already, so the raw text is read from `obj`. */
function blankIsAbsent({ value, key, obj }: TransformFnParams): unknown {
    const raw: unknown = (obj as Record<string, unknown>)[key]
    if (typeof raw === 'string' && raw.trim() === '') {
        return undefined
    }
    return typeof value === 'string' ? value.trim() : value
}

/**
 * The environment of the mock: every variable of the agent (#428), and three of its own. A wrong value ends the start
 * with a message that names the variable. The mock's defaults are here, not in `.env.development` (that file is the real
 * agent's).
 */
export class SvtWpAgentNextMockEnvVars extends SvtWpAgentNextEnvVars {

    /** The id of the machine record that the mock pretends the DB has: 1 to 2147483647. */
    @IsOptional()
    @Transform(blankIsAbsent)
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(2147483647)
    SVT_WP_AGENT_NEXT_MOCK_MACHINE_ID?: number

    /** The path of a users file (JSON); relative to the working directory. Absent: the default rule. */
    @IsOptional()
    @Transform(blankIsAbsent)
    @IsString()
    SVT_WP_AGENT_NEXT_MOCK_USERS?: string

    /** The factor of every simulated duration: 0.01 to 100. */
    @IsOptional()
    @Transform(blankIsAbsent)
    @Type(() => Number)
    @IsNumber({ allowNaN: false, allowInfinity: false })
    @Min(0.01)
    @Max(100)
    SVT_WP_AGENT_NEXT_MOCK_SPEED?: number

}

/** Parses and validates the environment of the mock. Throws one `Error` that lists every wrong variable. */
export function parseSvtWpAgentNextMockEnv(source: Record<string, unknown>): SvtWpAgentNextMockEnvVars {
    const env = plainToInstance(SvtWpAgentNextMockEnvVars, source)
    const errors = validateSync(env, { forbidUnknownValues: false })
    if (errors.length) {
        throw new Error(`Invalid svt-wp-agent-next mock environment:\n${errors.map(formatValidationError).join('\n')}`)
    }
    return env
}

/** `validate` hook of `ConfigModule.forRoot` for the mock. */
export function validateSvtWpAgentNextMockEnv(source: Record<string, unknown>): Record<string, unknown> {
    parseSvtWpAgentNextMockEnv(source)
    return source
}

/** The typed configuration of the mock for a raw environment. */
export function createSvtWpAgentNextMockConfig(source: Record<string, unknown>): SvtWpAgentNextMockConfig {
    const env = parseSvtWpAgentNextMockEnv(source)
    return {
        ...createSvtWpAgentNextConfig(source),
        // `agent.mock` of the state: the page shows "SIMULATOR".
        toolMock: true,
        mock: {
            machineId: env.SVT_WP_AGENT_NEXT_MOCK_MACHINE_ID ?? SVT_WP_AGENT_NEXT_MOCK_DEFAULT_MACHINE_ID,
            usersFile: env.SVT_WP_AGENT_NEXT_MOCK_USERS ?? null,
            speed: env.SVT_WP_AGENT_NEXT_MOCK_SPEED ?? SVT_WP_AGENT_NEXT_MOCK_DEFAULT_SPEED,
        },
    }
}

/** `load` entry of `ConfigModule.forRoot` for the mock. */
export function getSvtWpAgentNextMockConfigFactory(): ConfigFactory<SvtWpAgentNextMockConfig> {
    return () => createSvtWpAgentNextMockConfig(process.env)
}

function formatValidationError(error: ValidationError): string {
    const constraints = Object.values(error.constraints ?? {}).join('; ')
    return `  - ${error.property}: ${constraints || 'invalid value'}`
}
