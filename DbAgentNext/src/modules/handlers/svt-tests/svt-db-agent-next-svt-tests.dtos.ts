import { IsDateString, IsEnum, IsIn, IsNumber, IsOptional, IsString, ValidateBy, ValidationOptions } from 'class-validator'
import { EpicSvtDutEntityName, EpicSvtTestCreateRequest, EpicSvtTestResultStatus } from 'svt-ts-types'
import { EpicSvtTestFinishUpdate, EpicSvtTestStartUpdate, SvtDbAgentKafkaSvtTests } from 'svt-ts-types/kafka'

import { HasNoNulCharacter, HasTextLength } from '../../dispatch'


/** The longest `resultMessage` of a finish, in characters. */
export const SVT_DB_AGENT_NEXT_RESULT_MESSAGE_MAX_LENGTH = 2000

/** The most test ids of one `QueueSvtTests` or `FinishQueuedSvtTests`. */
export const SVT_DB_AGENT_NEXT_QUEUE_MAX_IDS = 100

/** The largest id of a test: the largest PostgreSQL `integer`. */
const TEST_ID_MAX = 2147483647

/** The result statuses of `FinishQueuedSvtTests`: a test that waited did not run. */
export const SVT_DB_AGENT_NEXT_FINISH_QUEUED_STATUSES: SvtDbAgentKafkaSvtTests.FinishQueuedSvtTestsStatus[] = [
    EpicSvtTestResultStatus.Cancelled,
    EpicSvtTestResultStatus.Error,
]

/** A list of 1 to 100 different test ids: integers from 1 to 2147483647. */
function isTestIdList(value: unknown): boolean {
    return Array.isArray(value)
        && value.length >= 1
        && value.length <= SVT_DB_AGENT_NEXT_QUEUE_MAX_IDS
        && value.every((id) => Number.isInteger(id) && id >= 1 && id <= TEST_ID_MAX)
        && new Set(value).size === value.length
}

/** `ids` of the two writes of the queue: one rule, one text. */
function IsTestIdList(options?: ValidationOptions): PropertyDecorator {
    return ValidateBy({
        name: 'isTestIdList',
        validator: {
            validate: isTestIdList,
            defaultMessage: () => `ids must be a list of 1 to ${SVT_DB_AGENT_NEXT_QUEUE_MAX_IDS} different test ids`,
        },
    }, options)
}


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

/** `data` of `QueueSvtTests`. */
export class SvtDbAgentNextSvtTestQueueDto implements SvtDbAgentKafkaSvtTests.QueueSvtTestsMessageData {

    @IsTestIdList()
    ids!: number[]

}

/**
 * `data` of `FinishQueuedSvtTests`. `resultMessage` is required here (1 to 2000 characters, stored as it is, without NUL):
 * it says who or what ended the test, as no user is recorded.
 */
export class SvtDbAgentNextSvtTestFinishQueuedDto implements SvtDbAgentKafkaSvtTests.FinishQueuedSvtTestsMessageData {

    @IsTestIdList()
    ids!: number[]

    @IsIn(SVT_DB_AGENT_NEXT_FINISH_QUEUED_STATUSES, {
        message: 'testResultStatus must be CANCELLED or ERROR: a test that waits did not run',
    })
    testResultStatus!: SvtDbAgentKafkaSvtTests.FinishQueuedSvtTestsStatus

    @IsString()
    @HasNoNulCharacter()
    @HasTextLength(1, SVT_DB_AGENT_NEXT_RESULT_MESSAGE_MAX_LENGTH)
    resultMessage!: string

}
