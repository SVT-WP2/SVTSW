import { ApiProperty } from '@nestjs/swagger'
import { IsArray, IsNumber, IsOptional, IsString } from 'class-validator'
import { EpicSvtTestType } from 'svt-ts-types'


export class EpicSvtTestTypeDto implements EpicSvtTestType {

    @IsNumber()
    @ApiProperty({ type: 'number' })
    id: number

    @IsString()
    @ApiProperty({ type: 'string' })
    name: string

    @IsArray()
    @IsString({ each: true })
    @ApiProperty({ type: 'string', isArray: true })
    dutTypes: string[]

    @IsOptional()
    @IsString()
    @ApiProperty({
        type: 'string',
        nullable: true,
        description: 'The test family whose tool runs this test type (for example Dummy); null together with familyTestType',
    })
    family: string | null

    @IsOptional()
    @IsString()
    @ApiProperty({
        type: 'string',
        nullable: true,
        description: 'The name of the test type inside the tool of family (for example VoltageSweep); null together with family',
    })
    familyTestType: string | null

}

