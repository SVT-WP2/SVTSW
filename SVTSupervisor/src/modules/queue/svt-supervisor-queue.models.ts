import { EpicKafkaReplyStatus } from 'svt-ts-types/kafka'

import { SvtSupervisorDbReply } from '../db'


/** One waiting test of the queue, as the Supervisor reads it: its id and the user who queued it (D6). */
export type SvtSupervisorQueuedTest = {
    testId: number
    /** `queuedByUserId` of the test: `StartTest` goes with this user. `null` for a test that has no such user. */
    queuedByUserId: number | null
}

/** One read of the queue that the DB agent answered. */
export type SvtSupervisorQueueRead = {
    /** The number of the read (`SvtSupervisorQueue.mark()` as it began): it began after every mark with a lower number. */
    began: number
    /** When it began. */
    at: string
    /** The waiting tests of each setup, in the order of the queue (`queuedAt`, then `id`). */
    setups: ReadonlyMap<number, readonly SvtSupervisorQueuedTest[]>
    /** All waiting tests (`totalCount`), also those behind the limit of the read. */
    total: number
    /** The number of waiting tests that the read got (at most `queueLimit`). */
    got: number
}

/** The text of a read whose data the Supervisor cannot read. */
export const SVT_SUPERVISOR_QUEUE_UNREADABLE = 'The DB agent sent data that the Supervisor cannot read'

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isId(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 2147483647
}

/**
 * The waiting tests of a reply of `GetSvtTestQueue`, split by setup in their order; or why it cannot be taken: another
 * status than `Success` (`The DB agent answered <status>: <message>`), or data that the Supervisor cannot read (no list
 * `items` of `{ testSetupId, test: { id, queuedByUserId } }` with ids, no integer `totalCount`, a test twice).
 */
export function readSvtSupervisorQueue(
    reply: SvtSupervisorDbReply,
): { setups: Map<number, SvtSupervisorQueuedTest[]>; total: number; got: number } | { error: string } {
    if (typeof reply !== 'object' || reply === null) {
        return { error: SVT_SUPERVISOR_QUEUE_UNREADABLE }
    }
    if (reply.status !== EpicKafkaReplyStatus.Success) {
        const message = reply.error?.message ? `: ${reply.error.message}` : ''
        return { error: `The DB agent answered ${String(reply.status)}${message}` }
    }
    const data = reply.data as unknown
    if (!isRecord(data) || !Array.isArray(data['items']) || !Number.isInteger(data['totalCount'])) {
        return { error: SVT_SUPERVISOR_QUEUE_UNREADABLE }
    }
    const setups = new Map<number, SvtSupervisorQueuedTest[]>()
    const seen = new Set<number>()
    for (const item of data['items'] as unknown[]) {
        const test = isRecord(item) ? item['test'] : null
        if (!isRecord(item) || !isId(item['testSetupId']) || !isRecord(test) || !isId(test['id'])
            || (test['queuedByUserId'] !== null && !isId(test['queuedByUserId'])) || seen.has(test['id'])) {
            return { error: SVT_SUPERVISOR_QUEUE_UNREADABLE }
        }
        seen.add(test['id'])
        const tests = setups.get(item['testSetupId']) ?? []
        tests.push({ testId: test['id'], queuedByUserId: test['queuedByUserId'] })
        setups.set(item['testSetupId'], tests)
    }
    return { setups, total: data['totalCount'] as number, got: seen.size }
}
