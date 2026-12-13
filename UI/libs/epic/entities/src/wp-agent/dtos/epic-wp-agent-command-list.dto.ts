import { ApiProperty } from '@nestjs/swagger'
import { EpicWpAgentCommand, EpicWpAgentCommandList } from 'svt-ts-types'


/** The answer of `GET /api/wp-agent/machines/:wpMachineName/commands` (`GetCommands`). */
export class EpicWpAgentCommandListDto implements EpicWpAgentCommandList {

    @ApiProperty({ type: 'string', nullable: true, description: 'The version of the tool whose describe made the list' })
    toolVersion: string | null

    @ApiProperty({ type: 'object', additionalProperties: true, isArray: true, description: 'The entries (Command of the contract)' })
    commands: EpicWpAgentCommand[]

}
