import { Inject, Injectable } from '@nestjs/common'
import {
    EpicSupervisorTestOutcome,
    EpicSupervisorTestResult,
    EpicSvtTestQueueOutcome,
    EpicSvtTestQueueResult,
    EpicSvtTestResultStatus,
    EpicSvtTestState,
    EpicTestProcessingReplyStatus,
    SvtUserRole,
} from 'svt-ts-types'
import { EpicKafkaReplyStatus, SvtDbAgentKafkaSvtTests, SvtSupervisorKafka, SvtTestProcessingAgentKafka } from 'svt-ts-types/kafka'

import { SvtSupervisorAccess } from '../../access'
import {
    SVT_SUPERVISOR_AGENTS_NOT_READY,
    SVT_SUPERVISOR_AGENTS_SETTINGS,
    SvtSupervisorAgents,
    SvtSupervisorAgentsClient,
    SvtSupervisorAgentsSettings,
} from '../../agents'
import { SvtSupervisorDbClient, SvtSupervisorDbReply } from '../../db'
import {
    SvtSupervisorHandlerDefinition,
    SvtSupervisorHandlers,
    SvtSupervisorMessageHandlers,
    SvtSupervisorRequestContext,
    SvtSupervisorRequestError,
} from '../../dispatch'
import { errorText } from '../../kafka'
import { SvtSupervisorSetups } from '../../setups'

import { SVT_SUPERVISOR_TESTS_TEXT as TEXT } from './svt-supervisor-tests-texts'


type TestIdsData = SvtSupervisorKafka.TestIdsMessageData
type ItemsData = SvtSupervisorKafka.TestResultsReplyMessageData

/** The states of a test that has ended: its result. */
const ENDED: readonly string[] = Object.values(EpicSvtTestResultStatus)

/**
 * `RunTests` and `CancelTests` (#486): the queue of each setup is in the DB (D2), and the DB guards it (D13). The answer
 * is per test (D12). Both need a user with the role `User` or above (D11).
 *
 * - **`RunTests`**: `QueueSvtTests` with the user in the header; one item per test from the outcome of the DB agent; the
 *   queue is read again. The Supervisor does not look at the test type, the family or the tools: the agent of the setup
 *   refuses a test that it cannot run, when its turn comes.
 * - **`CancelTests`**: the ids are noted at once (no `StartTest` for them, every last read counts as old); a test whose
 *   `StartTest` waits for its answer waits for it (at most `cancelStartWaitMs`); `FinishQueuedSvtTests` with
 *   `CANCELLED` for the rest (the DB decides: a test whose start was recorded first is `notQueued`, `RUNNING`, and a test
 *   ended so can never start); `AbortTest` for the running ones, the setups at the same time; the note ends, and the queue
 *   is read again.
 */
@Injectable()
@SvtSupervisorHandlers()
export class SvtSupervisorTestsHandlers implements SvtSupervisorMessageHandlers {

    constructor(
        private readonly access: SvtSupervisorAccess,
        private readonly db: SvtSupervisorDbClient,
        private readonly agents: SvtSupervisorAgents,
        private readonly agentsClient: SvtSupervisorAgentsClient,
        private readonly setups: SvtSupervisorSetups,
        @Inject(SVT_SUPERVISOR_AGENTS_SETTINGS) private readonly settings: SvtSupervisorAgentsSettings,
    ) {
    }

    getHandlerDefinitions(): SvtSupervisorHandlerDefinition<any, any>[] {
        const runTests: SvtSupervisorHandlerDefinition<Record<string, unknown>, ItemsData> = {
            type: SvtSupervisorKafka.MessageType.RunTests,
            replyType: SvtSupervisorKafka.MessageType.RunTestsReply,
            handle: (data, context) => this.runTests(data, context),
        }
        const cancelTests: SvtSupervisorHandlerDefinition<Record<string, unknown>, ItemsData> = {
            type: SvtSupervisorKafka.MessageType.CancelTests,
            replyType: SvtSupervisorKafka.MessageType.CancelTestsReply,
            handle: (data, context) => this.cancelTests(data, context),
        }
        return [runTests, cancelTests]
    }

