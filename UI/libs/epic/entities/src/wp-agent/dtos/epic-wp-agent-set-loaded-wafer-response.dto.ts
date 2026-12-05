import { ApiProperty } from '@nestjs/swagger'
import { EpicWpAgentSetLoadedWaferResponse, EpicWpAgentStateAlignment, EpicWpAgentStateSetup } from 'svt-ts-types'


/** The answer of `PUT /api/wp-agent/machines/:wpMachineName/loaded-wafer`. */
export class EpicWpAgentSetLoadedWaferResponseDto implements EpicWpAgentSetLoadedWaferResponse {

    @ApiProperty({
        type: 'object',
        additionalProperties: true,
        description: 'The setup as the state shows it (WpAgentStateSetup of the contract)',
    })
    setup: EpicWpAgentStateSetup

    @ApiProperty({ type: 'object', additionalProperties: true, nullable: true, description: 'null after a new load or an unload' })
    alignment: EpicWpAgentStateAlignment | null

}
