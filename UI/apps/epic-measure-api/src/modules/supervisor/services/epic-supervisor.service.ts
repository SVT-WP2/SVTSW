import { Inject, Injectable, InternalServerErrorException, ServiceUnavailableException } from '@nestjs/common'
import { firstValueFrom } from 'rxjs'
import { EpicSupervisorStateReceived, EpicSupervisorTestsResult } from 'svt-ts-types'
import { SvtSupervisorKafka } from 'svt-ts-types/kafka'

import { EpicSupervisorNoReplyError, EpicSupervisorSettings, EpicSupervisorSvc, readEpicSupervisorTestResults } from '../models'

import { EpicSupervisorKafkaService } from './epic-supervisor-kafka.service'
import { EpicSupervisorStateService, readEpicSupervisorState } from './epic-supervisor-state.service'


/**
 * What the routes of `/api/supervisor` do (#488): the messages of the Supervisor with their waits, and the state that the
 * BFF keeps. The body is checked by the controller (`EpicSupervisorTestsBodyPipe`); the Supervisor checks it again, and
 * checks the user and its role.
 */
@Injectable()
export class EpicSupervisorService {

    constructor(
        private readonly kafka: EpicSupervisorKafkaService,
        private readonly states: EpicSupervisorStateService,
        @Inject(EpicSupervisorSvc.SETTINGS) private readonly settings: EpicSupervisorSettings,
    ) {
    }

    /**
     * The state of the Supervisor. While a state of it arrived in the last `onlineMs`, that one, with no request. Else
     * `GetState`, waiting `readWaitMs`: its reply is kept like a state event. With no reply: `online: false` and the
     * last state that the BFF has, or `null`.
     */
    async getState(): Promise<EpicSupervisorStateReceived> {
        if (this.states.isOnline()) {
            return this.states.stateReceived()
        }
        try {
            const data = await firstValueFrom(this.kafka.request<SvtSupervisorKafka.GetStateReplyMessageData>(
                new SvtSupervisorKafka.GetStateMessage(),
                this.settings.readWaitMs,
            ))
            const state = readEpicSupervisorState(data.state)
            if (!state) {
                throw new InternalServerErrorException(EpicSupervisorSvc.UNREADABLE_REPLY_MESSAGE)
            }
            this.states.store(state)
        }
        catch (error) {
            if (!(error instanceof EpicSupervisorNoReplyError)) {
                throw error
            }
        }
        return this.states.stateReceived()
    }

    /** `RunTests { testIds }` with the user of the session, waiting `runWaitMs`: see `send`. */
    run(testIds: number[]): Promise<EpicSupervisorTestsResult> {
        return this.send(new SvtSupervisorKafka.RunTestsMessage({ testIds }), this.settings.runWaitMs)
    }

    /** `CancelTests { testIds }` with the user of the session, waiting `cancelWaitMs`: see `send`. */
    cancel(testIds: number[]): Promise<EpicSupervisorTestsResult> {
        return this.send(new SvtSupervisorKafka.CancelTestsMessage({ testIds }), this.settings.cancelWaitMs)
    }

    /**
     * Sends `RunTests` or `CancelTests`, and answers `{ items }`: the items of the Supervisor's `Success`, unchanged, one
     * per test (D12 of #471). While no state of the Supervisor arrived in the last `onlineMs`: `503` at once, and
     * nothing is sent. A refusal of the whole request is its HTTP error with the Supervisor's text; no reply within the
     * wait is `503 The Supervisor does not answer`; a `Success` whose items the BFF cannot read is a `500`.
     */
    private async send(
        message: SvtSupervisorKafka.RunTestsMessage | SvtSupervisorKafka.CancelTestsMessage,
        waitMs: number,
    ): Promise<EpicSupervisorTestsResult> {
        if (!this.states.isOnline()) {
            throw new ServiceUnavailableException(EpicSupervisorSvc.NOT_RUNNING_MESSAGE)
        }
        let data: SvtSupervisorKafka.TestResultsReplyMessageData
        try {
            data = await firstValueFrom(this.kafka.request<SvtSupervisorKafka.TestResultsReplyMessageData>(message, waitMs))
        }
        catch (error) {
            if (error instanceof EpicSupervisorNoReplyError) {
                throw new ServiceUnavailableException(error.message)
            }
            throw error
        }
        const items = readEpicSupervisorTestResults(data)
        if (!items) {
            throw new InternalServerErrorException(EpicSupervisorSvc.UNREADABLE_REPLY_MESSAGE)
        }
        return { items }
    }

}
