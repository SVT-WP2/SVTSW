import { Injectable } from '@nestjs/common'
import { SvtUserRole } from 'svt-ts-types'
import { SvtTestProcessingAgentKafka } from 'svt-ts-types/kafka'

import { SvtTestProcessingAgentAccess } from '../../access'
import {
    SvtTestProcessingAgentHandlerDefinition,
    SvtTestProcessingAgentHandlers,
    SvtTestProcessingAgentMessageHandlers,
    SvtTestProcessingAgentRequestError,
} from '../../dispatch'
import { SVT_TEST_PROCESSING_AGENT_RUN_TEXT as TEXT, SvtTestProcessingAgentRuns } from '../../run'


/** The keys that `data` of `StartTest` and `AbortTest` may have. */
const KEYS: readonly string[] = ['testSetupId', 'testId']

/**
 * Step 1 of `StartTest` and `AbortTest`: `data.testId` is an integer from 1 to 2147483647, and `data` has no other key
 * than `testSetupId` and `testId` (400). Returns the test id.
 */
export function svtTestProcessingAgentTestIdOf(type: string, data: Record<string, unknown>): number {
    const testId = data['testId']
    if (typeof testId !== 'number' || !Number.isInteger(testId) || testId < 1 || testId > SvtTestProcessingAgentKafka.MAX_ID) {
        throw SvtTestProcessingAgentRequestError.badRequest(TEXT.badTestId)
    }
    const unknown = Object.keys(data).find((key) => !KEYS.includes(key))
    if (unknown !== undefined) {
        throw SvtTestProcessingAgentRequestError.badRequest(TEXT.unknownKey(type, unknown))
    }
    return testId
}

/**
 * `StartTest` and `AbortTest` (#475). Each checks its `data` (400) and its user (the role `User` at least: 401, 403,
 * 503; D16), and hands the rest to `SvtTestProcessingAgentRuns`: the checks of the test and the slot, the run, the abort.
 */
@Injectable()
@SvtTestProcessingAgentHandlers()
export class SvtTestProcessingAgentTestsHandlers implements SvtTestProcessingAgentMessageHandlers {

    constructor(
        private readonly access: SvtTestProcessingAgentAccess,
        private readonly runs: SvtTestProcessingAgentRuns,
    ) {
    }

    getHandlerDefinitions(): SvtTestProcessingAgentHandlerDefinition<any, any>[] {
        const startTest: SvtTestProcessingAgentHandlerDefinition<
            SvtTestProcessingAgentKafka.StartTestMessageData,
            SvtTestProcessingAgentKafka.StartTestReplyMessageData
        > = {
            type: SvtTestProcessingAgentKafka.MessageType.StartTest,
            replyType: SvtTestProcessingAgentKafka.MessageType.StartTestReply,
            handle: async (data, context) => {
                const testId = svtTestProcessingAgentTestIdOf(context.type, data)
                const user = await this.access.require(context, SvtUserRole.User)
                return this.runs.startTest(testId, user.id)
            },
        }
        const abortTest: SvtTestProcessingAgentHandlerDefinition<
            SvtTestProcessingAgentKafka.AbortTestMessageData,
            SvtTestProcessingAgentKafka.AbortTestReplyMessageData
        > = {
            type: SvtTestProcessingAgentKafka.MessageType.AbortTest,
            replyType: SvtTestProcessingAgentKafka.MessageType.AbortTestReply,
            handle: async (data, context) => {
                const testId = svtTestProcessingAgentTestIdOf(context.type, data)
                await this.access.require(context, SvtUserRole.User)
                return this.runs.abortTest(testId)
            },
        }
        return [startTest, abortTest]
    }

}
