import { EpicTestProcessingReplyStatus, EpicTestProcessingState } from 'svt-ts-types'

import { SVT_SUPERVISOR_AGENTS_NOT_READY, SvtSupervisorAgentReply } from '../agents'
import { errorText } from '../kafka'

import { SVT_SUPERVISOR_SETUPS_TEXT as TEXT } from './svt-supervisor-setups-texts'


/**
 * What the answer of a `StartTest` means to the Supervisor (D14 of #471):
 *
 * - `accepted`: `Success`; the setup is busy with the test;
 * - `final`: `Unauthorized`, `Forbidden`, `NotFound`, `Conflict`: this test will not start as it is;
 * - `locked`: `Locked`: the setup is busy (somebody started a test directly, or the agent still ends the last one);
 * - `later`: `BadRequest`, `UnexpectedError`, `Unavailable` (also a status that the contract does not have), no answer
 *   in time, the client not ready: nothing is recorded, and the Supervisor tries again.
 */
export type SvtSupervisorStartOutcome =
    | { kind: 'accepted' }
    | { kind: 'final'; status: string; message: string }
    | { kind: 'locked'; message: string }
    | { kind: 'later'; reason: string }

/** The statuses of a `StartTest` after which the test will not start as it is. */
const FINAL: readonly string[] = [
    EpicTestProcessingReplyStatus.Unauthorized,
    EpicTestProcessingReplyStatus.Forbidden,
    EpicTestProcessingReplyStatus.NotFound,
    EpicTestProcessingReplyStatus.Conflict,
]

/** What the answer of a `StartTest` (a reply, or why none came) means. */
export function svtSupervisorStartOutcome(
    answer: { reply: SvtSupervisorAgentReply } | { error: unknown },
    testSetupId: number,
    testId: number,
): SvtSupervisorStartOutcome {
    if ('error' in answer) {
        return {
            kind: 'later',
            reason: errorText(answer.error) === SVT_SUPERVISOR_AGENTS_NOT_READY ? TEXT.notConnected : TEXT.noAnswer(testSetupId, testId),
        }
    }
    const reply = answer.reply as Partial<SvtSupervisorAgentReply> | null | undefined
    if (typeof reply !== 'object' || reply === null || typeof reply.status !== 'string') {
        // An answer that is no envelope: as no answer.
        return { kind: 'later', reason: TEXT.noAnswer(testSetupId, testId) }
    }
    const { status, error } = reply
    const message = (typeof error?.message === 'string' && error.message) || String(status)
    if (status === EpicTestProcessingReplyStatus.Success) {
        return { kind: 'accepted' }
    }
    if (FINAL.includes(status)) {
        return { kind: 'final', status: String(status), message }
    }
    if (status === EpicTestProcessingReplyStatus.Locked) {
        return { kind: 'locked', message }
    }
    return { kind: 'later', reason: message }
}

/** The state of an agent shows the test: in `current` (it runs there) or in `last` (it ran there and its finish is in the DB). */
export function svtSupervisorAgentShows(state: EpicTestProcessingState, testId: number): boolean {
    return state.current?.testId === testId || state.last?.testId === testId
}
