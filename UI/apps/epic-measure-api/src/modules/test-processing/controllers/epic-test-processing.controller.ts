import { Controller, Get, HttpCode, HttpStatus, MessageEvent, Param, Post, Sse } from '@nestjs/common'
import { ApiParam, ApiResponse } from '@nestjs/swagger'
import { EpicTestProcessingAbortResultDto, EpicTestProcessingSetupStateDto, EpicTestProcessingStartResultDto } from 'epic/entities'
import { Observable } from 'rxjs'
import { EpicTestProcessingAbortResult, EpicTestProcessingSetupState, EpicTestProcessingStartResult } from 'svt-ts-types'

import { EpicTestProcessingIdPipe } from '../models'
import { EpicTestProcessingService } from '../services'


/**
 * The routes of the agents of the test setups (TestProcessingAgent, #477; D1, D2 and D5 of #470). `:testSetupId` and
 * `:testId` are integers from 1 to 2147483647 (`400` else). Every route needs a session (the global guard puts the user
 * into `svt_userId`); none has a role rule: the agent checks the user and the role (D5), and the BFF passes its refusal
 * on (`epicTestProcessingReplyError`). No reply in time is `503 The agent of test setup <id> does not answer`.
 */
@Controller('/test-processing')
export class EpicTestProcessingController {

    constructor(private readonly service: EpicTestProcessingService) {
    }

    /** The agents that the BFF has seen since its start, sorted by the setup id. */
    @Get('setups')
    @ApiResponse({ status: 200, type: EpicTestProcessingSetupStateDto, isArray: true })
    getSetups(): EpicTestProcessingSetupState[] {
        return this.service.setups()
    }

    /** The kept state when it is fresh, else `GetState` (3 s); `online: false` when no agent answers. */
    @Get('setups/:testSetupId/state')
    @ApiParam({ name: 'testSetupId', description: 'The id of the test setup (SvtTestSetup.id)' })
    @ApiResponse({ status: 200, type: EpicTestProcessingSetupStateDto })
    getState(@Param('testSetupId', EpicTestProcessingIdPipe) testSetupId: number): Promise<EpicTestProcessingSetupState> {
        return this.service.getState(testSetupId)
    }

    /**
     * Server-Sent Events, one stream for all setups: a state for every setup the BFF knows, then every state, `online:
     * false` after 15 s without one of a setup, a `ping` every 15 s.
     */
    @Sse('events')
    @ApiResponse({ status: 200, description: 'text/event-stream; the data of a state event is an EpicTestProcessingSetupState' })
    events(): Observable<MessageEvent> {
        return this.service.events()
    }

    /** `StartTest` to the agent of the setup of the test (30 s); `503` at once when no agent serves the setup. */
    @Post('tests/:testId/start')
    @HttpCode(HttpStatus.OK)
    @ApiParam({ name: 'testId', description: 'The id of the test (SvtTestList.id)' })
    @ApiResponse({ status: 200, type: EpicTestProcessingStartResultDto })
    start(@Param('testId', EpicTestProcessingIdPipe) testId: number): Promise<EpicTestProcessingStartResult> {
        return this.service.start(testId)
    }

    /** `AbortTest` to the agent of the setup that runs the test (10 s); `503` at once when no agent serves the setup. */
    @Post('tests/:testId/abort')
    @HttpCode(HttpStatus.OK)
    @ApiParam({ name: 'testId', description: 'The id of the test (SvtTestList.id)' })
    @ApiResponse({ status: 200, type: EpicTestProcessingAbortResultDto })
    abort(@Param('testId', EpicTestProcessingIdPipe) testId: number): Promise<EpicTestProcessingAbortResult> {
        return this.service.abort(testId)
    }

}
