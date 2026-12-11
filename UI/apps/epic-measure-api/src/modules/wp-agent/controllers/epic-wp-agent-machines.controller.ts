import { Body, Controller, Delete, Get, HttpCode, HttpStatus, MessageEvent, Param, Post, Put, Res, Sse } from '@nestjs/common'
import { ApiBody, ApiParam, ApiResponse } from '@nestjs/swagger'
import {
    EpicWpAgentAlignLoadedWaferRequestDto,
    EpicWpAgentCommandListDto,
    EpicWpAgentConnectRequestDto,
    EpicWpAgentExecuteCommandDoneDto,
    EpicWpAgentExecuteCommandPendingDto,
    EpicWpAgentExecuteCommandRequestDto,
    EpicWpAgentFunctionDoneDto,
    EpicWpAgentFunctionRequestDto,
    EpicWpAgentMachineStateDto,
    EpicWpAgentMoveToDieRequestDto,
    EpicWpAgentOpenSessionRequestDto,
    EpicWpAgentSessionResponseDto,
    EpicWpAgentSetInstalledProbeCardRequestDto,
    EpicWpAgentSetInstalledProbeCardResponseDto,
    EpicWpAgentSetLoadedWaferRequestDto,
    EpicWpAgentSetLoadedWaferResponseDto,
} from 'epic/entities'
import { Response } from 'express'
import { Observable } from 'rxjs'
import {
    EPIC_WP_AGENT_FUNCTION_ROUTES,
    EpicWpAgentCommandList,
    EpicWpAgentExecuteCommandResponse,
    EpicWpAgentFunction,
    EpicWpAgentFunctionResponse,
    EpicWpAgentMachineState,
    EpicWpAgentSessionResponse,
    EpicWpAgentSetInstalledProbeCardResponse,
    EpicWpAgentSetLoadedWaferResponse,
} from 'svt-ts-types'

import { EpicWpAgentMachineNamePipe } from '../models'
import { EpicWpAgentService } from '../services'


const F = EpicWpAgentFunction
/** The path of the route of a function: `functions/<route>` (`EPIC_WP_AGENT_FUNCTION_ROUTES`). */
const FUNCTION_PATH = (fn: EpicWpAgentFunction) => `functions/${EPIC_WP_AGENT_FUNCTION_ROUTES[fn]}`

/** The answer of a function as `POST .../commands` gives it: `202` when it is pending, else the `200` of the route. */
async function functionAnswer(response: Response, run: Promise<EpicWpAgentFunctionResponse>): Promise<EpicWpAgentFunctionResponse> {
    const answer = await run
    if (answer.pending) {
        response.status(HttpStatus.ACCEPTED)
    }
    return answer
}

/**
 * The routes of the WP agent of one machine (WPAgentNext, decision A18 of #425). `:wpMachineName` is the `name` of the
 * machine's record, URL-encoded by the caller: `400` when it is empty after trimming or longer than 100 characters.
 * Every route needs a session (the global guard puts the user into `svt_userId`); none has a role rule: the agent
 * checks the role (A9). The answers of the agent become HTTP statuses (`epicWpAgentReplyError`); no reply in time is
 * `503 The WP agent of <name> does not answer`. The functions (#463) have one route each, `POST .../functions/<route>`,
 * which answers as `POST .../commands` does.
 */
@Controller('/wp-agent/machines/:wpMachineName')
@ApiParam({ name: 'wpMachineName', description: 'The name of the machine record, URL-encoded' })
export class EpicWpAgentMachinesController {

    constructor(private readonly service: EpicWpAgentService) {
    }

    @Get('state')
    @ApiResponse({ status: 200, type: EpicWpAgentMachineStateDto })
    getState(@Param('wpMachineName', EpicWpAgentMachineNamePipe) wpMachineName: string): Promise<EpicWpAgentMachineState> {
        return this.service.getState(wpMachineName)
    }

    /** Server-Sent Events: the state now, then every state of the machine, `online: false` after 15 s without one, a `ping` every 15 s. */
    @Sse('events')
    @ApiResponse({ status: 200, description: 'text/event-stream; the data of a state event is an EpicWpAgentMachineState' })
    events(@Param('wpMachineName', EpicWpAgentMachineNamePipe) wpMachineName: string): Observable<MessageEvent> {
        return this.service.events(wpMachineName)
    }

    @Get('commands')
    @ApiResponse({ status: 200, type: EpicWpAgentCommandListDto })
    getCommands(@Param('wpMachineName', EpicWpAgentMachineNamePipe) wpMachineName: string): Promise<EpicWpAgentCommandList> {
        return this.service.getCommands(wpMachineName)
    }

