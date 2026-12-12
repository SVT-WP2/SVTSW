import { Transform } from 'class-transformer'
import { IsNumber, IsOptional, IsString, ValidateIf } from 'class-validator'
import { EpicWpProjectCreateRequest, EpicWpProjectUpdateRequest } from 'svt-ts-types'

import { HasTextLength, trimmedText, trimmedTextOrNull } from '../../dispatch'


/** The longest `alignmentProjectName`, after trimming: the length of its column. */
export const SVT_DB_AGENT_NEXT_ALIGNMENT_PROJECT_NAME_MAX_LENGTH = 100

/**
 * `data.create` of `CreateWpProject`. `alignmentDie` must be a die (`col,row`): the handler checks it after this
 * validation, with its own text. `alignmentProjectName` is trimmed; absent, `null`, an empty or a blank text is not set.
 */
export class SvtDbAgentNextWpProjectCreateDto implements EpicWpProjectCreateRequest {

    @IsNumber()
    wpMachineId!: number

    @IsNumber()
    waferTypeId!: number

    @IsString()
    name!: string

    /** Enum value `asicFamilyType`. */
    @IsString()
    asicFamilyType!: string

    /** Enum value `waferMapOrientation`. */
    @IsString()
    orientation!: string

    @IsString()
    alignmentDie!: string

    @IsString()
    homeDie!: string

    @Transform(trimmedTextOrNull)
    @IsOptional()
    @IsString()
    @HasTextLength(1, SVT_DB_AGENT_NEXT_ALIGNMENT_PROJECT_NAME_MAX_LENGTH)
    alignmentProjectName?: string | null

    /** Stringified JSON. */
    @IsString()
    local2GlobalMap!: string

}

/**
 * `data.update` of `UpdateWpProject`: every key is required, no other key is allowed (`wpMachineId` and `waferTypeId`
 * cannot change). `alignmentDie` is checked by the handler, as for the create. `alignmentProjectName` is a text of 1 to
 * 100 characters after trimming, or `null`; it is stored trimmed.
 */
export class SvtDbAgentNextWpProjectUpdateDto implements EpicWpProjectUpdateRequest {

    @IsString()
    name!: string

    /** Enum value `asicFamilyType`. */
    @IsString()
    asicFamilyType!: string

    /** Enum value `waferMapOrientation`. */
    @IsString()
    orientation!: string

    @IsString()
    alignmentDie!: string

    @IsString()
    homeDie!: string

    /** Required: `null` is a value ("not set"), an absent key is not. */
    @Transform(trimmedText)
    @ValidateIf((_object, value) => value !== null)
    @IsString()
    @HasTextLength(1, SVT_DB_AGENT_NEXT_ALIGNMENT_PROJECT_NAME_MAX_LENGTH)
    alignmentProjectName!: string | null

    /** Stringified JSON. */
    @IsString()
    local2GlobalMap!: string

}
