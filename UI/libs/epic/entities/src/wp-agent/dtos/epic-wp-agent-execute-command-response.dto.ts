import { ApiProperty } from '@nestjs/swagger'
import { EpicWpAgentExecuteCommandDone, EpicWpAgentExecuteCommandPending } from 'svt-ts-types'


/** `POST /api/wp-agent/machines/:wpMachineName/commands` when the agent replied in time (`200`). */
export class EpicWpAgentExecuteCommandDoneDto implements EpicWpAgentExecuteCommandDone {

    @ApiProperty({ type: 'string' })
    requestId: string

    @ApiProperty({ type: 'boolean', enum: [false] })
    pending: false

    @ApiProperty({ type: 'string' })
    command: string

    @ApiProperty({ type: 'object', additionalProperties: true, description: 'The data of the reply of the tool, or of the agent' })
    result: Record<string, unknown>

    @ApiProperty({ type: 'string', isArray: true })
    warnings: string[]

}

/**
 * `POST .../commands` when the agent did not reply within 20 s (`202`): the result arrives in `lastResult` of the
 * state with this `requestId`.
 */
export class EpicWpAgentExecuteCommandPendingDto implements EpicWpAgentExecuteCommandPending {

    @ApiProperty({ type: 'string' })
    requestId: string

    @ApiProperty({ type: 'boolean', enum: [true] })
    pending: true

}
