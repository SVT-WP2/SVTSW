import { ApiProperty } from '@nestjs/swagger'
import { EpicWpAgentSetInstalledProbeCardResponse, EpicWpAgentStateSetup } from 'svt-ts-types'


/** The answer of `PUT /api/wp-agent/machines/:wpMachineName/installed-probe-card`. */
export class EpicWpAgentSetInstalledProbeCardResponseDto implements EpicWpAgentSetInstalledProbeCardResponse {

    @ApiProperty({
        type: 'object',
        additionalProperties: true,
        description: 'The setup as the state shows it (WpAgentStateSetup of the contract)',
    })
    setup: EpicWpAgentStateSetup

}
