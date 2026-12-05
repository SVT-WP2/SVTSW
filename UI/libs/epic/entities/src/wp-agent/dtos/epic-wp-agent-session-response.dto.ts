import { ApiProperty } from '@nestjs/swagger'
import { EpicWpAgentSessionResponse, EpicWpAgentStateSession } from 'svt-ts-types'


/** The answer of `POST` and `DELETE /api/wp-agent/machines/:wpMachineName/session`. */
export class EpicWpAgentSessionResponseDto implements EpicWpAgentSessionResponse {

    @ApiProperty({
        type: 'object',
        additionalProperties: true,
        description: 'The session as the state shows it (WpAgentStateSession of the contract)',
    })
    session: EpicWpAgentStateSession

}