    // RUN TESTS

    private async runTests(data: Record<string, unknown>, context: SvtSupervisorRequestContext): Promise<ItemsData> {
        const { testIds } = testIdsOf(data, context.type)
        const user = await this.access.require(context, SvtUserRole.User)
        try {
            let reply: SvtSupervisorDbReply
            try {
                const request: SvtDbAgentKafkaSvtTests.QueueSvtTestsMessageData = { ids: testIds }
                reply = await this.db.request(SvtDbAgentKafkaSvtTests.MessageType.QueueSvtTests, request, { userId: user.id })
            }
            catch {
                throw SvtSupervisorRequestError.unavailable(TEXT.queueNoAnswer)
            }
            if (typeof reply !== 'object' || reply === null) {
                throw SvtSupervisorRequestError.unavailable(TEXT.queueUnreadable)
            }
            if (reply.status !== EpicKafkaReplyStatus.Success) {
                throw SvtSupervisorRequestError.unavailable(TEXT.queueRefused(String(reply.status), reply.error?.message ?? ''))
            }
            const results = queueResultsOf(reply)
            if (!results) {
                throw SvtSupervisorRequestError.unavailable(TEXT.queueUnreadable)
            }
            return { items: testIds.map((testId) => runItem(testId, results.get(testId))) }
        }
        finally {
            // The queue is read again (not awaited): it may have changed, whatever the DB agent answered.
            this.setups.learnedOfAll()
        }
    }

    // CANCEL TESTS

    private async cancelTests(data: Record<string, unknown>, context: SvtSupervisorRequestContext): Promise<ItemsData> {
        const { testIds } = testIdsOf(data, context.type)
        const user = await this.access.require(context, SvtUserRole.User)
        // 3. Noted before anything else: from now on the loops send no StartTest for these tests.
        const note = this.setups.note(testIds)
        try {
            // 4. A test whose StartTest waits for its answer: accepted, it runs (step 6); else the DB decides (step 5).
            const accepted = await this.acceptedStarts(testIds)
            // 5. The rest ends in the queue, in one request.
            const left = testIds.filter((testId) => !accepted.has(testId))
            const results = left.length ? await this.finishQueued(left, user.id) : new Map<number, EpicSvtTestQueueResult>()
            // 6. The items; the aborts of the running tests, all at the same time.
            const items = await Promise.all(testIds.map((testId) => {
                const testSetupId = accepted.get(testId)
                return testSetupId === undefined
                    ? this.cancelItem(testId, results.get(testId), user.id)
                    : this.abort(testId, testSetupId, user.id)
            }))
            return { items }
        }
        finally {
            // 7. The note ends, and the queue is read again (not awaited); then the reply is sent.
            note.end()
        }
    }

    /** The tests of the request whose `StartTest` waits for its answer and is accepted within `cancelStartWaitMs`, with their setups. */
    private async acceptedStarts(testIds: number[]): Promise<Map<number, number>> {
        const accepted = new Map<number, number>()
        await Promise.all(testIds.map(async (testId) => {
            const start = this.setups.startOf(testId)
            if (start && await within(start.answer, this.settings.cancelStartWaitMs)) {
                accepted.set(testId, start.testSetupId)
            }
        }))
        return accepted
    }

