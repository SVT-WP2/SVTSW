import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsArray, IsOptional, IsString, Length, ValidateNested } from 'class-validator'
import { EpicSvtTestTypeCreateRequest, EpicSvtTestTypeDefaultConfigCreateRequest } from 'svt-ts-types'

import { TransformKeepPlainValue } from '../../common'


/** The longest `family` and `familyTestType` of a test type (the columns are `varchar(100)`). */
export const EPIC_SVT_TEST_TYPE_FAMILY_MAX_LENGTH = 100

/** The text of the violation of the length, in the words of the DB agent. */
export const EPIC_SVT_TEST_TYPE_FAMILY_LENGTH_MESSAGE = `$property must be 1 to ${EPIC_SVT_TEST_TYPE_FAMILY_MAX_LENGTH} characters long`


export class EpicSvtTestTypeDefaultConfigCreateDto implements EpicSvtTestTypeDefaultConfigCreateRequest {

    @IsString()
    @ApiProperty({ type: 'string' })
    name!: string

    @IsString()
    @ApiProperty({ type: 'string', description: 'Config file content as plain text: JSON or JSON5' })
    configBody!: string

    @IsString()
    @IsOptional()
    @ApiProperty({ type: 'string' })
    note: string

}

export class EpicSvtTestTypeCreateDto implements EpicSvtTestTypeCreateRequest {

    @IsString()
    @ApiProperty({ type: 'string' })
    name: string

    @IsArray()
    @IsString({ each: true })
    @ApiProperty({ type: 'string', isArray: true })
    dutTypes: string[]

    @ApiProperty({ type: EpicSvtTestTypeDefaultConfigCreateDto })
    @ValidateNested()
    @Type(() => EpicSvtTestTypeDefaultConfigCreateDto)
    testTypeConfig!: EpicSvtTestTypeDefaultConfigCreateDto

    /**
     * Optional, with `familyTestType`: both or neither. The DB agent trims them and checks that they come together
     * (`BadRequest` otherwise); the BFF checks the type and the length. The value of the JSON is kept: a number is no text.
     * The BFF counts the text as it came, the DB agent the trimmed text: a text of spaces passes the BFF and gets the
     * `400` of the DB agent (`data.create: family must be 1 to 100 characters long`).
     */
    @IsOptional()
    @TransformKeepPlainValue()
    @IsString()
    @Length(1, EPIC_SVT_TEST_TYPE_FAMILY_MAX_LENGTH, { message: EPIC_SVT_TEST_TYPE_FAMILY_LENGTH_MESSAGE })
    @ApiProperty({
        type: 'string',
        nullable: true,
        required: false,
        maxLength: EPIC_SVT_TEST_TYPE_FAMILY_MAX_LENGTH,
        description: 'The test family whose tool runs the test type (for example Dummy). Given with familyTestType, or neither',
    })
    family?: string | null

    @IsOptional()
    @TransformKeepPlainValue()
    @IsString()
    @Length(1, EPIC_SVT_TEST_TYPE_FAMILY_MAX_LENGTH, { message: EPIC_SVT_TEST_TYPE_FAMILY_LENGTH_MESSAGE })
    @ApiProperty({
        type: 'string',
        nullable: true,
        required: false,
        maxLength: EPIC_SVT_TEST_TYPE_FAMILY_MAX_LENGTH,
        description: 'The name of the test type inside the tool of family (for example VoltageSweep). Given with family, or neither',
    })
    familyTestType?: string | null

}

