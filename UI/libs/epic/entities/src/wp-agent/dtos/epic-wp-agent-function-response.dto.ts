import { ApiProperty } from '@nestjs/swagger'
import { EpicWpAgentFunctionDone } from 'svt-ts-types'


/**
 * `POST /api/wp-agent/machines/:wpMachineName/functions/<route>` when the agent replied in time (`200`). When it did
 * not (`202`), the answer is `EpicWpAgentExecuteCommandPendingDto`.
 */
export class EpicWpAgentFunctionDoneDto implements EpicWpAgentFunctionDone {

    @ApiProperty({ type: 'string' })
    requestId: string

    @ApiProperty({ type: 'boolean', enum: [false] })
    pending: false

    @ApiProperty({ type: 'object', additionalProperties: true, description: 'The data of the reply of the tool' })
    result: Record<string, unknown>

    @ApiProperty({ type: 'string', isArray: true })
    warnings: string[]

}
