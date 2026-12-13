import { ApiProperty } from '@nestjs/swagger'
import { IsInt, IsString, ValidateIf } from 'class-validator'
import { EpicWpAgentSetInstalledProbeCardRequest } from 'svt-ts-types'

import { TransformKeepPlainValue } from '../../common'


/**
 * The body of `PUT /api/wp-agent/machines/:wpMachineName/installed-probe-card`: both keys are required, each a value or
 * `null`. The WP agent checks the orientation.
 */
export class EpicWpAgentSetInstalledProbeCardRequestDto implements EpicWpAgentSetInstalledProbeCardRequest {

    @ApiProperty({ type: 'integer', nullable: true, description: 'The probe card that is installed now; null removes it' })
    @TransformKeepPlainValue()
    @ValidateIf((body: EpicWpAgentSetInstalledProbeCardRequestDto) => body.probeCardId !== null)
    @IsInt()
    probeCardId: number | null

    @ApiProperty({ type: 'string', nullable: true, description: 'Enum value of waferMapOrientation, or null' })
    @TransformKeepPlainValue()
    @ValidateIf((body: EpicWpAgentSetInstalledProbeCardRequestDto) => body.orientation !== null)
    @IsString()
    orientation: string | null

}
