import { ApiProperty } from '@nestjs/swagger'
import { IsInt, IsString, ValidateIf } from 'class-validator'
import { EpicWpAgentSetLoadedWaferRequest } from 'svt-ts-types'

import { TransformKeepPlainValue } from '../../common'


/**
 * The body of `PUT /api/wp-agent/machines/:wpMachineName/loaded-wafer`: both keys are required, each a value or `null`.
 * The WP agent checks the orientation.
 */
export class EpicWpAgentSetLoadedWaferRequestDto implements EpicWpAgentSetLoadedWaferRequest {

    @ApiProperty({ type: 'integer', nullable: true, description: 'The wafer that is loaded now; null unloads' })
    @TransformKeepPlainValue()
    @ValidateIf((body: EpicWpAgentSetLoadedWaferRequestDto) => body.waferId !== null)
    @IsInt()
    waferId: number | null

    @ApiProperty({
        type: 'string',
        nullable: true,
        description: 'Enum value of waferMapOrientation; required with a wafer, null without one',
    })
    @TransformKeepPlainValue()
    @ValidateIf((body: EpicWpAgentSetLoadedWaferRequestDto) => body.orientation !== null)
    @IsString()
    orientation: string | null

}
