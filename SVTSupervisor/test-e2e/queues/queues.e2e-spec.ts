import { randomUUID } from 'node:crypto'

import { EpicSupervisorSetup, EpicSvtTestResultStatus, EpicTestProcessingReplyStatus, SvtUserRole } from 'svt-ts-types'
import { SvtSupervisorKafka } from 'svt-ts-types/kafka'

import { fakeUser, SvtSupervisorFakeDbClient } from '../../src/modules/db/testing'
import { SvtSupervisorE2eAgents, SvtSupervisorE2eKafka, SvtSupervisorTestSupervisor } from '../utils'


/**
 * The queues against a real broker (`SVT_SUPERVISOR_E2E_KAFKA=1`, the broker of `.env.test`): `RunTests`, `CancelTests`
 * and the loop of a setup, with the fake client of the DB agent (the queue in memory, by the rules of the DB agent) and
 * the real client of the agents. The spec plays the agents (`SvtSupervisorE2eAgents`): it answers `StartTest` and
 * `AbortTest` as an agent does, records the start and the finish of a test in the fake DB, and sends their state events;
 * the state event that shows a test comes 400 ms after the reply of its `StartTest` (the worst case). Every reply and
 * every state event is checked against the contract. Each case has setups of its own, which no other run uses.
 *
 * The waits of these Supervisors are short: an agent is offline after 3 s without a state, a `StartTest` waits 5 s, a
 * "later" waits 1 s, the queue is read every second (`.env.test`).
 */
const describeWithBroker = process.env.SVT_SUPERVISOR_E2E_KAFKA === '1' ? describe : describe.skip

