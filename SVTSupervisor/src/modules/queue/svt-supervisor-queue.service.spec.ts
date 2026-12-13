// @vitest-environment node
import { Logger } from '@nestjs/common'
import { EpicKafkaReplyStatus } from 'svt-ts-types/kafka'
import { MockInstance } from 'vitest'

import { dbReply } from '../db/testing'
import { SvtSupervisorSetupsHarness } from '../setups/testing'

import { readSvtSupervisorQueue } from './svt-supervisor-queue.models'


const flush = () => vi.advanceTimersByTimeAsync(0)

/** The read of the queue: the split by setup, the order, a read asked for during a read, the DB agent away, `db` of the state. */
describe('SvtSupervisorQueue', () => {

    let harness: SvtSupervisorSetupsHarness
    let warn: MockInstance<Logger['warn']>

    beforeEach(() => {
        vi.useFakeTimers({ now: new Date('2026-12-13T10:00:00.000Z') })
        vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
        vi.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined)
        warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
        harness = new SvtSupervisorSetupsHarness({ retryMs: 10_000, queueLimit: 1000 }, 30_000)
    })

    afterEach(async () => {
        await harness.close()
        vi.restoreAllMocks()
        vi.useRealTimers()
    })

    it('reads with the pager of queueLimit and no filter, splits the tests by setup in their order, and writes db and queue', async () => {
        await harness.queueTests(2, [21, 22])
        await harness.queueTests(1, [13, 11])
        await harness.queueTests(2, [20])
        harness.activate()
        await flush()

        expect(harness.db.sent('GetSvtTestQueue')).toEqual([
            { type: 'GetSvtTestQueue', data: { pager: { limit: 1000, offset: 0 } }, options: {} },
        ])
        const read = harness.queue.last!
        expect([...read.setups.entries()]).toEqual([
            [2, [{ testId: 21, queuedByUserId: 2 }, { testId: 22, queuedByUserId: 2 }, { testId: 20, queuedByUserId: 2 }]],
            [1, [{ testId: 11, queuedByUserId: 2 }, { testId: 13, queuedByUserId: 2 }]],
        ])
        expect(read).toMatchObject({ total: 5, got: 5, at: '2026-12-13T10:00:00.000Z' })
        expect(harness.state.current.db).toEqual({ reachable: true, checkedAt: '2026-12-13T10:00:00.000Z', lastError: null })
        expect(harness.state.current.queue).toEqual({ readAt: '2026-12-13T10:00:00.000Z', waiting: 5 })
    })

    it('reads nothing in a standby instance, and when the instance works, every SVT_SUPERVISOR_QUEUE_READ_MS; keeps the last '
        + 'read when it stops working', async () => {
        harness.queue.request()
        await vi.advanceTimersByTimeAsync(60_000)
        expect(harness.db.sent('GetSvtTestQueue')).toHaveLength(0)

        harness.activate()
        await flush()
        await vi.advanceTimersByTimeAsync(60_000)
        expect(harness.db.sent('GetSvtTestQueue')).toHaveLength(3)

        harness.instance.assigned([])
        await vi.advanceTimersByTimeAsync(60_000)
        expect(harness.db.sent('GetSvtTestQueue')).toHaveLength(3)
        expect(harness.queue.last).not.toBeNull()
    })

    it('runs one read at a time: requests during a read make one more read after it, which began after them', async () => {
        harness.db.defer('GetSvtTestQueue')
        harness.activate()
        await flush()
        const before = harness.queue.mark()
        harness.queue.request()
        harness.queue.request()
        harness.queue.request()
        expect(harness.db.sent('GetSvtTestQueue')).toHaveLength(1)

        harness.db.deferred[0].release()
        await flush()
        expect(harness.db.sent('GetSvtTestQueue')).toHaveLength(2)
        expect(harness.queue.last!.began).toBeLessThan(before)
        harness.db.deferred[1].release()
        await flush()
        expect(harness.db.sent('GetSvtTestQueue')).toHaveLength(2)
        expect(harness.queue.last!.began).toBeGreaterThan(before)
    })

    it('while the DB agent does not answer: keeps the last queue, says why in db, tries again after retryMs; back again', async () => {
        await harness.queueTests(1, [11])
        harness.activate()
        await flush()

        vi.setSystemTime(new Date('2026-12-13T10:01:00.000Z'))
        harness.db.answer('GetSvtTestQueue', () => Promise.reject(new Error('The DB agent did not answer within 5000 ms')))
        harness.queue.request()
        await flush()
        expect(harness.queue.failure).toBe('The DB agent did not answer within 5000 ms')
        expect(harness.queue.last?.total).toBe(1)
        expect(harness.state.current.db).toEqual({
            reachable: false,
            checkedAt: '2026-12-13T10:01:00.000Z',
            lastError: 'The DB agent did not answer within 5000 ms',
        })
        expect(harness.state.current.queue).toEqual({ readAt: '2026-12-13T10:00:00.000Z', waiting: 1 })

        harness.db.answer('GetSvtTestQueue', () => dbReply('GetSvtTestQueueReply', EpicKafkaReplyStatus.BadRequest, null, 'Error: x'))
        await vi.advanceTimersByTimeAsync(10_000)
        expect(harness.db.sent('GetSvtTestQueue')).toHaveLength(3)
        expect(harness.state.current.db.lastError).toBe('The DB agent answered BadRequest: Error: x')

        harness.db.ready = false
        await vi.advanceTimersByTimeAsync(10_000)
        expect(harness.state.current.db.lastError).toBe('The DB client is not ready')
        harness.db.answerByRules('GetSvtTestQueue')
        harness.db.ready = true
        await flush()
        expect(harness.queue.failure).toBeNull()
        expect(harness.state.current.db).toMatchObject({ reachable: true, lastError: null })
        expect(warn.mock.calls.filter(([line]) => String(line).startsWith('The queue cannot be read'))).toHaveLength(1)
    })

    it('says once that tests wait behind the limit of a read', async () => {
        harness = new SvtSupervisorSetupsHarness({ queueLimit: 2 })
        await harness.queueTests(1, [11, 12, 13])
        harness.activate()
        await flush()
        harness.queue.request()
        await flush()

        expect(harness.queue.last).toMatchObject({ total: 3, got: 2 })
        expect(harness.state.current.queue.waiting).toBe(3)
        expect(warn.mock.calls.map(([line]) => String(line)).filter((line) => line.includes('more than the 2'))).toEqual([
            '3 tests wait, more than the 2 that one read of the queue takes: a test setup whose waiting tests are all behind them '
            + 'waits until the queue is shorter',
        ])
    })

    it('takes only data that it can read', () => {
        const reply = (data: unknown) => dbReply('GetSvtTestQueueReply', EpicKafkaReplyStatus.Success, data as Record<string, unknown>)
        const item = (testSetupId: unknown, id: unknown, queuedByUserId: unknown = 2) => ({ testSetupId, test: { id, queuedByUserId } })
        for (const data of [
            null,
            { items: [] },
            { items: {}, totalCount: 0 },
            { items: [item('1', 11)], totalCount: 1 },
            { items: [item(1, 0)], totalCount: 1 },
            { items: [item(1, 11, 'ada')], totalCount: 1 },
            { items: [item(1, 11), item(2, 11)], totalCount: 2 },
        ]) {
            expect(readSvtSupervisorQueue(reply(data)), JSON.stringify(data)).toEqual({
                error: 'The DB agent sent data that the Supervisor cannot read',
            })
        }
        expect(readSvtSupervisorQueue(reply({ items: [item(1, 11, null)], totalCount: 4 }))).toEqual({
            setups: new Map([[1, [{ testId: 11, queuedByUserId: null }]]]),
            total: 4,
            got: 1,
        })
    })

})
