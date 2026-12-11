import { ApiProperty } from '@nestjs/swagger'
import { IsNumber, IsOptional, IsString } from 'class-validator'
import { EpicWpProject } from 'svt-ts-types'


export class EpicWpProjectDto implements EpicWpProject {

    @IsNumber()
    @ApiProperty({ type: 'number' })
    id: number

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

    @IsOptional()
    @IsString()
    @ApiProperty({
        type: 'string',
        nullable: true,
        description: 'The die of the alignment, col,row (for example -1,1). A row written before the rule is returned as it is stored: '
            + 'another text or null.',
    })
    alignmentDie: string | null

    @IsString()
    @ApiProperty({ type: 'string' })
    homeDie: string

    @IsOptional()
    @IsString()
    @ApiProperty({
        type: 'string',
        nullable: true,
        description: 'The SENTIO project that is open while the wafer is aligned; its own name for a project that aligns on itself. '
            + 'null: not set.',
    })
    alignmentProjectName: string | null

    @IsString()
    @ApiProperty({ type: 'string', description: 'Stringified JSON' })
    local2GlobalMap: string

}
