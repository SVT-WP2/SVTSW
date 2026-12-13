// @vitest-environment node
import { Logger } from '@nestjs/common'
import { EpicSvtTestResultStatus, EpicSvtTestState, EpicTestProcessingReplyStatus } from 'svt-ts-types'
import { EpicKafkaReplyStatus } from 'svt-ts-types/kafka'

import { agentReply, fakeCurrentTest, fakeLastTest } from '../agents/testing'
import { dbReply } from '../db/testing'

import { SvtSupervisorSetupsHarness } from './testing'


const A = 1
const B = 2
const START = 'StartTest'
const flush = () => vi.advanceTimersByTimeAsync(0)

/**
 * The loop of a setup, with the fake clients and fake timers: the rule of a start point by point, each row of the table of
 * the answers of `StartTest`, the hold after a `Success`, the write of `ERROR`, the agents, the instance, the phases and
 * the texts of `hold`. Every state is checked against the contract (`harness.setup`).
 */
describe('SvtSupervisorSetups', () => {

    let harness: SvtSupervisorSetupsHarness

    beforeEach(() => {
        vi.useFakeTimers({ now: new Date('2026-12-13T10:00:00.000Z') })
        vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
        vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
        vi.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined)
        harness = new SvtSupervisorSetupsHarness({ agentOnlineMs: 15_000, retryMs: 10_000, startWaitMs: 30_000 })
    })

    afterEach(async () => {
        await harness.close()
        vi.restoreAllMocks()
        vi.useRealTimers()
    })

    /** Both agents online and free, the instance active, the queue read. */
    async function ready(...setups: number[]): Promise<void> {
        for (const setup of setups) {
            harness.agentSends(setup)
        }
        harness.activate()
        await flush()
    }

    /** The agent of the setup shows the test running, then ended (`last`), as a real agent does. */
    async function runs(setup: number, testId: number): Promise<void> {
        harness.db.startTest(testId)
        harness.agentSends(setup, { current: fakeCurrentTest(testId) })
        await flush()
    }

    async function ends(setup: number, testId: number, status = EpicSvtTestResultStatus.Success): Promise<void> {
        harness.db.finishTest(testId, status)
        harness.agentSends(setup, { current: null, last: fakeLastTest(testId, status) })
        await flush()
    }

    describe('the rule of a start', () => {

        it('starts the first waiting test of a free setup, with the user who queued it (D6), and shows it starting', async () => {
            await harness.queueTests(A, [11, 12], 7)
            harness.client.defer(START)
            await ready(A)

            expect(harness.client.sent(START)).toEqual([{
                type: 'StartTest',
                data: { testSetupId: A, testId: 11 },
                options: { userId: 7, waitMs: 30_000 },
            }])
            expect(harness.setup(A)).toMatchObject({ phase: 'starting', testId: 11, waiting: 2, next: [11, 12], hold: null })
        })

        it('1: starts nothing while the instance is not active, and stops when it gives its work up', async () => {
            await harness.queueTests(A, [11])
            harness.agentSends(A)
            await flush()
            expect(harness.starts()).toEqual([])
            expect(harness.db.sent('GetSvtTestQueue')).toEqual([])

            harness.instance.assigned([])
            await flush()
            expect(harness.starts()).toEqual([])
        })

        it('1: starts nothing while the instance lost the partition for a moment, and goes on when it has it again', async () => {
            await harness.queueTests(A, [11, 12])
            await ready(A)
            await runs(A, 11)
            harness.instance.left()
            await ends(A, 11)
            await vi.advanceTimersByTimeAsync(5000)
            expect(harness.starts()).toEqual(['1:11'])

            harness.activate()
            await flush()
            expect(harness.starts()).toEqual(['1:11', '1:12'])
        })

        it('1: starts nothing while the client of the agents is not ready, says so, and starts when it is ready', async () => {
            await harness.queueTests(A, [11])
            harness.client.ready = false
            await ready(A)

            expect(harness.starts()).toEqual([])
            expect(harness.setup(A)).toMatchObject({
                phase: 'waiting',
                hold: { reason: 'The Supervisor is not connected to the agents yet', since: '2026-12-13T10:00:00.000Z' },
            })
            harness.client.ready = true
            await flush()
            expect(harness.starts()).toEqual(['1:11'])
        })

        it('1: starts nothing while the DB client is not ready, and reads and starts when it is ready', async () => {
            await harness.queueTests(A, [11])
            harness.db.ready = false
            await ready(A)
            expect(harness.starts()).toEqual([])

            harness.db.ready = true
            await flush()
            expect(harness.starts()).toEqual(['1:11'])
        })

        it('1: starts nothing while the DB client is not ready, also after a read that worked, and says why', async () => {
            await harness.queueTests(A, [11])
            harness.client.ready = false
            await ready(A)
            // A fresh read worked; the client of the agents is not ready: nothing starts.
            expect(harness.queue.failure).toBeNull()
            expect(harness.starts()).toEqual([])

            // The DB client goes away (a crash of its consumer), then the client of the agents gets ready.
            harness.db.ready = false
            harness.client.ready = true
            await flush()
            expect(harness.starts()).toEqual([])
            expect(harness.setup(A)).toMatchObject({
                phase: 'waiting',
                hold: { reason: 'The DB agent does not answer: the queue cannot be read' },
            })

            harness.db.ready = true
            await flush()
            expect(harness.starts()).toEqual(['1:11'])
        })

        it('2: starts nothing for an agent that was never seen, that is offline, or that shows a test in current', async () => {
            await harness.queueTests(A, [11])
            harness.activate()
            await flush()
            expect(harness.starts()).toEqual([])
            expect(harness.setup(A)).toMatchObject({
                agent: { seen: false, online: false, lastSeenAt: null },
                phase: 'waiting',
                waiting: 1,
                next: [11],
                hold: { reason: 'No agent of test setup 1 was seen since the Supervisor started' },
            })

            // A test that somebody started directly: the queue waits, and testId shows it.
            harness.agentSends(A, { current: fakeCurrentTest(99) })
            await flush()
            expect(harness.starts()).toEqual([])
            expect(harness.setup(A)).toMatchObject({ phase: 'running', testId: 99, waiting: 1, hold: null })

            await vi.advanceTimersByTimeAsync(15_000)
            expect(harness.setup(A)).toMatchObject({
                agent: { seen: true, online: false },
                phase: 'waiting',
                testId: null,
                hold: { reason: 'The agent of test setup 1 sent no state since 2026-12-13T10:00:00.000Z' },
            })

            harness.agentSends(A, { current: null, last: fakeLastTest(99) })
            await flush()
            expect(harness.starts()).toEqual(['1:11'])
        })

        it('3: sends no second StartTest while one waits for its answer, and none while the accepted test is not shown yet', async () => {
            await harness.queueTests(A, [11, 12])
            harness.client.defer(START)
            await ready(A)
            harness.agentSends(A)
            await vi.advanceTimersByTimeAsync(5000)
            expect(harness.starts()).toEqual(['1:11'])

            harness.db.startTest(11)
            harness.client.deferred[0].reply(agentReply('StartTest', EpicTestProcessingReplyStatus.Success, { testId: 11 }))
            await flush()
            // The state event of the agent may come after the reply: its last state still says that the setup is free.
            harness.agentSends(A)
            await flush()
            expect(harness.starts()).toEqual(['1:11'])
            expect(harness.setup(A)).toMatchObject({ phase: 'running', testId: 11, waiting: 1, next: [12] })

            await runs(A, 11)
            expect(harness.starts()).toEqual(['1:11'])
            await ends(A, 11)
            expect(harness.starts()).toEqual(['1:11', '1:12'])
        })

        it('4: never starts from an old read: a test that left current waits for a read that began after it', async () => {
            await harness.queueTests(A, [11, 12, 13])
            await ready(A)
            await runs(A, 11)
            harness.db.defer('GetSvtTestQueue')
            // A read that began while 11 ran: it still has 12 first.
            harness.queue.request()
            await flush()
            const [whileRunning] = harness.db.deferred

            await ends(A, 11)
            await runs(A, 12)
            await ends(A, 12)
            whileRunning.release()
            await flush()
            // 12 ran (somebody started it directly) after the read began: it is not started again from that read.
            expect(harness.starts()).toEqual(['1:11'])
            expect(harness.setup(A)).toMatchObject({ phase: 'idle', waiting: 2, next: [12, 13] })

            // The read that was asked for during the first one began after the end of 12.
            harness.db.answerByRules('GetSvtTestQueue')
            harness.db.deferred[1].release()
            await flush()
            expect(harness.starts()).toEqual(['1:11', '1:13'])
        })

        it('4: a read that began before a RunTests or a CancelTests counts as old for every setup', async () => {
            await harness.queueTests(A, [11])
            harness.agentSends(A, { current: fakeCurrentTest(99) })
            await ready(A)
            harness.db.defer('GetSvtTestQueue')
            harness.queue.request()
            await flush()
            harness.agentSends(A, { current: null, last: fakeLastTest(99) })
            await flush()
            harness.setups.learnedOfAll()
            harness.db.deferred[0].release()
            await flush()
            expect(harness.starts()).toEqual([])

            harness.db.answerByRules('GetSvtTestQueue')
            harness.db.deferred[1].release()
            await flush()
            expect(harness.starts()).toEqual(['1:11'])
        })

        it('4: a state that changes only last counts: a read that began before it is old', async () => {
            await harness.queueTests(A, [11, 12])
            harness.agentSends(A, { current: fakeCurrentTest(99) })
            await ready(A)
            harness.db.defer('GetSvtTestQueue')
            // A read begins: 11 waits first. Then 11 runs (started directly) and ends, and the states that the Supervisor
            // gets show only the end: current stays empty, last becomes 11.
            harness.agentSends(A, { current: null, last: fakeLastTest(99) })
            await flush()
            harness.db.startTest(11)
            harness.db.finishTest(11, EpicSvtTestResultStatus.Success)
            harness.agentSends(A, { current: null, last: fakeLastTest(11) })
            await flush()
            harness.db.deferred[0].release()
            await flush()
            expect(harness.starts()).toEqual([])

            harness.db.answerByRules('GetSvtTestQueue')
            harness.db.deferred[1].release()
            await flush()
            expect(harness.starts()).toEqual(['1:12'])
            expect(harness.db.sent('FinishQueuedSvtTests')).toEqual([])
        })

        it('4: an agent back online counts, also with the same state: a read that began while it was offline is old', async () => {
            await ready(A)
            await vi.advanceTimersByTimeAsync(15_000)
            expect(harness.setup(A)?.agent.online).toBe(false)
            // While the agent is offline, 11 is queued, and a read begins.
            await harness.queueTests(A, [11])
            harness.db.defer('GetSvtTestQueue')
            harness.queue.request()
            await flush()

            // Back online with the state it had: the read that began while it was offline does not start a test.
            harness.agentSends(A)
            await flush()
            harness.db.deferred[0].release()
            await flush()
            expect(harness.starts()).toEqual([])

            harness.db.answerByRules('GetSvtTestQueue')
            harness.db.deferred[1].release()
            await flush()
            expect(harness.starts()).toEqual(['1:11'])
        })

        it('4: a CancelTests makes the last read of every setup old at once, and asks for the read that the setups then use',
            async () => {
                await harness.queueTests(A, [11])
                await harness.queueTests(B, [21])
                harness.agentSends(A, { current: fakeCurrentTest(98) })
                harness.agentSends(B, { current: fakeCurrentTest(99) })
                await ready(A, B)
                harness.db.defer('GetSvtTestQueue')
                // B gets free; the read that this asks for begins after it, and before the cancel.
                harness.agentSends(B, { current: null, last: fakeLastTest(99) })
                await flush()
                expect(harness.db.deferred).toHaveLength(1)
                const note = harness.setups.note([11])
                harness.db.deferred[0].release()
                await flush()
                // The read began before the cancel: it counts as old for every setup (also for B, which the cancel does not
                // name).
                expect(harness.starts()).toEqual([])

                // The read that the note asked for: B starts; A is busy.
                harness.db.answerByRules('GetSvtTestQueue')
                harness.db.deferred[1].release()
                await flush()
                expect(harness.starts()).toEqual(['2:21'])
                note.end()
                await flush()
                expect(harness.starts()).toEqual(['2:21'])
            })

        it('5: sends no StartTest for a test that a CancelTests names, and does not start the next one meanwhile', async () => {
            await harness.queueTests(A, [11, 12])
            harness.agentSends(A, { current: fakeCurrentTest(99) })
            await ready(A)
            const note = harness.setups.note([11])
            harness.agentSends(A, { current: null })
            await vi.advanceTimersByTimeAsync(5000)
            expect(harness.starts()).toEqual([])

            note.end()
            await flush()
            expect(harness.starts()).toEqual(['1:11'])
        })

        it('two setups do not wait for each other', async () => {
            await harness.queueTests(A, [11, 12])
            await harness.queueTests(B, [21, 22])
            harness.client.answer(START, ({ data }) => data.testSetupId === A
                ? new Promise(() => undefined)
                : agentReply('StartTest', EpicTestProcessingReplyStatus.Success, { testId: data['testId'] }))
            await ready(A, B)
            await runs(B, 21)
            await ends(B, 21)

            expect(harness.starts()).toEqual(['1:11', '2:21', '2:22'])
            expect(harness.setup(A)).toMatchObject({ phase: 'starting', testId: 11 })
        })

    })

    describe('the answer of StartTest', () => {

        it('Success: holds the setup until the agent shows the test, even when the state came before the reply', async () => {
            await harness.queueTests(A, [11, 12])
            harness.client.defer(START)
            await ready(A)
            await runs(A, 11)
            await ends(A, 11)
            harness.client.deferred[0].reply(agentReply('StartTest', EpicTestProcessingReplyStatus.Success, { testId: 11 }))
            await flush()

            // The test showed (and ended) before the reply: no hold, the next one starts after a new read.
            expect(harness.starts()).toEqual(['1:11', '1:12'])
        })

        it('Success: a new run of the agent while the StartTest waited does not end the hold; one after the Success does',
            async () => {
                await harness.queueTests(A, [11, 12])
                harness.client.defer(START)
                await ready(A)
                expect(harness.starts()).toEqual(['1:11'])
                // The agent starts again, takes the request, records the start and answers; its state with 11 comes later.
                harness.agentSends(A, { seq: 1, agent: { version: '0.1.0', startedAt: '2026-12-13T10:00:01.000Z' } })
                await flush()
                harness.db.startTest(11)
                harness.client.deferred[0].reply(agentReply('StartTest', EpicTestProcessingReplyStatus.Success, { testId: 11 }))
                await flush()
                harness.agentSends(A)
                await flush()
                expect(harness.starts()).toEqual(['1:11'])
                expect(harness.setup(A)).toMatchObject({ phase: 'running', testId: 11 })

                harness.agentSends(A, { seq: 1, agent: { version: '0.1.0', startedAt: '2026-12-13T10:00:02.000Z' } })
                await flush()
                expect(harness.starts()).toEqual(['1:11', '1:12'])
            })

        it('Success: the hold ends with a new run of the agent', async () => {
            await harness.queueTests(A, [11, 12])
            await ready(A)
            harness.db.startTest(11)
            harness.agentSends(A)
            await flush()
            expect(harness.starts()).toEqual(['1:11'])

            harness.agentSends(A, { seq: 1, agent: { version: '0.1.0', startedAt: '2026-12-13T10:00:01.000Z' } })
            await flush()
            expect(harness.starts()).toEqual(['1:11', '1:12'])
        })

        it('Success: the hold ends after agentOnlineMs; then the state of the agent decides', async () => {
            await harness.queueTests(A, [11, 12])
            await ready(A)
            harness.db.startTest(11)
            for (let second = 1; second < 15; second++) {
                await vi.advanceTimersByTimeAsync(1000)
                harness.agentSends(A)
            }
            await flush()
            expect(harness.starts()).toEqual(['1:11'])
            expect(harness.setup(A)).toMatchObject({ phase: 'running', testId: 11 })

            await vi.advanceTimersByTimeAsync(1000)
            expect(harness.starts()).toEqual(['1:11', '1:12'])
        })

        for (const status of [
            EpicTestProcessingReplyStatus.Unauthorized,
            EpicTestProcessingReplyStatus.Forbidden,
            EpicTestProcessingReplyStatus.NotFound,
            EpicTestProcessingReplyStatus.Conflict,
        ]) {
            it(`${status}: ends the test with ERROR through FinishQueuedSvtTests, then starts the next test`, async () => {
                await harness.queueTests(A, [11, 12])
                harness.client.answer(START, ({ data }) => data['testId'] === 11
                    ? agentReply('StartTest', status, null, 'The test type "Sweep" has no family: \u0000no tool can run it')
                    : agentReply('StartTest', EpicTestProcessingReplyStatus.Success, { testId: data['testId'] }))
                await ready(A)

                expect(harness.db.sent('FinishQueuedSvtTests')).toEqual([{
                    type: 'FinishQueuedSvtTests',
                    data: {
                        ids: [11],
                        testResultStatus: 'ERROR',
                        resultMessage: 'The agent of test setup 1 refused the test: The test type "Sweep" has no family: no tool can run '
                            + 'it',
                    },
                    options: {},
                }])
                expect(harness.db.stateOf(11)).toBe(EpicSvtTestState.Error)
                expect(harness.starts()).toEqual(['1:11', '1:12'])
            })
        }

        it('Conflict: a test that has a start by now is not in the next read: nothing is written for it; the queue goes on',
            async () => {
                await harness.queueTests(A, [11, 12])
                harness.client.answer(START, ({ data }) => {
                    if (data['testId'] === 11) {
                        // Somebody started it directly meanwhile.
                        harness.db.startTest(11)
                        return agentReply('StartTest', EpicTestProcessingReplyStatus.Conflict, null, 'Test 11 was started already: ...')
                    }
                    return agentReply('StartTest', EpicTestProcessingReplyStatus.Success, { testId: data['testId'] })
                })
                await ready(A)

                expect(harness.db.sent('FinishQueuedSvtTests')).toEqual([])
                expect(harness.db.stateOf(11)).toBe(EpicSvtTestState.Running)
                expect(harness.starts()).toEqual(['1:11', '1:12'])
            })

        it('Conflict: a test that gets a start between the read and the write is left alone by the DB (notQueued)', async () => {
            await harness.queueTests(A, [11, 12])
            harness.client.answer(START, ({ data }) => data['testId'] === 11
                ? agentReply('StartTest', EpicTestProcessingReplyStatus.Conflict, null, 'Test 11 was started already: ...')
                : agentReply('StartTest', EpicTestProcessingReplyStatus.Success, { testId: data['testId'] }))
            harness.db.answer('FinishQueuedSvtTests', (request) => {
                // Somebody started it directly after the read that the write waited for.
                harness.db.startTest(11)
                harness.db.answerByRules('FinishQueuedSvtTests')
                return harness.db.request('FinishQueuedSvtTests', request.data)
            })
            await ready(A)

            // The write went (the fake records it, and the request of the DB agent that it makes): notQueued, RUNNING.
            expect(harness.db.sent('FinishQueuedSvtTests')[0].data).toMatchObject({ ids: [11], testResultStatus: 'ERROR' })
            expect(harness.db.stateOf(11)).toBe(EpicSvtTestState.Running)
            expect(harness.starts()).toEqual(['1:11', '1:12'])
        })

        it('Conflict: cuts the result message to 2000 characters, never in the middle of a character', async () => {
            await harness.queueTests(A, [11])
            const prefix = 'The agent of test setup 1 refused the test: '
            harness.client.answer(START, () => agentReply('StartTest', EpicTestProcessingReplyStatus.Conflict, null,
                `${'x'.repeat(2000 - prefix.length - 1)}\u{1F600}tail`))
            await ready(A)

            const message = String(harness.db.sent('FinishQueuedSvtTests')[0].data['resultMessage'])
            expect(message).toHaveLength(1999)
            expect(message.startsWith(prefix)).toBe(true)
        })

        it('Locked: records nothing, waits with the message while the setup shows free, and tries after the next state', async () => {
            await harness.queueTests(A, [11])
            harness.client.answer(START, () => agentReply('StartTest', EpicTestProcessingReplyStatus.Locked, null,
                'Test setup 1 runs test 99: wait until it has ended, or abort it'))
            await ready(A)
            await vi.advanceTimersByTimeAsync(4000)

            expect(harness.starts()).toEqual(['1:11'])
            expect(harness.db.sent('FinishQueuedSvtTests')).toEqual([])
            expect(harness.setup(A)).toMatchObject({
                phase: 'waiting',
                hold: { reason: 'Test setup 1 runs test 99: wait until it has ended, or abort it', since: '2026-12-13T10:00:00.000Z' },
            })

            harness.client.answerByRules(START)
            harness.agentSends(A)
            await flush()
            expect(harness.starts()).toEqual(['1:11', '1:11'])
        })

        it('Locked: the hold keeps its time while the setup stays busy over several tries', async () => {
            await harness.queueTests(A, [11])
            harness.client.answer(START, () => agentReply('StartTest', EpicTestProcessingReplyStatus.Locked, null, 'busy'))
            await ready(A)
            await vi.advanceTimersByTimeAsync(5000)
            harness.agentSends(A)
            await flush()

            expect(harness.starts()).toEqual(['1:11', '1:11'])
            expect(harness.setup(A)?.hold).toEqual({ reason: 'busy', since: '2026-12-13T10:00:00.000Z' })
        })

        for (const [what, answer, reason] of [
            ['BadRequest', () => agentReply('StartTest', EpicTestProcessingReplyStatus.BadRequest, null, 'data.testId must be ...'),
                'data.testId must be ...'],
            ['Unavailable', () => agentReply('StartTest', EpicTestProcessingReplyStatus.Unavailable, null,
                'Test setup 1 has no tool of the family "Dummy": add it to SVT_TEST_PROCESSING_AGENT_TOOLS of its agent'),
            'Test setup 1 has no tool of the family "Dummy": add it to SVT_TEST_PROCESSING_AGENT_TOOLS of its agent'],
            ['UnexpectedError', () => agentReply('StartTest', EpicTestProcessingReplyStatus.UnexpectedError, null,
                'Unexpected error while processing StartTest'), 'Unexpected error while processing StartTest'],
            ['no answer in time', () => Promise.reject(new Error('The agent of test setup 1 did not answer within 30000 ms')),
                'The agent of test setup 1 did not answer the start of test 11'],
        ] as const) {
            it(`${what}: records nothing, waits with the reason, and tries again after retryMs with a new read`, async () => {
                await harness.queueTests(A, [11])
                harness.client.answer(START, answer)
                await ready(A)
                expect(harness.setup(A)).toMatchObject({ phase: 'waiting', hold: { reason } })

                await vi.advanceTimersByTimeAsync(9900)
                expect(harness.starts()).toEqual(['1:11'])
                const reads = harness.db.sent('GetSvtTestQueue').length

                await vi.advanceTimersByTimeAsync(200)
                expect(harness.db.sent('GetSvtTestQueue').length).toBeGreaterThan(reads)
                expect(harness.starts()).toEqual(['1:11', '1:11'])
                expect(harness.db.sent('FinishQueuedSvtTests')).toEqual([])
            })
        }

        it('an answer that is no envelope: later, as no answer; the loop is not stuck', async () => {
            await harness.queueTests(A, [11])
            harness.client.answer(START, () => null as unknown as ReturnType<typeof agentReply>)
            await ready(A)
            expect(harness.setup(A)?.hold?.reason).toBe('The agent of test setup 1 did not answer the start of test 11')

            harness.client.answerByRules(START)
            await vi.advanceTimersByTimeAsync(10_000)
            expect(harness.starts()).toEqual(['1:11', '1:11'])
            expect(harness.setup(A)).toMatchObject({ phase: 'running', testId: 11 })
        })

        /** Ends 11 as a CancelTests does: the note, `CANCELLED` in the DB, the end of the note. */
        async function cancelled(testId: number): Promise<void> {
            const note = harness.setups.note([testId])
            await harness.db.request('FinishQueuedSvtTests', { ids: [testId], testResultStatus: 'CANCELLED', resultMessage: 'Cancelled' })
            note.end()
            await flush()
        }

        /**
         * The phase of A every 500 ms (its agent sends its state every 5 s), as `<phase>|<hold>|<starts>`: the setup never
         * shows `idle` while tests wait and the next one cannot start.
         */
        async function phases(ms: number): Promise<string[]> {
            const seen: string[] = []
            for (let done = 0; done < ms; done += 500) {
                await vi.advanceTimersByTimeAsync(500)
                if ((Date.now() / 500) % 10 === 0) {
                    // After its next state the setup is about to start the next test (a read that began after it).
                    harness.agentSends(A)
                    await flush()
                }
                const setup = harness.setup(A)!
                const line = `${setup.phase}|${setup.hold?.reason ?? '-'}|${harness.starts().join(',')}`
                if (seen.at(-1) !== line) {
                    seen.push(line)
                }
            }
            return seen
        }

        it('a "later" whose test left the queue ends with its wait: the next test starts with the next read, never idle',
            async () => {
                await harness.queueTests(A, [11, 12])
                harness.client.answer(START, ({ data }) => data['testId'] === 11
                    ? Promise.reject(new Error('The agent of test setup 1 did not answer within 30000 ms'))
                    : agentReply('StartTest', EpicTestProcessingReplyStatus.Success, { testId: data['testId'] }))
                await ready(A)
                expect(harness.setup(A)?.hold?.reason).toBe('The agent of test setup 1 did not answer the start of test 11')

                await cancelled(11)
                expect(harness.starts()).toEqual(['1:11', '1:12'])
                expect(harness.setup(A)).toMatchObject({ phase: 'running', testId: 12, hold: null })
                expect((await phases(12_000)).filter((line) => line.startsWith('idle'))).toEqual([])
            })

        it('a Locked whose test left the queue keeps its reason until the next state of the agent, then the next test '
            + 'starts; never idle meanwhile', async () => {
            await harness.queueTests(A, [11, 12])
            harness.client.answer(START, ({ data }) => data['testId'] === 11
                ? agentReply('StartTest', EpicTestProcessingReplyStatus.Locked, null, 'Test setup 1 runs test 99: wait until it has '
                    + 'ended, or abort it')
                : agentReply('StartTest', EpicTestProcessingReplyStatus.Success, { testId: data['testId'] }))
            await ready(A)

            await cancelled(11)
            expect(harness.setup(A)).toMatchObject({
                phase: 'waiting',
                next: [12],
                hold: { reason: 'Test setup 1 runs test 99: wait until it has ended, or abort it' },
            })
            const seen = await phases(6000)
            expect(seen.filter((line) => line.startsWith('idle'))).toEqual([])
            expect(seen.at(-1)).toBe('running|-|1:11,1:12')
        })

        it('the client not ready as it sends: later, with "not connected"', async () => {
            await harness.queueTests(A, [11])
            harness.client.answer(START, () => Promise.reject(new Error('The client of the agents is not ready')))
            await ready(A)

            expect(harness.setup(A)?.hold?.reason).toBe('The Supervisor is not connected to the agents yet')
        })

        it('a 503 for a test that was ended in the queue meanwhile: the next read has not got it, and the next test starts', async () => {
            await harness.queueTests(A, [11, 12])
            harness.client.answer(START, ({ data }) => {
                if (data['testId'] === 11) {
                    harness.db.finishTest(11, EpicSvtTestResultStatus.Cancelled, 'Cancelled in the queue by user 2')
                    return agentReply('StartTest', EpicTestProcessingReplyStatus.Unavailable, null, 'The DB agent refused the start of '
                        + 'test 11 (BadRequest: Test 11 has a result already (CANCELLED): it cannot be started): the test does not run')
                }
                return agentReply('StartTest', EpicTestProcessingReplyStatus.Success, { testId: data['testId'] })
            })
            await ready(A)
            await vi.advanceTimersByTimeAsync(10_100)

            expect(harness.starts()).toEqual(['1:11', '1:12'])
            expect(harness.db.sent('FinishQueuedSvtTests')).toEqual([])
            expect(harness.db.stateOf(11)).toBe(EpicSvtTestState.Cancelled)
        })

    })

    describe('the write of ERROR', () => {

        it('is tried again after retryMs when the DB agent does not answer or refuses, before any start of the setup', async () => {
            await harness.queueTests(A, [11, 12])
            harness.client.answer(START, ({ data }) => data['testId'] === 11
                ? agentReply('StartTest', EpicTestProcessingReplyStatus.Conflict, null, 'no family')
                : agentReply('StartTest', EpicTestProcessingReplyStatus.Success, { testId: data['testId'] }))
            harness.db.answer('FinishQueuedSvtTests', () => Promise.reject(new Error('The DB agent did not answer within 5000 ms')))
            await ready(A)

            expect(harness.setup(A)).toMatchObject({
                phase: 'waiting',
                hold: {
                    reason: 'The agent refused test 11, and its end with ERROR could not be recorded (The DB agent did not answer within '
                        + '5000 ms): the Supervisor tries again before it starts another test of this setup',
                },
            })
            harness.db.answer('FinishQueuedSvtTests', () => dbReply('FinishQueuedSvtTestsReply', EpicKafkaReplyStatus.UnexpectedError,
                null, 'The DB is away'))
            await vi.advanceTimersByTimeAsync(10_000)
            expect(harness.db.sent('FinishQueuedSvtTests')).toHaveLength(2)
            expect(harness.setup(A)?.hold?.reason).toContain('(The DB agent answered UnexpectedError: The DB is away)')
            expect(harness.starts()).toEqual(['1:11'])

            harness.db.answerByRules('FinishQueuedSvtTests')
            await vi.advanceTimersByTimeAsync(10_000)
            expect(harness.db.stateOf(11)).toBe(EpicSvtTestState.Error)
            // The agent sent no state for 15 s: it is offline. It is back.
            harness.agentSends(A)
            await flush()
            expect(harness.starts()).toEqual(['1:11', '1:12'])
        })

        it('goes while the queue cannot be read (the read after the answer failed): the DB decides', async () => {
            await harness.queueTests(A, [11, 12])
            harness.client.answer(START, ({ data }) => data['testId'] === 11
                ? agentReply('StartTest', EpicTestProcessingReplyStatus.Conflict, null, 'no family')
                : agentReply('StartTest', EpicTestProcessingReplyStatus.Success, { testId: data['testId'] }))
            harness.db.defer('GetSvtTestQueue', 'request')
            harness.agentSends(A)
            harness.activate()
            await flush()
            harness.db.deferred[0].release()
            await flush()
            expect(harness.starts()).toEqual(['1:11'])

            // The read after the answer fails: the write does not wait for a read that works.
            harness.db.deferred[1].fail()
            await flush()
            expect(harness.queue.failure).not.toBeNull()
            expect(harness.db.sent('FinishQueuedSvtTests').map(({ data }) => data['testResultStatus'])).toEqual(['ERROR'])
            expect(harness.db.stateOf(11)).toBe(EpicSvtTestState.Error)
            expect(harness.starts()).toEqual(['1:11'])
        })

        it('is sent once while it is on its way, whatever happens meanwhile', async () => {
            await harness.queueTests(A, [11, 12])
            harness.client.answer(START, ({ data }) => data['testId'] === 11
                ? agentReply('StartTest', EpicTestProcessingReplyStatus.Conflict, null, 'no family')
                : agentReply('StartTest', EpicTestProcessingReplyStatus.Success, { testId: data['testId'] }))
            harness.db.defer('FinishQueuedSvtTests', 'release')
            await ready(A)
            expect(harness.db.sent('FinishQueuedSvtTests')).toHaveLength(1)

            for (let second = 1; second <= 12; second++) {
                await vi.advanceTimersByTimeAsync(1000)
                harness.agentSends(A)
                harness.queue.request()
            }
            await flush()
            expect(harness.db.sent('FinishQueuedSvtTests')).toHaveLength(1)
            expect(harness.starts()).toEqual(['1:11'])

            harness.db.deferred[0].release()
            await flush()
            expect(harness.db.stateOf(11)).toBe(EpicSvtTestState.Error)
            expect(harness.starts()).toEqual(['1:11', '1:12'])
        })

        it('is not written for a test that a CancelTests names: the cancel ends it', async () => {
            await harness.queueTests(A, [11, 12])
            harness.client.defer(START)
            await ready(A)
            const note = harness.setups.note([11])
            harness.client.deferred[0].reply(agentReply('StartTest', EpicTestProcessingReplyStatus.Conflict, null, 'no family'))
            await vi.advanceTimersByTimeAsync(5000)

            expect(harness.db.sent('FinishQueuedSvtTests')).toEqual([])
            expect(harness.starts()).toEqual(['1:11'])
            note.end()
            await flush()
            // The cancel did not end it (say, its write failed): the test is still the first, and is tried again.
            expect(harness.starts()).toEqual(['1:11', '1:11'])
        })

    })

    describe('the instance and the agents', () => {

        it('the instance stops being active during a StartTest: its answer changes nothing, and nothing more is sent', async () => {
            await harness.queueTests(A, [11, 12])
            harness.client.defer(START)
            await ready(A)
            harness.instance.assigned([])
            harness.client.deferred[0].reply(agentReply('StartTest', EpicTestProcessingReplyStatus.Conflict, null, 'no family'))
            await vi.advanceTimersByTimeAsync(60_000)

            expect(harness.db.sent('FinishQueuedSvtTests')).toEqual([])
            expect(harness.starts()).toEqual(['1:11'])
            // The last state of a stop: the queue of the last read, no hold, nothing starting.
            expect(harness.setup(A)).toMatchObject({ phase: 'idle', testId: null, waiting: 2, next: [11, 12], hold: null })
        })

        it('an agent that goes offline and comes back: its queue waits with the reason, then goes on', async () => {
            await harness.queueTests(A, [11, 12])
            await ready(A)
            await runs(A, 11)
            await vi.advanceTimersByTimeAsync(15_000)
            expect(harness.setup(A)).toMatchObject({
                agent: { online: false },
                phase: 'waiting',
                hold: { reason: 'The agent of test setup 1 sent no state since 2026-12-13T10:00:00.000Z' },
            })

            harness.db.finishTest(11, EpicSvtTestResultStatus.Success)
            harness.agentSends(A, { current: null, last: fakeLastTest(11) })
            await flush()
            expect(harness.starts()).toEqual(['1:11', '1:12'])
        })

        it('a standby instance writes the setups of the agents, without a queue', async () => {
            await harness.queueTests(A, [11])
            harness.instance.assigned([])
            harness.agentSends(A, { current: fakeCurrentTest(11) })

            expect(harness.setup(A)).toEqual({
                testSetupId: A,
                agent: { seen: true, online: true, lastSeenAt: '2026-12-13T10:00:00.000Z' },
                phase: 'running',
                testId: 11,
                waiting: 0,
                next: [],
                hold: null,
            })
            expect(harness.db.sent('GetSvtTestQueue')).toEqual([])
        })

    })

    describe('the phases and the holds', () => {

        it('shows the setups of the seen agents and of the waiting tests, sorted, with waiting and the first nextLimit ids', async () => {
            harness = new SvtSupervisorSetupsHarness({ nextLimit: 2 })
            await harness.queueTests(5, [51, 52, 53])
            harness.agentSends(B, { current: fakeCurrentTest(77) })
            harness.agentSends(A)
            harness.activate()
            await flush()

            expect(harness.state.snapshot().setups.map(({ testSetupId, phase, testId, waiting, next }) => ({
                testSetupId, phase, testId, waiting, next,
            }))).toEqual([
                { testSetupId: 1, phase: 'idle', testId: null, waiting: 0, next: [] },
                { testSetupId: 2, phase: 'running', testId: 77, waiting: 0, next: [] },
                { testSetupId: 5, phase: 'waiting', testId: null, waiting: 3, next: [51, 52] },
            ])
            expect(harness.state.current.queue).toEqual({ readAt: '2026-12-13T10:00:00.000Z', waiting: 3 })
        })

        it('says when the queue cannot be read, keeps the last queue, and starts nothing until a read works', async () => {
            await harness.queueTests(A, [11])
            harness.agentSends(A, { current: fakeCurrentTest(99) })
            await ready(A)
            harness.db.answer('GetSvtTestQueue', () => dbReply('GetSvtTestQueueReply', EpicKafkaReplyStatus.UnexpectedError, null, 'no'))
            await ends(A, 99)

            expect(harness.starts()).toEqual([])
            expect(harness.setup(A)).toMatchObject({
                phase: 'waiting',
                waiting: 1,
                hold: { reason: 'The DB agent does not answer: the queue cannot be read' },
            })
            harness.db.answerByRules('GetSvtTestQueue')
            await vi.advanceTimersByTimeAsync(10_000)
            expect(harness.starts()).toEqual(['1:11'])
        })

        it('keeps the setup of a seen agent in the state, and drops a setup without an agent when nothing waits there', async () => {
            await harness.queueTests(5, [51])
            await ready(A)
            expect(harness.setup(5)).toBeDefined()

            harness.db.finishTest(51, EpicSvtTestResultStatus.Cancelled)
            harness.queue.request()
            await flush()
            expect(harness.setup(5)).toBeUndefined()
            expect(harness.setup(A)).toBeDefined()
        })

    })

})
