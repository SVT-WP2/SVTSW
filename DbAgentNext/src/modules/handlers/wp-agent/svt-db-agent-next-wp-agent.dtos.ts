import { Transform } from 'class-transformer'
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator'
import { SvtDbAgentKafkaWpAgent } from 'svt-ts-types/kafka'

import { HasTextLength, trimmedText } from '../../dispatch'


/** The values of `wpAgentSessionCloseReason` that `CloseWpAgentSession` takes; `TakenOver` is written by a take-over. */
export const SVT_DB_AGENT_NEXT_WP_AGENT_CLOSE_REASONS: SvtDbAgentKafkaWpAgent.CloseReason[] = ['Closed', 'AgentRestart']

/** The range of a PostgreSQL `integer`, the type of the die columns. */
const INTEGER_MIN = -2147483648
const INTEGER_MAX = 2147483647

/**
 * `data` of `GetWpMachineOperatingData`. The name is trimmed; its length is that of the column `name` (a longer name
 * names no machine).
 */
export class SvtDbAgentNextWpMachineOperatingDataQueryDto implements SvtDbAgentKafkaWpAgent.GetWpMachineOperatingDataMessageData {

    @Transform(trimmedText)
    @IsString()
    @HasTextLength(1, 50)
    wpMachineName!: string

}

/** `data` of `OpenWpAgentSession`. `process` is checked, and stored, trimmed. `takeOver: null` is the same as absent. */
export class SvtDbAgentNextWpAgentSessionOpenDto implements SvtDbAgentKafkaWpAgent.OpenWpAgentSessionMessageData {

    @IsInt()
    wpMachineId!: number

    @Transform(trimmedText)
    @IsString()
    @HasTextLength(1, 50)
    process!: string

    @IsOptional()
    @IsBoolean()
    takeOver?: boolean | null

}

/** `data` of `CloseWpAgentSession`. */
export class SvtDbAgentNextWpAgentSessionCloseDto implements SvtDbAgentKafkaWpAgent.CloseWpAgentSessionMessageData {

    @IsInt()
    wpMachineId!: number

    @IsInt()
    sessionId!: number

    @IsIn(SVT_DB_AGENT_NEXT_WP_AGENT_CLOSE_REASONS)
    reason!: SvtDbAgentKafkaWpAgent.CloseReason

}

/** `data` of `AddWpAgentWaferAlignment`. The two project names are stored as sent. */
export class SvtDbAgentNextWpAgentWaferAlignmentAddDto implements SvtDbAgentKafkaWpAgent.AddWpAgentWaferAlignmentMessageData {

    @IsInt()
    wpMachineId!: number

    @IsInt()
    sessionId!: number

    @IsString()
    @HasTextLength(1, 255)
    projectName!: string

    @IsString()
    @HasTextLength(1, 255)
    alignmentProject!: string

    @IsInt()
    @Min(INTEGER_MIN)
    @Max(INTEGER_MAX)
    alignDieCol!: number

    @IsInt()
    @Min(INTEGER_MIN)
    @Max(INTEGER_MAX)
    alignDieRow!: number

}
