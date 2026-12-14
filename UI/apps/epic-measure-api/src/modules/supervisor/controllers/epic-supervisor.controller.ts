import { Body, Controller, Get, HttpCode, HttpStatus, Post } from '@nestjs/common'
import { ApiBody, ApiResponse } from '@nestjs/swagger'
import { EpicSupervisorStateReceivedDto, EpicSupervisorTestsRequestDto, EpicSupervisorTestsResultDto } from 'epic/entities'
import { EpicSupervisorStateReceived, EpicSupervisorTestsRequest, EpicSupervisorTestsResult } from 'svt-ts-types'

import { EpicSupervisorTestsBodyPipe } from '../models'
import { EpicSupervisorService } from '../services'


/**
 * The routes of the Supervisor (SVTSupervisor, #488; D5, D11, D12 of #471). Every route needs a session (the global
 * guard puts the user into `svt_userId`); none has a role rule: the Supervisor checks the user and the role (`User` for
 * `RunTests` and `CancelTests`, D11), and the BFF passes its refusal on (`epicSupervisorReplyError`). The state of the
 * Supervisor also travels in the stream of the test setups (`GET /api/test-processing/events`, the event `supervisor`):
 * this module has no stream of its own (D18).
 */
@Controller('/supervisor')
export class EpicSupervisorController {

    constructor(private readonly service: EpicSupervisorService) {
    }

    /** The kept state when it is fresh, else `GetState` (3 s); `online: false` with the last state when nobody answers. */
    @Get('state')
    @ApiResponse({ status: 200, type: EpicSupervisorStateReceivedDto })
    getState(): Promise<EpicSupervisorStateReceived> {
        return this.service.getState()
    }

    /** `RunTests { testIds }` (15 s); `200` with one item per test; `503` at once when no Supervisor was seen in the last 15 s. */
    @Post('tests/run')
    @HttpCode(HttpStatus.OK)
    @ApiBody({ type: EpicSupervisorTestsRequestDto })
    @ApiResponse({ status: 200, type: EpicSupervisorTestsResultDto })
    run(@Body(EpicSupervisorTestsBodyPipe) body: EpicSupervisorTestsRequest): Promise<EpicSupervisorTestsResult> {
        return this.service.run(body.testIds)
    }

    /** `CancelTests { testIds }` (30 s); `200` with one item per test; `503` at once when no Supervisor was seen in the last 15 s. */
    @Post('tests/cancel')
    @HttpCode(HttpStatus.OK)
    @ApiBody({ type: EpicSupervisorTestsRequestDto })
    @ApiResponse({ status: 200, type: EpicSupervisorTestsResultDto })
    cancel(@Body(EpicSupervisorTestsBodyPipe) body: EpicSupervisorTestsRequest): Promise<EpicSupervisorTestsResult> {
        return this.service.cancel(body.testIds)
    }

}