    private async finishQueued(testIds: number[], userId: number): Promise<Map<number, EpicSvtTestQueueResult>> {
        let reply: SvtSupervisorDbReply
        try {
            const request: SvtDbAgentKafkaSvtTests.FinishQueuedSvtTestsMessageData = {
                ids: testIds,
                testResultStatus: EpicSvtTestResultStatus.Cancelled,
                resultMessage: TEXT.cancelledBy(userId),
            }
            reply = await this.db.request(SvtDbAgentKafkaSvtTests.MessageType.FinishQueuedSvtTests, request)
        }
        catch {
            throw SvtSupervisorRequestError.unavailable(TEXT.cancelNoAnswer)
        }
        if (typeof reply !== 'object' || reply === null) {
            throw SvtSupervisorRequestError.unavailable(TEXT.cancelUnreadable)
        }
        if (reply.status !== EpicKafkaReplyStatus.Success) {
            throw SvtSupervisorRequestError.unavailable(TEXT.cancelRefused(String(reply.status), reply.error?.message ?? ''))
        }
        const results = queueResultsOf(reply)
        if (!results) {
            throw SvtSupervisorRequestError.unavailable(TEXT.cancelUnreadable)
        }
        return results
    }

    /** The item of a test that went through `FinishQueuedSvtTests`; a running test is aborted. */
    private cancelItem(testId: number, result: EpicSvtTestQueueResult | undefined, userId: number): Promise<EpicSupervisorTestResult> {
        if (result?.outcome === EpicSvtTestQueueOutcome.Finished) {
            return Promise.resolve(item(testId, EpicSupervisorTestOutcome.Cancelled, result.testSetupId))
        }
        if (result?.outcome === EpicSvtTestQueueOutcome.NotFound) {
            return Promise.resolve(item(testId, EpicSupervisorTestOutcome.Refused, null, TEXT.notFound(testId)))
        }
        if (result?.outcome === EpicSvtTestQueueOutcome.NotQueued) {
            const state = String(result.state)
            if (state === EpicSvtTestState.Running && result.testSetupId !== null) {
                return this.abort(testId, result.testSetupId, userId)
            }
            if (state === EpicSvtTestState.Pending) {
                return Promise.resolve(item(testId, EpicSupervisorTestOutcome.Refused, result.testSetupId, TEXT.notQueuedNow(testId)))
            }
            if (ENDED.includes(state)) {
                const message = TEXT.endedAlready(testId, state)
                return Promise.resolve(item(testId, EpicSupervisorTestOutcome.Refused, result.testSetupId, message))
            }
        }
        return Promise.resolve(unexpected(testId, result))
    }

    /** `AbortTest` to the agent of the setup, with the user of the `CancelTests`. */
    private async abort(testId: number, testSetupId: number, userId: number): Promise<EpicSupervisorTestResult> {
        if (!this.agents.agent(testSetupId)?.online) {
            return item(testId, EpicSupervisorTestOutcome.Refused, testSetupId, TEXT.noAgent(testSetupId, testId))
        }
        try {
            const data: SvtTestProcessingAgentKafka.AbortTestMessageData = { testSetupId, testId }
            const reply = await this.agentsClient.request(SvtTestProcessingAgentKafka.MessageType.AbortTest, data, {
                userId,
                waitMs: this.settings.abortWaitMs,
            })
            if (typeof reply !== 'object' || reply === null || typeof reply.status !== 'string') {
                return item(testId, EpicSupervisorTestOutcome.Refused, testSetupId, TEXT.abortNoAnswer(testSetupId, testId))
            }
            return reply.status === EpicTestProcessingReplyStatus.Success
                ? item(testId, EpicSupervisorTestOutcome.Aborting, testSetupId)
                : item(testId, EpicSupervisorTestOutcome.Refused, testSetupId, reply.error?.message || String(reply.status))
        }
        catch (error) {
            const message = errorText(error) === SVT_SUPERVISOR_AGENTS_NOT_READY
                ? TEXT.abortNotConnected(testId)
                : TEXT.abortNoAnswer(testSetupId, testId)
            return item(testId, EpicSupervisorTestOutcome.Refused, testSetupId, message)
        }
    }

}

