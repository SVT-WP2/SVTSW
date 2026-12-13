import { ApiProperty } from '@nestjs/swagger'
import { IsString, Matches, ValidateIf } from 'class-validator'
import { EPIC_WP_DIE_PATTERN, EPIC_WP_DIE_RULE_TEXT, EpicWpProjectUpdateRequest } from 'svt-ts-types'


/**
 * Body of `PUT /api/wp-projects/:id`: every member is required (`alignmentProjectName` may be `null`). The machine and
 * the wafer type of a project cannot change: a `wpMachineId` or `waferTypeId` in the body is dropped by the
 * `ValidationPipe` (`whitelist: true`) and never reaches the DB agent.
 */
export class EpicWpProjectUpdateDto implements EpicWpProjectUpdateRequest {

    @IsString()
    @ApiProperty({ type: 'string' })
    name: string

    @IsString()
    @ApiProperty({ type: 'string', description: 'Enum value asicFamilyType' })
    asicFamilyType: string

    @IsString()
    @ApiProperty({ type: 'string', description: 'Enum value waferMapOrientation' })
    orientation: string

    @IsString()
    @Matches(EPIC_WP_DIE_PATTERN, { message: `$property ${EPIC_WP_DIE_RULE_TEXT}` })
    @ApiProperty({ type: 'string', example: '-1,1', description: 'A die: col,row, two integers' })
    alignmentDie: string

    @IsString()
    @ApiProperty({ type: 'string' })
    homeDie: string

    /** Required: `null` ("not set") is a value, an absent member is not. */
    @ValidateIf((_object, value) => value !== null)
    @IsString()
    @ApiProperty({
        type: 'string',
        nullable: true,
        description: 'The SENTIO project that is open while the wafer is aligned: 1 to 100 characters after trimming, or null (not set).',
    })
    alignmentProjectName: string | null

    @IsString()
    @ApiProperty({ type: 'string', description: 'Stringified JSON' })
    local2GlobalMap: string

}