const RUN = randomUUID().slice(0, 8)
const SETTINGS = {
    agentOnlineMs: 3000,
    consumerRetryMs: 1000,
    startWaitMs: 5000,
    abortWaitMs: 3000,
    cancelStartWaitMs: 3000,
    retryMs: 1000,
}
/** Ids of test setups and tests that no other run uses: from 1000000000 up, below the largest id, 2147483647. */
let nextId = 1_000_000_000 + Math.floor(Math.random() * 1_000_000_000)
const newId = () => nextId++
const USER = 2
const OTHER_USER = 3

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describeWithBroker('the queues of the Supervisor (e2e, a real broker)', () => {

    let kafka: SvtSupervisorE2eKafka
    let agents: SvtSupervisorE2eAgents
    let db: SvtSupervisorFakeDbClient
    let supervisor: SvtSupervisorTestSupervisor
    const started: SvtSupervisorTestSupervisor[] = []

    beforeAll(async () => {
        db = newDb()
        // The Supervisor creates the topics with their settings (on a new broker, before the consumers of the spec).
        supervisor = await start(`queues-${RUN}`, db)
        kafka = await SvtSupervisorE2eKafka.connect(RUN)
        agents = new SvtSupervisorE2eAgents(kafka.kafka, db)
        await agents.start()
        await kafka.waitUntilAnswered()
    }, 120_000)

    afterAll(async () => {
        await Promise.all(started.map((each) => each.stop().catch(() => undefined)))
        await agents?.stop()
        await kafka?.close()
    })

    function newDb(): SvtSupervisorFakeDbClient {
        const fake = new SvtSupervisorFakeDbClient()
        fake.setUser(fakeUser({ id: USER, role: SvtUserRole.User }))
        fake.setUser(fakeUser({ id: OTHER_USER, role: SvtUserRole.User }))
        return fake
    }

    async function start(version: string, fakeDb: SvtSupervisorFakeDbClient): Promise<SvtSupervisorTestSupervisor> {
        const each = await SvtSupervisorTestSupervisor.start({ APP_VERSION: version }, SETTINGS, fakeDb)
        started.push(each)
        return each
    }

    async function stop(each: SvtSupervisorTestSupervisor): Promise<void> {
        await each.stop()
        started.splice(started.indexOf(each), 1)
    }

    /** New tests of a setup in the fake DB, `PENDING`. */
    function tests(testSetupId: number, count: number): number[] {
        return Array.from({ length: count }, () => {
            const testId = newId()
            db.addTest(testId, testSetupId)
            return testId
        })
    }

    async function runTests(testIds: number[], userId = USER): Promise<unknown[]> {
        const reply = await kafka.request(SvtSupervisorKafka.MessageType.RunTests, { testIds }, String(userId))
        expect(reply.status).toBe('Success')
        return (reply.data as SvtSupervisorKafka.RunTestsReplyMessageData).items
    }

    const setupOf = (setups: EpicSupervisorSetup[], testSetupId: number) => setups.find((setup) => setup.testSetupId === testSetupId)

    /** The setup in the state events of a version from `from` on, one entry per event that has it. */
    const historyOf = (version: string, testSetupId: number, from = 0) => kafka.events(from)
        .filter((event) => event.value.data.state.supervisor.version === version)
        .map((event) => setupOf(event.value.data.state.setups, testSetupId))
        .filter((setup): setup is EpicSupervisorSetup => setup !== undefined)

    /** Waits until every test has a result in the fake DB. */
    async function ended(testIds: number[], timeout = 60_000): Promise<void> {
        await vi.waitFor(() => expect(testIds.filter((testId) => db.test(testId)?.testResultStatus === null)).toEqual([]), {
            timeout,
            interval: 200,
        })
    }

    it('runs ten tests of two setups queued with one RunTests: both at a time, each one after the other in the order of the '
        + 'queue, with the user who queued them; waiting and next go down', async () => {
        const [one, two] = [newId(), newId()]
        agents.play(one)
        agents.play(two)
        const ofOne = tests(one, 5)
        const ofTwo = tests(two, 5)
        const from = Date.now()

        const items = await runTests([ofOne[0], ofTwo[0], ofOne[1], ofTwo[1], ofOne[2], ofTwo[2], ofOne[3], ofTwo[3], ofOne[4], ofTwo[4]])
        expect(items.every((item) => (item as { outcome: string }).outcome === 'queued')).toBe(true)
        await ended([...ofOne, ...ofTwo])

        for (const [setup, ids] of [[one, ofOne], [two, ofTwo]] as const) {
            const starts = agents.of('StartTest', setup)
            expect(starts.map(({ testId }) => testId)).toEqual(ids)
            expect(starts.map(({ status }) => status)).toEqual(ids.map(() => 'Success'))
            expect(starts.map(({ userId }) => userId)).toEqual(ids.map(() => String(USER)))
            expect(ids.map((testId) => db.test(testId)?.testResultStatus)).toEqual(ids.map(() => EpicSvtTestResultStatus.Success))
        }
        // Both setups worked at the same time: the second setup started before the first one ended its first test.
        const [firstOfOne, secondOfOne] = agents.of('StartTest', one)
        const [firstOfTwo] = agents.of('StartTest', two)
        expect(firstOfTwo.at).toBeLessThan(secondOfOne.at)
        expect(firstOfOne.at).toBeLessThan(agents.of('StartTest', two)[1].at)

        // The state: what every published event guarantees (the publisher folds the changes of a moment into one event,
        // so not every intermediate state is published). In every event with waiting tests, next is the rest of the queue
        // in its order; waiting never grows after its first positive value; each test showed in its order; the last event
        // shows the setup idle with nothing waiting.
        for (const [setup, ids] of [[one, ofOne], [two, ofTwo]] as const) {
            const history = historyOf(`queues-${RUN}`, setup, from)
            const waiting = history.map((each) => each.waiting)
            expect(waiting.some((count) => count > 0)).toBe(true)
            for (const each of history.filter((entry) => entry.waiting > 0)) {
                expect(each.next).toEqual(ids.slice(ids.length - each.waiting))
            }
            const sinceFirst = waiting.slice(waiting.findIndex((count) => count > 0))
            expect(sinceFirst).toEqual([...sinceFirst].sort((a, b) => b - a))
            expect(history.map((each) => each.testId).filter((testId) => testId !== null)
                .filter((testId, index, all) => index === 0 || all[index - 1] !== testId)).toEqual(ids)
            expect(history.at(-1)).toMatchObject({ phase: 'idle', testId: null, waiting: 0, next: [], hold: null })
        }
    }, 120_000)

    it('ends a test that its agent refuses with 409 with ERROR and starts the next; keeps a test after 423 and 503, and starts '
        + 'it later; StartTest carries the user who queued the test', async () => {
        const setup = newId()
        agents.play(setup)
        const [refused, later, next] = tests(setup, 3)
        const busy = `Test setup ${setup} runs test 7: wait until it has ended, or abort it`
        const noTool = `Test setup ${setup} has no tool of the family "Dummy": add it to SVT_TEST_PROCESSING_AGENT_TOOLS of its agent`
        agents.answerNext(setup,
            {
                status: EpicTestProcessingReplyStatus.Conflict,
                message: 'The test type "Sweep" has no family: no tool can run it. Set its family and familyTestType',
            },
            { status: EpicTestProcessingReplyStatus.Locked, message: busy },
            { status: EpicTestProcessingReplyStatus.Unavailable, message: noTool })

        await runTests([refused, later])
        await runTests([next], OTHER_USER)
        await ended([refused, later, next])

        expect(db.test(refused)).toMatchObject({
            testResultStatus: 'ERROR',
            startedAt: null,
            resultMessage: `The agent of test setup ${setup} refused the test: The test type "Sweep" has no family: no tool can run `
                + 'it. Set its family and familyTestType',
        })
        expect(db.test(later)?.testResultStatus).toBe('SUCCESS')
        expect(db.test(next)?.testResultStatus).toBe('SUCCESS')
        expect(agents.of('StartTest', setup).map(({ testId, status, userId }) => [testId, status, userId])).toEqual([
            [refused, 'Conflict', String(USER)],
            [later, 'Locked', String(USER)],
            [later, 'Unavailable', String(USER)],
            [later, 'Success', String(USER)],
            [next, 'Success', String(OTHER_USER)],
        ])
        const reasons = historyOf(`queues-${RUN}`, setup).map((each) => each.hold?.reason).filter((reason) => reason)
        expect(reasons).toContain(busy)
        expect(reasons).toContain(noTool)
    }, 120_000)

    it('cancels a waiting test (CANCELLED, never started) and aborts a running one with CancelTests', async () => {
        const setup = newId()
        agents.play(setup, 6000)
        const [running, waiting, after] = tests(setup, 3)
        await runTests([running, waiting, after])
        await vi.waitFor(() => expect(agents.currentOf(setup)).toBe(running), { timeout: 15_000, interval: 100 })

        const reply = await kafka.request(SvtSupervisorKafka.MessageType.CancelTests, { testIds: [waiting, running] },
            String(OTHER_USER))

        expect(reply.status).toBe('Success')
        expect((reply.data as SvtSupervisorKafka.CancelTestsReplyMessageData).items).toEqual([
            { testId: waiting, outcome: 'cancelled', testSetupId: setup, message: null },
            { testId: running, outcome: 'aborting', testSetupId: setup, message: null },
        ])
        expect(agents.of('AbortTest', setup).map(({ testId, userId }) => [testId, userId])).toEqual([[running, String(OTHER_USER)]])
        await ended([running, waiting, after])
        expect(db.test(waiting)).toMatchObject({
            testResultStatus: 'CANCELLED',
            startedAt: null,
            resultMessage: `Cancelled in the queue by user ${OTHER_USER}`,
        })
        expect(db.test(running)?.testResultStatus).toBe('CANCELLED')
        expect(db.test(after)?.testResultStatus).toBe('SUCCESS')
        expect(agents.of('StartTest', setup).map(({ testId }) => testId)).toEqual([running, after])
    }, 120_000)

    it('lets the queue of a silent agent wait with the reason while the other setup goes on, and goes on when it is back', async () => {
        const [quiet, busy] = [newId(), newId()]
        agents.play(quiet)
        agents.play(busy)
        const ofQuiet = tests(quiet, 3)
        const ofBusy = tests(busy, 3)
        await runTests([ofQuiet[0], ofBusy[0]])
        await ended([ofQuiet[0]])

        agents.silence(quiet)
        await vi.waitFor(async () => expect(setupOf((await kafka.getState()).setups, quiet)?.agent.online).toBe(false), {
            timeout: 15_000,
            interval: 500,
        })
        await runTests([ofQuiet[1], ofQuiet[2], ofBusy[1], ofBusy[2]])
        await ended(ofBusy)
        const state = await kafka.getState()
        expect(setupOf(state.setups, quiet)).toMatchObject({
            agent: { seen: true, online: false },
            phase: 'waiting',
            testId: null,
            waiting: 2,
            next: [ofQuiet[1], ofQuiet[2]],
            hold: { reason: expect.stringMatching(new RegExp(`^The agent of test setup ${quiet} sent no state since \\d{4}-`)) as string },
        })
        expect(agents.of('StartTest', quiet)).toHaveLength(1)

        agents.resume(quiet)
        await ended(ofQuiet)
        expect(agents.of('StartTest', quiet).map(({ testId }) => testId)).toEqual(ofQuiet)
    }, 120_000)

    /**
     * After a hand-over while `ids[0]` runs (it runs until the spec ends it): the new instance shows it running and starts
     * nothing; no `StartTest` of `ids[0]` since `handOverAt` was accepted; the next tests start only after it ended, one
     * after the other, each once.
     */
    async function goesOnAfterHandOver(version: string, setup: number, ids: number[], handOverAt: number): Promise<void> {
        await vi.waitFor(async () => {
            const state = await kafka.getState()
            expect(state.supervisor.version).toBe(version)
            expect(setupOf(state.setups, setup)).toMatchObject({ phase: 'running', testId: ids[0], waiting: ids.length - 1 })
        }, { timeout: 20_000, interval: 500 })
        // Time for a wrong start: the agent's states come every second, the queue is read every second.
        await sleep(3000)
        expect(agents.currentOf(setup)).toBe(ids[0])
        expect(agents.of('StartTest', setup).filter(({ testId }) => testId !== ids[0])).toEqual([])

        for (const testId of ids) {
            await vi.waitFor(() => expect(agents.currentOf(setup)).toBe(testId), { timeout: 20_000, interval: 100 })
            agents.endCurrent(setup)
        }
        await ended(ids)

        const starts = agents.of('StartTest', setup)
        expect(starts.filter(({ status }) => status === 'Success').map(({ testId }) => testId)).toEqual(ids)
        // A StartTest of the running test after the hand-over, if any, was refused by the agent (Locked, Conflict).
        expect(starts.filter(({ testId, at }) => testId === ids[0] && at >= handOverAt).map(({ status }) => status)
            .filter((status) => status !== 'Locked' && status !== 'Conflict')).toEqual([])
        // The next test was sent only after the running one ended.
        expect(starts.find(({ testId }) => testId === ids[1])!.at).toBeGreaterThanOrEqual(agents.endedAt.get(ids[0])!)
        expect(ids.map((testId) => db.test(testId)?.testResultStatus)).toEqual(['SUCCESS', 'SUCCESS', 'SUCCESS'])
    }

    it('does not start a running test twice when the Supervisor is stopped and a new one starts while it runs; the queue '
        + 'goes on after it', async () => {
        const setup = newId()
        agents.play(setup, 'hold')
        const ids = tests(setup, 3)
        await runTests(ids)
        await vi.waitFor(() => expect(agents.currentOf(setup)).toBe(ids[0]), { timeout: 15_000, interval: 100 })

        const handOverAt = Date.now()
        await stop(supervisor)
        supervisor = await start(`queues-again-${RUN}`, db)
        await kafka.waitUntilAnswered()
        expect(agents.currentOf(setup)).toBe(ids[0])

        await goesOnAfterHandOver(`queues-again-${RUN}`, setup, ids, handOverAt)
    }, 120_000)

    it('has a standby instance take over while a test runs: it shows the test running, starts it not again, and the '
        + 'queue goes on after it', async () => {
        const setup = newId()
        agents.play(setup, 'hold')
        const ids = tests(setup, 3)
        const standby = await start(`queues-standby-${RUN}`, db)
        await vi.waitFor(() => expect([supervisor.role, standby.role]).toEqual(['active', 'standby']), { timeout: 30_000, interval: 100 })
        await kafka.waitUntilAnswered()
        await runTests(ids)
        await vi.waitFor(() => expect(agents.currentOf(setup)).toBe(ids[0]), { timeout: 15_000, interval: 100 })

        const handOverAt = Date.now()
        await stop(supervisor)
        supervisor = standby
        await vi.waitFor(() => expect(standby.role).toBe('active'), { timeout: 30_000, interval: 100 })
        await kafka.waitUntilAnswered()
        expect(agents.currentOf(setup)).toBe(ids[0])

        await goesOnAfterHandOver(`queues-standby-${RUN}`, setup, ids, handOverAt)
        await sleep(1000)
        expect(setupOf((await kafka.getState()).setups, setup)).toMatchObject({ phase: 'idle', waiting: 0, hold: null })
    }, 120_000)

})
