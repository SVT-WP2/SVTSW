import { Transform, Type } from 'class-transformer'
import { IsArray, IsOptional, IsString, ValidateNested } from 'class-validator'
import {
    EpicSvtTestTypeCreateRequest,
    EpicSvtTestTypeDefaultConfigCreateRequest,
    EpicSvtTestTypeUpdateRequest,
} from 'svt-ts-types'

import { HasTextLength, trimmedText } from '../../dispatch'


/** The length of the columns `family` and `familyTestType` of `SvtTestType`. */
const FAMILY_MAX_LENGTH = 100

/** `testTypeConfig` of the `CreateSvtTestType` payload. */
export class SvtDbAgentNextSvtTestTypeDefaultConfigCreateDto implements EpicSvtTestTypeDefaultConfigCreateRequest {

    @IsString()
    name!: string

    /** Config file content as plain text: JSON or JSON5 (the agent rejects anything else). */
    @IsString()
    configBody!: string

    @IsString()
    @IsOptional()
    note!: string

}

/**
 * `data.create` of `CreateSvtTestType`. `family` and `familyTestType` are trimmed and checked; `null` is the same as
 * absent. The handler checks that they are given together.
 */
export class SvtDbAgentNextSvtTestTypeCreateDto implements EpicSvtTestTypeCreateRequest {

    @IsString()
    name!: string

    @IsArray()
    @IsString({ each: true })
    dutTypes!: string[]

    @ValidateNested()
    @Type(() => SvtDbAgentNextSvtTestTypeDefaultConfigCreateDto)
    testTypeConfig!: SvtDbAgentNextSvtTestTypeDefaultConfigCreateDto

    @IsOptional()
    @Transform(trimmedText)
    @IsString()
    @HasTextLength(1, FAMILY_MAX_LENGTH)
    family?: string | null

    @IsOptional()
    @Transform(trimmedText)
    @IsString()
    @HasTextLength(1, FAMILY_MAX_LENGTH)
    familyTestType?: string | null

}

/**
 * `data.update` of `UpdateSvtTestType`: `dutTypes`, or `family` and `familyTestType`, or all three. `dutTypes: null`
 * is the same as absent. In `family` and `familyTestType`, `null` clears the value and an absent key keeps it, so the
 * handler reads which keys the request has; it checks that the two come together.
 */
export class SvtDbAgentNextSvtTestTypeUpdateDto implements EpicSvtTestTypeUpdateRequest {

    @IsOptional()
    @IsArray()
    @IsString({ each: true })
    dutTypes?: string[]

    @IsOptional()
    @Transform(trimmedText)
    @IsString()
    @HasTextLength(1, FAMILY_MAX_LENGTH)
    family?: string | null

    @IsOptional()
    @Transform(trimmedText)
    @IsString()
    @HasTextLength(1, FAMILY_MAX_LENGTH)
    familyTestType?: string | null

}