    /** `200` with the reply of the agent; `202 { requestId, pending: true }` when it did not reply within 20 s. */
    @Post('commands')
    @HttpCode(HttpStatus.OK)
    @ApiBody({ type: EpicWpAgentExecuteCommandRequestDto })
    @ApiResponse({ status: 200, type: EpicWpAgentExecuteCommandDoneDto })
    @ApiResponse({ status: 202, type: EpicWpAgentExecuteCommandPendingDto })
    async executeCommand(
        @Param('wpMachineName', EpicWpAgentMachineNamePipe) wpMachineName: string,
        @Body() body: EpicWpAgentExecuteCommandRequestDto,
        @Res({ passthrough: true }) response: Response,
    ): Promise<EpicWpAgentExecuteCommandResponse> {
        const answer = await this.service.executeCommand(wpMachineName, body)
        if (answer.pending) {
            response.status(HttpStatus.ACCEPTED)
        }
        return answer
    }

    @Post(FUNCTION_PATH(F.Connect))
    @HttpCode(HttpStatus.OK)
    @ApiBody({ type: EpicWpAgentConnectRequestDto })
    @ApiResponse({ status: 200, type: EpicWpAgentFunctionDoneDto })
    @ApiResponse({ status: 202, type: EpicWpAgentExecuteCommandPendingDto })
    connect(
        @Param('wpMachineName', EpicWpAgentMachineNamePipe) wpMachineName: string,
        @Body() body: EpicWpAgentConnectRequestDto,
        @Res({ passthrough: true }) response: Response,
    ): Promise<EpicWpAgentFunctionResponse> {
        return functionAnswer(response, this.service.runFunction(wpMachineName, F.Connect, body))
    }

    @Post(FUNCTION_PATH(F.Disconnect))
    @HttpCode(HttpStatus.OK)
    @ApiBody({ type: EpicWpAgentFunctionRequestDto })
    @ApiResponse({ status: 200, type: EpicWpAgentFunctionDoneDto })
    @ApiResponse({ status: 202, type: EpicWpAgentExecuteCommandPendingDto })
    disconnect(
        @Param('wpMachineName', EpicWpAgentMachineNamePipe) wpMachineName: string,
        @Body() body: EpicWpAgentFunctionRequestDto,
        @Res({ passthrough: true }) response: Response,
    ): Promise<EpicWpAgentFunctionResponse> {
        return functionAnswer(response, this.service.runFunction(wpMachineName, F.Disconnect, body))
    }

    @Post(FUNCTION_PATH(F.MoveChuckToSeparation))
    @HttpCode(HttpStatus.OK)
    @ApiBody({ type: EpicWpAgentFunctionRequestDto })
    @ApiResponse({ status: 200, type: EpicWpAgentFunctionDoneDto })
    @ApiResponse({ status: 202, type: EpicWpAgentExecuteCommandPendingDto })
    moveChuckToSeparation(
        @Param('wpMachineName', EpicWpAgentMachineNamePipe) wpMachineName: string,
        @Body() body: EpicWpAgentFunctionRequestDto,
        @Res({ passthrough: true }) response: Response,
    ): Promise<EpicWpAgentFunctionResponse> {
        return functionAnswer(response, this.service.runFunction(wpMachineName, F.MoveChuckToSeparation, body))
    }

    @Post(FUNCTION_PATH(F.MoveChuckToOffAxis))
    @HttpCode(HttpStatus.OK)
    @ApiBody({ type: EpicWpAgentFunctionRequestDto })
    @ApiResponse({ status: 200, type: EpicWpAgentFunctionDoneDto })
    @ApiResponse({ status: 202, type: EpicWpAgentExecuteCommandPendingDto })
    moveChuckToOffAxis(
        @Param('wpMachineName', EpicWpAgentMachineNamePipe) wpMachineName: string,
        @Body() body: EpicWpAgentFunctionRequestDto,
        @Res({ passthrough: true }) response: Response,
    ): Promise<EpicWpAgentFunctionResponse> {
        return functionAnswer(response, this.service.runFunction(wpMachineName, F.MoveChuckToOffAxis, body))
    }

    @Post(FUNCTION_PATH(F.MoveChuckToSafePosition))
    @HttpCode(HttpStatus.OK)
    @ApiBody({ type: EpicWpAgentFunctionRequestDto })
    @ApiResponse({ status: 200, type: EpicWpAgentFunctionDoneDto })
    @ApiResponse({ status: 202, type: EpicWpAgentExecuteCommandPendingDto })
    moveChuckToSafePosition(
        @Param('wpMachineName', EpicWpAgentMachineNamePipe) wpMachineName: string,
        @Body() body: EpicWpAgentFunctionRequestDto,
        @Res({ passthrough: true }) response: Response,
    ): Promise<EpicWpAgentFunctionResponse> {
        return functionAnswer(response, this.service.runFunction(wpMachineName, F.MoveChuckToSafePosition, body))
    }

