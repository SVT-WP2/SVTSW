import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { IsNotEmpty, IsObject, IsOptional, IsString, Matches } from 'class-validator'
import { EPIC_WP_AGENT_REQUEST_ID_PATTERN, EpicWpAgentExecuteCommandRequest } from 'svt-ts-types'

import { TransformKeepPlainValue } from '../../common'


/**
 * The body of `POST /api/wp-agent/machines/:wpMachineName/commands`. The BFF checks the shape; the WP agent checks the
 * command and its parameters. Every member keeps the value of the JSON (`TransformKeepPlainValue`).
 */
export class EpicWpAgentExecuteCommandRequestDto implements EpicWpAgentExecuteCommandRequest {

    static readonly REQUEST_ID_MESSAGE = 'requestId must be 1 to 64 characters, each one of A-Z, a-z, 0-9, ".", "_" or "-" (a UUID fits)'

    @ApiProperty({ type: 'string', description: 'The name of a command of GET .../commands' })
    @TransformKeepPlainValue()
    @IsString()
    @IsNotEmpty()
    command: string

    @ApiPropertyOptional({ type: 'object', additionalProperties: true, description: 'The parameters of the command' })
    @TransformKeepPlainValue()
    @IsOptional()
    @IsObject()
    params?: Record<string, unknown>

    @ApiProperty({
        type: 'string',
        required: false,
        pattern: EPIC_WP_AGENT_REQUEST_ID_PATTERN.source,
        description: 'Names this request in the reply and in the state; never used twice. Without it the BFF makes a UUID',
    })
    @TransformKeepPlainValue()
    @IsOptional()
    @IsString()
    @Matches(EPIC_WP_AGENT_REQUEST_ID_PATTERN, { message: EpicWpAgentExecuteCommandRequestDto.REQUEST_ID_MESSAGE })
    requestId?: string

}
