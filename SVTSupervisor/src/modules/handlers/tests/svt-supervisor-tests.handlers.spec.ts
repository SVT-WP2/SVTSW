// @vitest-environment node
import { Logger } from '@nestjs/common'
import { DiscoveryService } from '@nestjs/core'
import {
    EpicSvtTestResultStatus,
    EpicSvtTestState,
    EpicTestProcessingPhase,
    EpicTestProcessingReplyStatus,
    SvtUserRole,
} from 'svt-ts-types'
import { EpicKafkaReplyStatus } from 'svt-ts-types/kafka'

import { SvtSupervisorAccess } from '../../access'
import { agentReply, fakeCurrentTest } from '../../agents/testing'
import { svtSupervisorReplyProblems } from '../../contract'
import { dbReply, fakeUser } from '../../db/testing'
import { SvtSupervisorDispatcher, SvtSupervisorReply } from '../../dispatch'
import { SvtSupervisorSetupsHarness } from '../../setups/testing'
import { SvtSupervisorUsers } from '../../users'

import { SvtSupervisorTestsHandlers } from './svt-supervisor-tests.handlers'


const A = 1
const B = 2
const flush = () => vi.advanceTimersByTimeAsync(0)

/**
 * `RunTests` and `CancelTests` through the dispatcher, with the queue and the loops of the setups on the fake clients
 * (fake timers): the checks and their texts, every row of both tables, the order of the items, and the races of a cancel
 * against a start. Every reply is checked against the contract.
 */
