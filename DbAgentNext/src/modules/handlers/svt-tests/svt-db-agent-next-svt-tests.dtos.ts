import { IsDateString, IsEnum, IsNumber, IsOptional, IsString } from 'class-validator'
import { EpicSvtDutEntityName, EpicSvtTestCreateRequest, EpicSvtTestResultStatus } from 'svt-ts-types'
import { EpicSvtTestFinishUpdate, EpicSvtTestStartUpdate } from 'svt-ts-types/kafka'

import { HasNoNulCharacter, HasTextLength } from '../../dispatch'


/** The longest `resultMessage` of a finish, in characters. */
export const SVT_DB_AGENT_NEXT_RESULT_MESSAGE_MAX_LENGTH = 2000


/** `data.create` of `CreateSvtTest`. */
export class SvtDbAgentNextSvtTestCreateDto implements EpicSvtTestCreateRequest {

    /** Enum value `dutEntityName`. */
    @IsString()
    dutEntityName!: EpicSvtDutEntityName

    @IsNumber()
    dutId!: number

    @IsNumber()
    testTypeConfigId!: number

    @IsNumber()
    testSetupConfigId!: number

}

/** `data.update` of `UpdateSvtTestStart` (`SvtTestStartUpdateDto` of the Kafka contract). */
export class SvtDbAgentNextSvtTestStartUpdateDto implements EpicSvtTestStartUpdate {

    @IsDateString()
    startedAt!: string

}

/**
 * `data.update` of `UpdateSvtTestFinish` (`SvtTestFinishUpdateDto` of the Kafka contract). `resultMessage` is stored as
 * it is, not trimmed; absent and `null` are the same: no message. It may not contain NUL, which PostgreSQL cannot store.
 */
export class SvtDbAgentNextSvtTestFinishUpdateDto implements EpicSvtTestFinishUpdate {

    @IsDateString()
    finishedAt!: string

    @IsString()
    pathToResult!: string

    @IsEnum(EpicSvtTestResultStatus)
    testResultStatus!: EpicSvtTestResultStatus

    @IsOptional()
    @IsString()
    @HasNoNulCharacter()
    @HasTextLength(0, SVT_DB_AGENT_NEXT_RESULT_MESSAGE_MAX_LENGTH, {
        message: `resultMessage must be at most ${SVT_DB_AGENT_NEXT_RESULT_MESSAGE_MAX_LENGTH} characters long`,
    })
    resultMessage?: string | null

}
