import { ApiProperty } from '@nestjs/swagger'
import { IsBoolean, IsOptional, IsString } from 'class-validator'
import { EpicWpAgentOpenSessionRequest } from 'svt-ts-types'

import { TransformKeepPlainValue } from '../../common'


/** The body of `POST /api/wp-agent/machines/:wpMachineName/session`. The WP agent checks `process` and the role. */
export class EpicWpAgentOpenSessionRequestDto implements EpicWpAgentOpenSessionRequest {

    @ApiProperty({
        type: 'string',
        required: false,
        description: '1 to 50 characters after trimming (the agent checks it); Manual when absent',
    })
    @TransformKeepPlainValue()
    @IsOptional()
    @IsString()
    process?: string

    @ApiProperty({ type: 'boolean', required: false, description: 'true: TakeOverSession (Expert or higher); else OpenSession' })
    @TransformKeepPlainValue()
    @IsOptional()
    @IsBoolean()
    takeOver?: boolean

}
