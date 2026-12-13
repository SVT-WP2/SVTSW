import { EPIC_TEST_PROCESSING_REPLY_CODE, EpicTestProcessingPhase, EpicTestProcessingReplyStatus } from 'svt-ts-types'
import { SvtTestProcessingAgentKafka } from 'svt-ts-types/kafka'

import {
    SVT_SUPERVISOR_AGENTS_NOT_READY,
    SvtSupervisorAgentReply,
    SvtSupervisorAgentRequestOptions,
    SvtSupervisorAgentsClient,
} from '../svt-supervisor-agents-client'


/** One request that the fake got. */
export type SvtSupervisorFakeAgentRequest = {
    type: SvtTestProcessingAgentKafka.MessageType
    data: SvtTestProcessingAgentKafka.SetupRequestData & Record<string, unknown>
    options: SvtSupervisorAgentRequestOptions
}

/** How the fake answers: a reply, a promise of one, or an error (a rejection: no reply). */
export type SvtSupervisorFakeAgentAnswer = (
    request: SvtSupervisorFakeAgentRequest,
) => SvtSupervisorAgentReply | Promise<SvtSupervisorAgentReply>

/** A request whose answer the spec gives later ({@link SvtSupervisorFakeAgentsClient.defer}). */
export type SvtSupervisorDeferredAgentRequest = SvtSupervisorFakeAgentRequest & {
    /** Answers with this reply. */
    reply: (reply: SvtSupervisorAgentReply) => void
    /** Answers with no reply (as a request that timed out). */
    fail: (error?: Error) => void
}

/**
 * A client of the agents in memory, for tests: it records every request and answers as an agent that takes every test
 * (`StartTest`: `Success` `{ testId, acceptedAt }`; `AbortTest`: `Success` `{ testId, phase: 'aborting' }`), unless a
 * spec says otherwise with {@link answer}, {@link hang} or {@link defer}. `ready` false makes it reject as the real client
 * does before it can send; setting it back to true tells the listeners of `onReady`.
 */
export class SvtSupervisorFakeAgentsClient extends SvtSupervisorAgentsClient {

    readonly requests: SvtSupervisorFakeAgentRequest[] = []
    /** The requests of the types of {@link defer} that wait for their answer, in their order. */
    readonly deferred: SvtSupervisorDeferredAgentRequest[] = []
    private readyNow = true
    private readonly answers = new Map<string, SvtSupervisorFakeAgentAnswer>()

    get ready(): boolean {
        return this.readyNow
    }

    set ready(ready: boolean) {
        const became = ready && !this.readyNow
        this.readyNow = ready
        if (became) {
            this.notifyReady()
        }
    }

    override get isReady(): boolean {
        return this.readyNow
    }

    /** Answers every request of this type with the function. */
    answer(type: string, answer: SvtSupervisorFakeAgentAnswer): void {
        this.answers.set(type, answer)
    }

    /** Answers the requests of this type by the default answer again. */
    answerByRules(type: string): void {
        this.answers.delete(type)
    }

    /** Requests of this type never get a reply (the real client would time out). */
    hang(type: string): void {
        this.answers.set(type, () => new Promise<never>(() => undefined))
    }

    /** Requests of this type wait in {@link deferred} until the spec answers them. */
    defer(type: string): void {
        this.answers.set(type, (request) => new Promise<SvtSupervisorAgentReply>((resolve, reject) => {
            this.deferred.push({
                ...request,
                reply: resolve,
                fail: (error = new Error(`The agent of test setup ${request.data.testSetupId} did not answer`)) => reject(error),
            })
        }))
    }

    /** The requests of a type, in their order. */
    sent(type: string): SvtSupervisorFakeAgentRequest[] {
        return this.requests.filter((request) => request.type === type)
    }

    request(
        type: SvtTestProcessingAgentKafka.MessageType,
        data: SvtTestProcessingAgentKafka.SetupRequestData & Record<string, unknown>,
        options: SvtSupervisorAgentRequestOptions,
    ): Promise<SvtSupervisorAgentReply> {
        const request = { type, data: structuredClone(data), options: { ...options } }
        this.requests.push(request)
        if (!this.ready) {
            return Promise.reject(new Error(SVT_SUPERVISOR_AGENTS_NOT_READY))
        }
        const answer = this.answers.get(type)
        if (answer) {
            try {
                return Promise.resolve(answer(request))
            }
            catch (error) {
                return Promise.reject(error instanceof Error ? error : new Error(String(error)))
            }
        }
        const testId = Number(data['testId'])
        switch (type) {
            case SvtTestProcessingAgentKafka.MessageType.StartTest:
                return Promise.resolve(agentReply(type, EpicTestProcessingReplyStatus.Success, {
                    testId,
                    acceptedAt: '2026-12-13T10:00:00.000Z',
                }))
            case SvtTestProcessingAgentKafka.MessageType.AbortTest:
                return Promise.resolve(agentReply(type, EpicTestProcessingReplyStatus.Success, {
                    testId,
                    phase: EpicTestProcessingPhase.Aborting,
                }))
            default:
                return Promise.resolve(agentReply(type, EpicTestProcessingReplyStatus.BadRequest, null, `Unknown request type: ${type}`))
        }
    }

}

/** A reply of the agent of a test setup to a request of `requestType`, as the agent writes it (the code of the status). */
export function agentReply(
    requestType: string,
    status: EpicTestProcessingReplyStatus,
    data: Record<string, any> | null = null,
    message = '',
): SvtSupervisorAgentReply {
    return {
        type: `${requestType}Reply`,
        status,
        data: status === EpicTestProcessingReplyStatus.Success ? data : null,
        error: { code: EPIC_TEST_PROCESSING_REPLY_CODE[status], message },
    }
}