describe('SvtSupervisorTestsHandlers', () => {

    let harness: SvtSupervisorSetupsHarness
    let dispatcher: SvtSupervisorDispatcher

    beforeEach(() => {
        vi.useFakeTimers({ now: new Date('2026-12-13T10:00:00.000Z') })
        vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
        vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
        vi.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined)
        harness = new SvtSupervisorSetupsHarness({ cancelStartWaitMs: 10_000, abortWaitMs: 10_000, startWaitMs: 30_000 })
        harness.db.setUser(fakeUser({ id: 2, role: SvtUserRole.User }))
        harness.db.setUser(fakeUser({ id: 3, role: SvtUserRole.User }))
        const handlers = new SvtSupervisorTestsHandlers(
            new SvtSupervisorAccess(new SvtSupervisorUsers(harness.db)),
            harness.db,
            harness.agents,
            harness.client,
            harness.setups,
            harness.settings,
        )
        dispatcher = new SvtSupervisorDispatcher({ getProviders: () => [] } as unknown as DiscoveryService)
        for (const definition of handlers.getHandlerDefinitions()) {
            dispatcher.register(definition)
        }
    })

    afterEach(async () => {
        await harness.close()
        vi.restoreAllMocks()
        vi.useRealTimers()
    })

    /** Sends a request through the dispatcher and waits for its reply, which fits the contract. */
    async function send(type: string, data: unknown, user: string | 'none' = '2'): Promise<SvtSupervisorReply> {
        const userId = user === 'none' ? undefined : user
        const pending = dispatcher.handle({ type, data, userId, correlationId: 'c-1', receivedAt: new Date() })
        let reply: SvtSupervisorReply | undefined
        void pending.then((value) => {
            reply = value
        })
        for (let tries = 0; reply === undefined && tries < 100; tries++) {
            await vi.advanceTimersByTimeAsync(1000)
        }
        expect(svtSupervisorReplyProblems(type, reply)).toEqual([])
        return reply!
    }

    const items = (reply: SvtSupervisorReply) => (reply.data as { items: unknown[] }).items

    /**
     * A CancelTests of user 2 through the dispatcher, without a wait: the spec plays what happens meanwhile. Its reply fits
     * the contract.
     */
    async function cancel(testIds = [11]): Promise<SvtSupervisorReply> {
        const reply = await dispatcher.handle({
            type: 'CancelTests',
            data: { testIds },
            userId: '2',
            correlationId: 'c',
            receivedAt: new Date(),
        })
        expect(svtSupervisorReplyProblems('CancelTests', reply)).toEqual([])
        return reply
    }

    /** Time passes while the agent of A sends its state (the same) every 5 s, as an agent does. */
    async function alive(ms: number): Promise<void> {
        for (let done = 0; done < ms; done += 500) {
            await vi.advanceTimersByTimeAsync(Math.min(500, ms - done))
            if ((Date.now() / 500) % 10 === 0) {
                harness.agentSends(A)
            }
        }
    }

    describe('the checks of both', () => {

        for (const type of ['RunTests', 'CancelTests']) {
            it(`${type}: refuses data.testIds that is not 1 to 100 different test ids, and another key, before the user`, async () => {
                for (const data of [
                    {},
                    { testIds: [] },
                    { testIds: 5 },
                    { testIds: [1, 1] },
                    { testIds: [0] },
                    { testIds: [2147483648] },
                    { testIds: [1.5] },
                    { testIds: ['1'] },
                    { testIds: Array.from({ length: 101 }, (_, index) => index + 1) },
                ]) {
                    expect(await send(type, data, 'none'), JSON.stringify(data)).toEqual({
                        type: `${type}Reply`,
                        status: 'BadRequest',
                        data: null,
                        error: { code: 400, message: 'data.testIds must be a list of 1 to 100 different test ids' },
                    })
                }
                expect((await send(type, { testIds: [1], testSetupId: 1 })).error).toEqual({
                    code: 400,
                    message: `data has a key that ${type} does not take: testSetupId. Send only testIds`,
                })
                expect((await send(type, { testIds: Array.from({ length: 100 }, (_, index) => index + 1) }, '2')).status).toBe('Success')
                expect(harness.db.sent('QueueSvtTests').length + harness.db.sent('FinishQueuedSvtTests').length).toBe(1)
            })

            it(`${type}: needs a user with the role User (401, 403, 503)`, async () => {
                harness.db.setUser(fakeUser({ id: 4, role: SvtUserRole.User, isActive: false }))
                expect((await send(type, { testIds: [1] }, 'none')).error.message).toBe(`${type} needs a user: send the header svt_userId`)
                expect((await send(type, { testIds: [1] }, '9')).error).toEqual({ code: 401, message: 'Unknown user: 9' })
                expect((await send(type, { testIds: [1] }, '4')).error).toEqual({ code: 403, message: 'User 4 is switched off' })
                harness.db.ready = false
                expect((await send(type, { testIds: [1] }, '3')).error).toEqual({
                    code: 503,
                    message: 'The DB agent does not answer: the user 3 cannot be checked',
                })
                expect(harness.db.sent('QueueSvtTests')).toEqual([])
                expect(harness.db.sent('FinishQueuedSvtTests')).toEqual([])
            })
        }

    })

    describe('RunTests', () => {

        it('queues with the user in the header, answers one item per test in the order of the request, and reads the queue', async () => {
            harness.db.addTest(11, A)
            harness.db.addTest(12, A, { queuedAt: '2026-12-13T09:00:00.000Z', queuedByUserId: 3 })
            harness.db.addTest(13, B, { startedAt: '2026-12-13T09:00:00.000Z' })
            harness.db.addTest(14, B, { testResultStatus: EpicSvtTestResultStatus.Cancelled })
            harness.db.addTest(15, B)
            harness.activate()
            await flush()
            const reads = harness.db.sent('GetSvtTestQueue').length

            const reply = await send('RunTests', { testIds: [15, 99, 12, 13, 14, 11] })

            expect(harness.db.sent('QueueSvtTests')).toEqual([{
                type: 'QueueSvtTests',
                data: { ids: [15, 99, 12, 13, 14, 11] },
                options: { userId: 2 },
            }])
            expect(items(reply)).toEqual([
                { testId: 15, outcome: 'queued', testSetupId: B, message: null },
                { testId: 99, outcome: 'refused', testSetupId: null, message: 'Test 99 is not in the database: check the id of the test' },
                { testId: 12, outcome: 'refused', testSetupId: A, message: 'Test 12 is in the queue already' },
                { testId: 13, outcome: 'refused', testSetupId: B, message: 'Test 13 runs already' },
                {
                    testId: 14,
                    outcome: 'refused',
                    testSetupId: B,
                    message: 'Test 14 has ended (CANCELLED): a test runs once; create a new test to run it again',
                },
                { testId: 11, outcome: 'queued', testSetupId: A, message: null },
            ])
            expect(harness.db.sent('GetSvtTestQueue').length).toBeGreaterThan(reads)
            expect(harness.setup(A)).toMatchObject({ waiting: 2, next: [12, 11] })
        })

        it('503 when the DB agent does not answer, or answers another status; the queue is read again anyway', async () => {
            harness.activate()
            await flush()
            harness.db.answer('QueueSvtTests', () => Promise.reject(new Error('The DB agent did not answer within 5000 ms')))
            expect((await send('RunTests', { testIds: [1] })).error).toEqual({
                code: 503,
                message: 'The DB agent did not answer: the tests may be in the queue or not. Look at the list of the tests, and send the '
                    + 'request again for those that are still pending',
            })
            harness.db.answer('QueueSvtTests', () => dbReply('QueueSvtTestsReply', EpicKafkaReplyStatus.UnexpectedError, null,
                'The DB is away'))
            expect((await send('RunTests', { testIds: [1] })).error).toEqual({
                code: 503,
                message: 'The DB agent answered UnexpectedError (The DB is away): the tests were not queued. Send the request again',
            })
            expect(harness.db.sent('GetSvtTestQueue').length).toBeGreaterThanOrEqual(3)
        })

    })

    describe('CancelTests', () => {

        it('ends waiting tests as CANCELLED in one request, and answers every row of its table in the order of the request', async () => {
            harness.db.addTest(13, A)
            harness.db.addTest(14, A, { testResultStatus: EpicSvtTestResultStatus.Error })
            await harness.queueTests(A, [11, 12])
            harness.agentSends(A, { current: fakeCurrentTest(77) })
            harness.activate()
            await flush()

            const reply = await send('CancelTests', { testIds: [12, 99, 13, 14, 11] }, '3')

            expect(harness.db.sent('FinishQueuedSvtTests')).toEqual([{
                type: 'FinishQueuedSvtTests',
                data: { ids: [12, 99, 13, 14, 11], testResultStatus: 'CANCELLED', resultMessage: 'Cancelled in the queue by user 3' },
                options: {},
            }])
            expect(items(reply)).toEqual([
                { testId: 12, outcome: 'cancelled', testSetupId: A, message: null },
                { testId: 99, outcome: 'refused', testSetupId: null, message: 'Test 99 is not in the database: check the id of the test' },
                { testId: 13, outcome: 'refused', testSetupId: A, message: 'Test 13 is not in the queue: nothing to cancel' },
                { testId: 14, outcome: 'refused', testSetupId: A, message: 'Test 14 has ended already (ERROR)' },
                { testId: 11, outcome: 'cancelled', testSetupId: A, message: null },
            ])
            expect(harness.db.stateOf(11)).toBe(EpicSvtTestState.Cancelled)
            expect(harness.client.sent('AbortTest')).toEqual([])
            await flush()
            expect(harness.setup(A)).toMatchObject({ waiting: 0, next: [] })
        })

        it('aborts a running test with the user of the request: aborting, a refusal of the agent, no agent, no answer', async () => {
            for (const [testId, setup] of [[31, A], [32, B], [33, 3], [34, 4]]) {
                harness.db.addTest(testId, setup, { startedAt: '2026-12-13T09:00:00.000Z' })
            }
            harness.agentSends(A, { current: fakeCurrentTest(31) })
            harness.agentSends(B, { current: fakeCurrentTest(77) })
            harness.agentSends(4, { current: fakeCurrentTest(34) })
            harness.client.answer('AbortTest', ({ data }) => {
                if (data.testSetupId === B) {
                    return agentReply('AbortTest', EpicTestProcessingReplyStatus.Conflict, null, 'Test 32 does not run on test setup 2: '
                        + 'it has ended, or it was never started here. See the state of the setup')
                }
                if (data.testSetupId === 4) {
                    return Promise.reject(new Error('The agent of test setup 4 did not answer within 10000 ms'))
                }
                return agentReply('AbortTest', EpicTestProcessingReplyStatus.Success, { testId: data['testId'], phase: 'aborting' })
            })
            harness.activate()
            await flush()

            const reply = await send('CancelTests', { testIds: [31, 32, 33, 34] })

            expect(items(reply)).toEqual([
                { testId: 31, outcome: 'aborting', testSetupId: A, message: null },
                {
                    testId: 32,
                    outcome: 'refused',
                    testSetupId: B,
                    message: 'Test 32 does not run on test setup 2: it has ended, or it was never started here. See the state of the setup',
                },
                { testId: 33, outcome: 'refused', testSetupId: 3, message: 'No agent serves test setup 3 now: test 33 cannot be aborted' },
                {
                    testId: 34,
                    outcome: 'refused',
                    testSetupId: 4,
                    message: 'The agent of test setup 4 does not answer: test 34 may be aborting or not; see the state of the setup',
                },
            ])
            expect(harness.client.sent('AbortTest').map(({ data, options }) => [data, options])).toEqual([
                [{ testSetupId: A, testId: 31 }, { userId: 2, waitMs: 10_000 }],
                [{ testSetupId: B, testId: 32 }, { userId: 2, waitMs: 10_000 }],
                [{ testSetupId: 4, testId: 34 }, { userId: 2, waitMs: 10_000 }],
            ])
        })

        it('sends the aborts of two setups at the same time', async () => {
            harness.db.addTest(31, A, { startedAt: '2026-12-13T09:00:00.000Z' })
            harness.db.addTest(32, B, { startedAt: '2026-12-13T09:00:00.000Z' })
            harness.agentSends(A, { current: fakeCurrentTest(31) })
            harness.agentSends(B, { current: fakeCurrentTest(32) })
            harness.client.defer('AbortTest')
            harness.activate()
            await flush()

            const pending = cancel([31, 32])
            await flush()
            expect(harness.client.deferred.map(({ data }) => data['testId'])).toEqual([31, 32])
            for (const deferred of harness.client.deferred) {
                deferred.reply(agentReply('AbortTest', EpicTestProcessingReplyStatus.Success, { testId: deferred.data['testId'],
                    phase: EpicTestProcessingPhase.Aborting }))
            }
            expect(items(await pending).map((each) => (each as { outcome: string }).outcome)).toEqual(['aborting', 'aborting'])
        })

        it('503 when the DB agent does not answer, or answers another status', async () => {
            harness.activate()
            await flush()
            harness.db.hang('FinishQueuedSvtTests')
            harness.db.answer('FinishQueuedSvtTests', () => Promise.reject(new Error('The DB agent did not answer within 5000 ms')))
            expect((await send('CancelTests', { testIds: [1] })).error).toEqual({
                code: 503,
                message: 'The DB agent did not answer: the tests may be cancelled or not. Look at the list of the tests, and cancel again '
                    + 'those that still wait',
            })
            harness.db.answer('FinishQueuedSvtTests', () => dbReply('FinishQueuedSvtTestsReply', EpicKafkaReplyStatus.BadRequest, null,
                'data: ids must be a list of 1 to 100 different test ids'))
            expect((await send('CancelTests', { testIds: [1] })).error.message).toBe('The DB agent answered BadRequest (data: ids must be '
                + 'a list of 1 to 100 different test ids): the tests may be cancelled or not. Look at the list of the tests, and cancel '
                + 'again those that still wait')
        })

        it('starts no noted test while the request is served, and starts the next one after the reply', async () => {
            await harness.queueTests(A, [11, 12])
            harness.agentSends(A, { current: fakeCurrentTest(77) })
            harness.db.defer('FinishQueuedSvtTests', 'release')
            harness.activate()
            await flush()

            const pending = cancel([11])
            await flush()
            // The setup gets free while the cancel waits for the DB agent: 11 is noted, and 12 is not taken before it.
            harness.agentSends(A, { current: null })
            await vi.advanceTimersByTimeAsync(3000)
            expect(harness.starts()).toEqual([])

            harness.db.deferred[0].release()
            expect(items(await pending)).toEqual([{ testId: 11, outcome: 'cancelled', testSetupId: A, message: null }])
            await flush()
            expect(harness.starts()).toEqual(['1:12'])
        })

        describe('a test that its agent refused for good, whose write of ERROR fails', () => {

            beforeEach(async () => {
                await harness.queueTests(A, [11, 12])
                harness.client.answer('StartTest', ({ data }) => data['testId'] === 11
                    ? agentReply('StartTest', EpicTestProcessingReplyStatus.Conflict, null, 'no family')
                    : agentReply('StartTest', EpicTestProcessingReplyStatus.Success, { testId: data['testId'] }))
            })

            it('a retry of the write falls inside the CancelTests: it waits for the note, the cancel wins, and the next test '
                + 'starts', async () => {
                harness.db.answer('FinishQueuedSvtTests', () => Promise.reject(new Error('The DB agent did not answer within 5000 ms')))
                harness.agentSends(A)
                harness.activate()
                await flush()
                expect(harness.setup(A)?.hold?.reason).toContain('could not be recorded')
                // The CANCELLED write waits in the DB agent across the retry of the ERROR write at 10 s.
                harness.db.defer('FinishQueuedSvtTests', 'release')
                await alive(9_000)
                const pending = cancel()
                await alive(2_000)
                const sent = harness.db.sent('FinishQueuedSvtTests').map(({ data }) => data['testResultStatus'])
                for (const each of harness.db.deferred) {
                    each.release()
                }
                harness.db.answerByRules('FinishQueuedSvtTests')
                const reply = await pending
                await alive(12_000)

                expect(sent).toEqual(['ERROR', 'CANCELLED'])
                expect(harness.db.sent('FinishQueuedSvtTests').map(({ data }) => data['testResultStatus'])).toEqual(['ERROR', 'CANCELLED'])
                expect(items(reply)).toEqual([{ testId: 11, outcome: 'cancelled', testSetupId: A, message: null }])
                expect(harness.db.stateOf(11)).toBe(EpicSvtTestState.Cancelled)
                expect(harness.starts()).toEqual(['1:11', '1:12'])
            })

            it('every write of ERROR fails and the CANCELLED one works: the write is dropped, the hold names no gone test, and '
                + 'the next test starts', async () => {
                harness.db.answer('FinishQueuedSvtTests', (request) => {
                    if (request.data['testResultStatus'] === 'ERROR') {
                        return Promise.reject(new Error('The DB agent did not answer within 5000 ms'))
                    }
                    harness.db.answerByRules('FinishQueuedSvtTests')
                    const reply = harness.db.request('FinishQueuedSvtTests', request.data, request.options)
                    harness.db.answer('FinishQueuedSvtTests', () => Promise.reject(new Error('The DB agent did not answer within 5000 ms')))
                    return reply
                })
                harness.agentSends(A)
                harness.activate()
                await flush()
                await alive(5_000)

                const reply = await cancel()
                expect(items(reply)).toEqual([{ testId: 11, outcome: 'cancelled', testSetupId: A, message: null }])
                await alive(2_000)
                expect(harness.db.stateOf(11)).toBe(EpicSvtTestState.Cancelled)
                expect(harness.starts()).toEqual(['1:11', '1:12'])
                expect(harness.setup(A)).toMatchObject({ phase: 'running', testId: 12, hold: null })
            })

        })

        describe('a test whose StartTest waits for its answer', () => {

            beforeEach(async () => {
                await harness.queueTests(A, [11, 12])
                harness.client.defer('StartTest')
                harness.agentSends(A)
                harness.activate()
                await flush()
                expect(harness.starts()).toEqual(['1:11'])
            })

            it('accepted: no FinishQueuedSvtTests for it, AbortTest at once, aborting', async () => {
                const pending = cancel()
                await vi.advanceTimersByTimeAsync(2000)
                expect(harness.db.sent('FinishQueuedSvtTests')).toEqual([])
                harness.db.startTest(11)
                harness.client.deferred[0].reply(agentReply('StartTest', EpicTestProcessingReplyStatus.Success, { testId: 11 }))
                harness.agentSends(A, { current: fakeCurrentTest(11) })

                expect(items(await pending)).toEqual([{ testId: 11, outcome: 'aborting', testSetupId: A, message: null }])
                expect(harness.db.sent('FinishQueuedSvtTests')).toEqual([])
                expect(harness.client.sent('AbortTest')).toHaveLength(1)
            })

            it('refused: the DB decides, and ends it as CANCELLED (no ERROR for a test that the cancel names)', async () => {
                const pending = cancel()
                await flush()
                harness.client.deferred[0].reply(agentReply('StartTest', EpicTestProcessingReplyStatus.Conflict, null, 'no family'))

                expect(items(await pending)).toEqual([{ testId: 11, outcome: 'cancelled', testSetupId: A, message: null }])
                expect(harness.db.sent('FinishQueuedSvtTests').map(({ data }) => data['testResultStatus'])).toEqual(['CANCELLED'])
                expect(harness.db.stateOf(11)).toBe(EpicSvtTestState.Cancelled)
                await flush()
                expect(harness.starts()).toEqual(['1:11', '1:12'])
            })

            it('no answer within cancelStartWaitMs, the start recorded before the write: notQueued RUNNING, so it is aborted', async () => {
                const pending = cancel()
                await vi.advanceTimersByTimeAsync(9000)
                harness.db.startTest(11)
                harness.agentSends(A, { current: fakeCurrentTest(11) })
                await vi.advanceTimersByTimeAsync(1100)

                expect(items(await pending)).toEqual([{ testId: 11, outcome: 'aborting', testSetupId: A, message: null }])
                expect(harness.db.stateOf(11)).toBe(EpicSvtTestState.Running)
                expect(harness.client.sent('AbortTest')).toHaveLength(1)
            })

            it('no answer within cancelStartWaitMs, the start comes after the write: the DB refuses it, the test never runs', async () => {
                const pending = cancel()
                await vi.advanceTimersByTimeAsync(10_100)
                expect(items(await pending)).toEqual([{ testId: 11, outcome: 'cancelled', testSetupId: A, message: null }])

                // The agent tries to record the start now: refused, and it answers 503 (later).
                expect(harness.db.startTest(11).status).toBe('BadRequest')
                harness.client.deferred[0].reply(agentReply('StartTest', EpicTestProcessingReplyStatus.Unavailable, null, 'The DB agent '
                    + 'refused the start of test 11 (BadRequest: Test 11 has a result already (CANCELLED): it cannot be started): the '
                    + 'test does not run'))
                await vi.advanceTimersByTimeAsync(10_100)
                expect(harness.db.stateOf(11)).toBe(EpicSvtTestState.Cancelled)
                harness.client.answerByRules('StartTest')
                harness.agentSends(A)
                await flush()
                expect(harness.starts()).toEqual(['1:11', '1:12'])
            })

            it('sends no request to the DB agent when no id is left', async () => {
                const pending = cancel()
                await flush()
                harness.client.deferred[0].reply(agentReply('StartTest', EpicTestProcessingReplyStatus.Success, { testId: 11 }))
                harness.agentSends(A, { current: fakeCurrentTest(11) })

                expect(items(await pending)).toEqual([{ testId: 11, outcome: 'aborting', testSetupId: A, message: null }])
                expect(harness.db.sent('FinishQueuedSvtTests')).toEqual([])
            })

        })

    })

})
