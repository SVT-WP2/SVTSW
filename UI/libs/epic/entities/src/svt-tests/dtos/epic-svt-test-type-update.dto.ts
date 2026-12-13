import { ApiProperty } from '@nestjs/swagger'
import { IsArray, IsOptional, IsString, Length } from 'class-validator'
import { EpicSvtTestTypeUpdateRequest } from 'svt-ts-types'

import { TransformKeepPlainValue } from '../../common'

import { EPIC_SVT_TEST_TYPE_FAMILY_LENGTH_MESSAGE, EPIC_SVT_TEST_TYPE_FAMILY_MAX_LENGTH } from './epic-svt-test-type-create.dto'


/**
 * Body of `PATCH /api/svt-test-types/:id`: `dutTypes`, or `family` and `familyTestType`, or all three. The route passes on
 * what it got: an absent key leaves its value as it is, two `null`s clear the family. The DB agent checks that the body
 * holds a key and that the two members of the family come together (`BadRequest` otherwise). A body of the old form,
 * `{ dutTypes }`, works as before. The BFF counts a text as it came, the DB agent the trimmed text: a text of spaces
 * passes the BFF and gets the `400` of the DB agent (`data.update: family must be 1 to 100 characters long`).
 */
export class EpicSvtTestTypeUpdateDto implements EpicSvtTestTypeUpdateRequest {

    @IsOptional()
    @IsArray()
    @IsString({ each: true })
    @ApiProperty({ type: 'string', isArray: true, required: false, description: 'The list replaces the DUT types of the test type' })
    dutTypes?: string[]

    @IsOptional()
    @TransformKeepPlainValue()
    @IsString()
    @Length(1, EPIC_SVT_TEST_TYPE_FAMILY_MAX_LENGTH, { message: EPIC_SVT_TEST_TYPE_FAMILY_LENGTH_MESSAGE })
    @ApiProperty({
        type: 'string',
        nullable: true,
        required: false,
        maxLength: EPIC_SVT_TEST_TYPE_FAMILY_MAX_LENGTH,
        description: 'With familyTestType: two texts set the family, two nulls clear it, neither key keeps it',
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
        description: 'The name of the test type inside the tool of family; given and cleared together with family',
    })
    familyTestType?: string | null

}