/** `data.testIds` of a `RunTests` or `CancelTests`: 1 to 100 different integers from 1 to 2147483647, and no other key. */
export function testIdsOf(data: Record<string, unknown>, type: string): TestIdsData {
    const testIds = data['testIds']
    const fits = Array.isArray(testIds) && testIds.length >= 1 && testIds.length <= SvtSupervisorKafka.MAX_TEST_IDS
        && testIds.every((testId) => Number.isInteger(testId) && (testId as number) >= 1 && (testId as number) <= SvtSupervisorKafka.MAX_ID)
        && new Set(testIds).size === testIds.length
    if (!fits) {
        throw SvtSupervisorRequestError.badRequest(TEXT.badTestIds)
    }
    const extra = Object.keys(data).find((key) => key !== 'testIds')
    if (extra !== undefined) {
        throw SvtSupervisorRequestError.badRequest(TEXT.unknownKey(type, extra))
    }
    return { testIds: testIds as number[] }
}

/** The item of a test of `RunTests` by the outcome of `QueueSvtTests`. */
function runItem(testId: number, result: EpicSvtTestQueueResult | undefined): EpicSupervisorTestResult {
    switch (result?.outcome) {
        case EpicSvtTestQueueOutcome.Queued:
            return item(testId, EpicSupervisorTestOutcome.Queued, result.testSetupId)
        case EpicSvtTestQueueOutcome.NotFound:
            return item(testId, EpicSupervisorTestOutcome.Refused, null, TEXT.notFound(testId))
        case EpicSvtTestQueueOutcome.NotPending: {
            const state = String(result.state)
            if (state === EpicSvtTestState.Queued) {
                return item(testId, EpicSupervisorTestOutcome.Refused, result.testSetupId, TEXT.inQueue(testId))
            }
            if (state === EpicSvtTestState.Running) {
                return item(testId, EpicSupervisorTestOutcome.Refused, result.testSetupId, TEXT.runs(testId))
            }
            if (ENDED.includes(state)) {
                return item(testId, EpicSupervisorTestOutcome.Refused, result.testSetupId, TEXT.ended(testId, state))
            }
            return unexpected(testId, result)
        }
        default:
            return unexpected(testId, result)
    }
}

function item(
    testId: number,
    outcome: EpicSupervisorTestOutcome,
    testSetupId: number | null,
    message: string | null = null,
): EpicSupervisorTestResult {
    return { testId, outcome, testSetupId, message }
}

function unexpected(testId: number, result: EpicSvtTestQueueResult | undefined): EpicSupervisorTestResult {
    return item(testId, EpicSupervisorTestOutcome.Refused, result?.testSetupId ?? null,
        TEXT.unexpected(testId, result ? String(result.outcome) : 'no item', result ? String(result.state) : 'none'))
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The items of a reply of `QueueSvtTests` or `FinishQueuedSvtTests` by id; `null` for data that cannot be read. */
function queueResultsOf(reply: SvtSupervisorDbReply): Map<number, EpicSvtTestQueueResult> | null {
    const items = isRecord(reply.data) ? reply.data['items'] : undefined
    if (!Array.isArray(items)) {
        return null
    }
    const results = new Map<number, EpicSvtTestQueueResult>()
    for (const each of items as unknown[]) {
        if (!isRecord(each) || !Number.isInteger(each['id']) || typeof each['outcome'] !== 'string'
            || (each['state'] !== null && typeof each['state'] !== 'string')
            || (each['testSetupId'] !== null && !Number.isInteger(each['testSetupId']))) {
            return null
        }
        results.set(each['id'] as number, each as unknown as EpicSvtTestQueueResult)
    }
    return results
}

/** `true` when the promise resolves to `true` within `ms`; `false` when it resolves otherwise, or not in time. */
async function within(answer: Promise<boolean>, ms: number): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), ms)
    })
    try {
        return await Promise.race([answer, late])
    }
    finally {
        clearTimeout(timer)
    }
}
