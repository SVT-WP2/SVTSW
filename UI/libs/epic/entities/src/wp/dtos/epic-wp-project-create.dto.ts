import { ApiProperty } from '@nestjs/swagger'
import { IsNumber, IsOptional, IsString, Matches } from 'class-validator'
import { EPIC_WP_DIE_PATTERN, EPIC_WP_DIE_RULE_TEXT, EpicWpProjectCreateRequest } from 'svt-ts-types'


export class EpicWpProjectCreateDto implements EpicWpProjectCreateRequest {

    @IsNumber()
    @ApiProperty({ type: 'number' })
    wpMachineId: number

    @IsNumber()
    @ApiProperty({ type: 'number' })
    waferTypeId: number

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

    @IsOptional()
    @IsString()
    @ApiProperty({
        type: 'string',
        nullable: true,
        required: false,
        description: 'The SENTIO project that is open while the wafer is aligned. Absent, null or blank: not set.',
    })
    alignmentProjectName?: string | null

    @IsString()
    @ApiProperty({ type: 'string', description: 'Stringified JSON' })
    local2GlobalMap: string

}