    /** It takes minutes on a prober: the answer is usually the `202`, and the progress comes with the state. */
    @Post(FUNCTION_PATH(F.AlignLoadedWafer))
    @HttpCode(HttpStatus.OK)
    @ApiBody({ type: EpicWpAgentAlignLoadedWaferRequestDto })
    @ApiResponse({ status: 200, type: EpicWpAgentFunctionDoneDto })
    @ApiResponse({ status: 202, type: EpicWpAgentExecuteCommandPendingDto })
    alignLoadedWafer(
        @Param('wpMachineName', EpicWpAgentMachineNamePipe) wpMachineName: string,
        @Body() body: EpicWpAgentAlignLoadedWaferRequestDto,
        @Res({ passthrough: true }) response: Response,
    ): Promise<EpicWpAgentFunctionResponse> {
        return functionAnswer(response, this.service.runFunction(wpMachineName, F.AlignLoadedWafer, body))
    }

    @Post(FUNCTION_PATH(F.MoveChuckToProbingArea))
    @HttpCode(HttpStatus.OK)
    @ApiBody({ type: EpicWpAgentFunctionRequestDto })
    @ApiResponse({ status: 200, type: EpicWpAgentFunctionDoneDto })
    @ApiResponse({ status: 202, type: EpicWpAgentExecuteCommandPendingDto })
    moveChuckToProbingArea(
        @Param('wpMachineName', EpicWpAgentMachineNamePipe) wpMachineName: string,
        @Body() body: EpicWpAgentFunctionRequestDto,
        @Res({ passthrough: true }) response: Response,
    ): Promise<EpicWpAgentFunctionResponse> {
        return functionAnswer(response, this.service.runFunction(wpMachineName, F.MoveChuckToProbingArea, body))
    }

    @Post(FUNCTION_PATH(F.MoveToDie))
    @HttpCode(HttpStatus.OK)
    @ApiBody({ type: EpicWpAgentMoveToDieRequestDto })
    @ApiResponse({ status: 200, type: EpicWpAgentFunctionDoneDto })
    @ApiResponse({ status: 202, type: EpicWpAgentExecuteCommandPendingDto })
    moveToDie(
        @Param('wpMachineName', EpicWpAgentMachineNamePipe) wpMachineName: string,
        @Body() body: EpicWpAgentMoveToDieRequestDto,
        @Res({ passthrough: true }) response: Response,
    ): Promise<EpicWpAgentFunctionResponse> {
        return functionAnswer(response, this.service.runFunction(wpMachineName, F.MoveToDie, body))
    }

    @Post(FUNCTION_PATH(F.Contact))
    @HttpCode(HttpStatus.OK)
    @ApiBody({ type: EpicWpAgentFunctionRequestDto })
    @ApiResponse({ status: 200, type: EpicWpAgentFunctionDoneDto })
    @ApiResponse({ status: 202, type: EpicWpAgentExecuteCommandPendingDto })
    contact(
        @Param('wpMachineName', EpicWpAgentMachineNamePipe) wpMachineName: string,
        @Body() body: EpicWpAgentFunctionRequestDto,
        @Res({ passthrough: true }) response: Response,
    ): Promise<EpicWpAgentFunctionResponse> {
        return functionAnswer(response, this.service.runFunction(wpMachineName, F.Contact, body))
    }

    @Post('session')
    @HttpCode(HttpStatus.OK)
    @ApiBody({ type: EpicWpAgentOpenSessionRequestDto })
    @ApiResponse({ status: 200, type: EpicWpAgentSessionResponseDto })
    openSession(
        @Param('wpMachineName', EpicWpAgentMachineNamePipe) wpMachineName: string,
        @Body() body: EpicWpAgentOpenSessionRequestDto,
    ): Promise<EpicWpAgentSessionResponse> {
        return this.service.openSession(wpMachineName, body)
    }

    @Delete('session')
    @ApiResponse({ status: 200, type: EpicWpAgentSessionResponseDto })
    closeSession(@Param('wpMachineName', EpicWpAgentMachineNamePipe) wpMachineName: string): Promise<EpicWpAgentSessionResponse> {
        return this.service.closeSession(wpMachineName)
    }

    @Put('loaded-wafer')
    @ApiBody({ type: EpicWpAgentSetLoadedWaferRequestDto })
    @ApiResponse({ status: 200, type: EpicWpAgentSetLoadedWaferResponseDto })
    setLoadedWafer(
        @Param('wpMachineName', EpicWpAgentMachineNamePipe) wpMachineName: string,
        @Body() body: EpicWpAgentSetLoadedWaferRequestDto,
    ): Promise<EpicWpAgentSetLoadedWaferResponse> {
        return this.service.setLoadedWafer(wpMachineName, body)
    }

    @Put('installed-probe-card')
    @ApiBody({ type: EpicWpAgentSetInstalledProbeCardRequestDto })
    @ApiResponse({ status: 200, type: EpicWpAgentSetInstalledProbeCardResponseDto })
    setInstalledProbeCard(
        @Param('wpMachineName', EpicWpAgentMachineNamePipe) wpMachineName: string,
        @Body() body: EpicWpAgentSetInstalledProbeCardRequestDto,
    ): Promise<EpicWpAgentSetInstalledProbeCardResponse> {
        return this.service.setInstalledProbeCard(wpMachineName, body)
    }

}
