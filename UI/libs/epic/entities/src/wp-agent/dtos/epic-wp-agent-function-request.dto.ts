import { ApiProperty } from '@nestjs/swagger'
import { IsBoolean, IsInt, IsOptional, IsString, Matches, ValidateIf } from 'class-validator'
import {
    EPIC_WP_AGENT_REQUEST_ID_PATTERN,
    EpicWpAgentAlignLoadedWaferRequest,
    EpicWpAgentConnectRequest,
    EpicWpAgentFunctionRequest,
    EpicWpAgentMoveToDieRequest,
} from 'svt-ts-types'

import { TransformKeepPlainValue } from '../../common'

import { EpicWpAgentExecuteCommandRequestDto } from './epic-wp-agent-execute-command-request.dto'


/**
 * A key of a function that the body may leave out, but not send as `null`: the contract has no `null` for it
 * (`ConnectMessage.force`, `MoveToDieMessage.col`, `row`, `label`), so `null` is a wrong shape (`400`).
 */
const WhenGiven = () => ValidateIf((_body: object, value: unknown) => value !== undefined)

/**
 * The body of a route of a function, `POST /api/wp-agent/machines/:wpMachineName/functions/<route>` (#463), and of the
 * six functions that take nothing else. The BFF checks the shape; the WP agent checks the values. Every member keeps the
 * value of the JSON (`TransformKeepPlainValue`); a key that is not a member is dropped (no `sessionId`: the page is a
 * manual client).
 */
export class EpicWpAgentFunctionRequestDto implements EpicWpAgentFunctionRequest {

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

/** The body of `POST .../functions/connect` (`Connect`). */
export class EpicWpAgentConnectRequestDto extends EpicWpAgentFunctionRequestDto implements EpicWpAgentConnectRequest {

    @ApiProperty({ type: 'boolean', required: false, description: 'Connect again also when connected; false when absent' })
    @TransformKeepPlainValue()
    @WhenGiven()
    @IsBoolean()
    force?: boolean

}

/** The body of `POST .../functions/align-loaded-wafer` (`AlignLoadedWafer`). The agent checks the project. */
export class EpicWpAgentAlignLoadedWaferRequestDto extends EpicWpAgentFunctionRequestDto implements EpicWpAgentAlignLoadedWaferRequest {

    @ApiProperty({
        type: 'integer',
        description: 'The id of a WP project of this machine, for the wafer type and the orientation of the loaded wafer',
    })
    @TransformKeepPlainValue()
    @IsInt()
    wpProjectId: number

}

/**
 * The body of `POST .../functions/move-to-die` (`MoveToDie`): `col` and `row`, or a `label`. The BFF checks the types
 * of the keys that are there (`null` is none of them); the agent checks that the body is one of the two.
 */
export class EpicWpAgentMoveToDieRequestDto extends EpicWpAgentFunctionRequestDto implements EpicWpAgentMoveToDieRequest {

    @ApiProperty({ type: 'integer', required: false, description: 'The column of the die; with row, and without label' })
    @TransformKeepPlainValue()
    @WhenGiven()
    @IsInt()
    col?: number

    @ApiProperty({ type: 'integer', required: false, description: 'The row of the die; with col, and without label' })
    @TransformKeepPlainValue()
    @WhenGiven()
    @IsInt()
    row?: number

    @ApiProperty({ type: 'string', required: false, description: 'The label of the die; without col and row' })
    @TransformKeepPlainValue()
    @WhenGiven()
    @IsString()
    label?: string

}
