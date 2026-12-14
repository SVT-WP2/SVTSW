import { HttpErrorResponse, provideHttpClient } from '@angular/common/http'
import { TestBed } from '@angular/core/testing'
import {
    EpicSupervisorApiClient,
    EpicSvtTestSetupConfigsApiClient,
    EpicSvtTestTypeConfigsApiClient,
    EpicSvtTestTypesApiClient,
    EpicTestProcessingEvents,
    EpicTestProcessingEventsClient,
} from 'epic-ui/api'
import { Observable, of, Subscription, throwError } from 'rxjs'
import {
    EpicSupervisorSetup,
    EpicSupervisorSetupPhase,
    EpicSupervisorStateReceived,
    EpicSvtTestResultStatus,
    EpicSvtTestStatus,
    EpicTestProcessingCurrentTest,
} from 'svt-ts-types'

import { EpicAuthMock } from '../../auth'
import {
    EpicSvtTestSetupConfigsApiClientMock,
    EpicSvtTestsMockDb,
    EpicSvtTestTypeConfigsApiClientMock,
    EpicSvtTestTypesApiClientMock,
} from '../../svt-tests'
import { EpicTestProcessingEventsClientMock, EpicTestProcessingMockAgents } from '../../test-processing'
import { EpicSupervisorMock } from '../models'

import { EpicSupervisorApiClientMock } from './epic-supervisor.api-client.mock'


/** Pending tests of the mock data (#490): 2005 and 1995 on setup 1, 2003 and 1996 on setup 2, 2004 on setup 3 (no agent). */
const SETUP_1 = [2005, 1995]
const SETUP_2 = [2003, 1996]
const ON_SETUP_3 = 2004
/** The mock user `user` (id 4, role `User`). */
const USER = EpicAuthMock.getUsers()[3]
const NOT_IN_DB = 'Test 99999 is not in the database: check the id of the test'

describe('EpicSupervisorApiClientMock: the pretend Supervisor of the mock mode (#490)', () => {

    let api: EpicSupervisorApiClient
    let db: EpicSvtTestsMockDb
    let agents: EpicTestProcessingMockAgents
    let subscription: Subscription | null
    let received: EpicSupervisorStateReceived[]
    /** Every test that a pretend agent showed in `current`, with its user, in the order of their starts. */
    let starts: { testSetupId: number; current: EpicTestProcessingCurrentTest }[]

    /** The first value of a call, or its error, after the timers that it waits for (the reads of the mock data: 0.5 s). */
    async function call<T>(request$: Observable<T>, ms = 800): Promise<{ value?: T; error?: HttpErrorResponse }> {
        const result: { value?: T; error?: HttpErrorResponse } = {}
        request$.subscribe({ next: (value) => result.value = value, error: (error: HttpErrorResponse) => result.error = error })
        await vi.advanceTimersByTimeAsync(ms)
        return result
    }

    /** Runs each test with a request of its own, one after the other, as the Run of a list does: the order of the queue. */
    async function runOneByOne(testIds: number[]): Promise<unknown[]> {
        const items: unknown[] = []
        for (const testId of testIds) {
            items.push(...(await call(api.runTests([testId]))).value!.items)
        }
        return items
    }

    /** The setup in the last state of the pretend Supervisor. */
    function setupOf(testSetupId: number): EpicSupervisorSetup | undefined {
        return received.at(-1)?.state?.setups.find((setup) => setup.testSetupId === testSetupId)
    }

    /** The tests of the mock data that wait already end, before the Supervisor starts, so that a spec has its own queue. */
    function emptyTheQueue(): void {
        db.tests.filter((test) => test.status === EpicSvtTestStatus.Queued)
            .forEach((test) => db.recordFinishInQueue(test.id, EpicSvtTestResultStatus.Cancelled, 'out of the way', test.queuedAt!))
    }

    /** Opens the stream of the mock mode (it starts the pretend Supervisor), and keeps its events `supervisor`. */
    function listen(): void {
        subscription = TestBed.inject(EpicTestProcessingEventsClient).connect()
            .subscribe((event: EpicTestProcessingEvents.Event) => {
                if (event.kind === 'supervisor') {
                    received.push(event.received)
                }
            })
    }

    beforeEach(() => {
        vi.useFakeTimers()
        window.localStorage.setItem(EpicAuthMock.STORAGE_KEY, USER.login)
        TestBed.configureTestingModule({
            providers: [
                provideHttpClient(),
                { provide: EpicSvtTestSetupConfigsApiClient, useClass: EpicSvtTestSetupConfigsApiClientMock },
                { provide: EpicSvtTestTypeConfigsApiClient, useClass: EpicSvtTestTypeConfigsApiClientMock },
                { provide: EpicSvtTestTypesApiClient, useClass: EpicSvtTestTypesApiClientMock },
                { provide: EpicTestProcessingEventsClient, useClass: EpicTestProcessingEventsClientMock },
                { provide: EpicSupervisorApiClient, useClass: EpicSupervisorApiClientMock },
            ],
        })
        api = TestBed.inject(EpicSupervisorApiClient)
        db = TestBed.inject(EpicSvtTestsMockDb)
        agents = TestBed.inject(EpicTestProcessingMockAgents)
        received = []
        starts = []
        subscription = null
        agents.agentStates().subscribe((state) => {
            const current = state.current
            if (current && !starts.some((start) => start.current.testId === current.testId)) {
                starts.push({ testSetupId: state.testSetupId, current })
            }
        })
    })

    afterEach(() => {
        subscription?.unsubscribe()
        TestBed.resetTestingModule()
        window.localStorage.removeItem(EpicAuthMock.STORAGE_KEY)
        vi.useRealTimers()
    })

    it('runs the tests of two setups at the same time, each one after the other, in the order of the queue, to SUCCESS', async () => {
        emptyTheQueue()
        listen()

        const items = await runOneByOne([SETUP_1[0], SETUP_2[0], SETUP_1[1], SETUP_2[1]])

        expect(items).toEqual([
            { testId: 2005, outcome: 'queued', testSetupId: 1, message: null },
            { testId: 2003, outcome: 'queued', testSetupId: 2, message: null },
            { testId: 1995, outcome: 'queued', testSetupId: 1, message: null },
            { testId: 1996, outcome: 'queued', testSetupId: 2, message: null },
        ])
        expect(db.find(1995)).toMatchObject({ status: EpicSvtTestStatus.Queued, queuedByUserId: USER.id, queuedByUserName: USER.name })

        // the read of the queue after the last request
        await vi.advanceTimersByTimeAsync(1000)
        expect(setupOf(1)).toMatchObject({ phase: EpicSupervisorSetupPhase.Running, testId: 2005, waiting: 1, next: [1995], hold: null })
        expect(setupOf(2)).toMatchObject({ phase: EpicSupervisorSetupPhase.Running, testId: 2003, waiting: 1, next: [1996], hold: null })
        expect(starts.map(({ testSetupId, current }) => [testSetupId, current.testId, current.userId]))
            .toEqual([[1, 2005, 4], [2, 2003, 4]])

        await vi.advanceTimersByTimeAsync(30_000)
        expect([...SETUP_1, ...SETUP_2].map((testId) => db.find(testId)?.status)).toEqual(Array(4).fill(EpicSvtTestStatus.Completed))
        expect(starts.map(({ current }) => current.testId)).toEqual([2005, 2003, 1995, 1996])
        expect(Date.parse(db.find(1995)!.startedAt!)).toBeGreaterThanOrEqual(Date.parse(db.find(2005)!.finishedAt!))
        expect(Date.parse(db.find(1996)!.startedAt!)).toBeGreaterThanOrEqual(Date.parse(db.find(2003)!.finishedAt!))
        expect(setupOf(1)).toMatchObject({ phase: EpicSupervisorSetupPhase.Idle, testId: null, waiting: 0, next: [] })
        expect(received.at(-1)?.state?.queue.waiting).toBe(0)
    })

    it('queues the tests of one request in the order of their ids (they share queuedAt), as the DB agent does', async () => {
        emptyTheQueue()
        listen()

        await call(api.runTests([2005, 1995]))
        await vi.advanceTimersByTimeAsync(1500)

        expect(setupOf(1)).toMatchObject({ phase: EpicSupervisorSetupPhase.Running, testId: 1995, next: [2005] })
        expect(db.find(2005)?.queuedAt).toBe(db.find(1995)?.queuedAt)
    })

    it('starts the tests that wait in the mock data when it starts: 1999 and 2000 first, then 1997 and 1998', async () => {
        listen()

        await vi.advanceTimersByTimeAsync(1500)
        expect(starts.map(({ current }) => current.testId)).toEqual([1999, 2000])
        expect(setupOf(1)).toMatchObject({ phase: EpicSupervisorSetupPhase.Running, testId: 1999, next: [1997] })

        await vi.advanceTimersByTimeAsync(15_000)
        expect(starts.map(({ current }) => current.testId)).toEqual([1999, 2000, 1997, 1998])
    })

    it('sends its state with the shape of the BFF: online, every change and every 5 s, with the next seq', async () => {
        emptyTheQueue()
        listen()
        await vi.advanceTimersByTimeAsync(1000)
        const last = received.at(-1)!

        expect(last).toEqual({ online: true, receivedAt: last.state!.sentAt, state: expect.any(Object) })
        expect(last.state).toMatchObject({
            supervisor: { version: 'mock', startedAt: expect.any(String) },
            db: { reachable: true, lastError: null },
            queue: { readAt: expect.any(String), waiting: 0 },
        })
        expect(last.state!.setups.map((setup) => [setup.testSetupId, setup.agent.seen, setup.phase]))
            .toEqual([[1, true, 'idle'], [2, true, 'idle']])

        await vi.advanceTimersByTimeAsync(EpicSupervisorMock.PERIOD_MS)
        expect(received.at(-1)!.state!.seq).toBe(last.state!.seq + 1)

        const state = await call(api.fetchState())
        expect(state.value).toEqual(received.at(-1))
    })

    it('cancels a waiting test: CANCELLED in the queue, no start; the running test goes on', async () => {
        emptyTheQueue()
        listen()
        await runOneByOne(SETUP_1)
        await vi.advanceTimersByTimeAsync(1000)

        const cancel = await call(api.cancelTests([1995]), 1500)

        expect(cancel.value?.items).toEqual([{ testId: 1995, outcome: 'cancelled', testSetupId: 1, message: null }])
        expect(db.find(1995)).toMatchObject({
            status: EpicSvtTestStatus.Cancelled,
            resultMessage: 'Cancelled in the queue by user 4',
            startedAt: null,
            finishedAt: expect.any(String),
        })
        await vi.advanceTimersByTimeAsync(30_000)
        expect(db.find(2005)?.status).toBe(EpicSvtTestStatus.Completed)
        expect(starts.map(({ current }) => current.testId)).toEqual([2005])
    })

    it('aborts a running test through its pretend agent: aborting, then CANCELLED; the next test starts', async () => {
        emptyTheQueue()
        listen()
        await runOneByOne(SETUP_1)
        await vi.advanceTimersByTimeAsync(2000)

        const cancel = await call(api.cancelTests([2005]), 1500)

        expect(cancel.value?.items).toEqual([{ testId: 2005, outcome: 'aborting', testSetupId: 1, message: null }])
        await vi.advanceTimersByTimeAsync(3000)
        expect(db.find(2005)).toMatchObject({ status: EpicSvtTestStatus.Cancelled, resultMessage: expect.stringMatching(/CANCELLED/) })
        await vi.advanceTimersByTimeAsync(2000)
        expect(starts.map(({ current }) => current.testId)).toEqual([2005, 1995])
    })

    it('waits for a start that is on its way before it cancels: the accepted test is aborted', async () => {
        emptyTheQueue()
        listen()
        await call(api.runTests([2005]))
        // the read after the request (0.5 s), then the start reads the test and its test type (0.5 s) before the agent answers
        await vi.advanceTimersByTimeAsync(400)
        expect(setupOf(1)).toMatchObject({ phase: EpicSupervisorSetupPhase.Starting, testId: 2005 })

        const cancel = await call(api.cancelTests([2005]), 2000)

        expect(cancel.value?.items).toEqual([{ testId: 2005, outcome: 'aborting', testSetupId: 1, message: null }])
        await vi.advanceTimersByTimeAsync(3000)
        expect(db.find(2005)?.status).toBe(EpicSvtTestStatus.Cancelled)
    })

    it('ends a test that its agent refuses for good with ERROR and the reason, and starts the next one', async () => {
        emptyTheQueue()
        // a pending test of the test type 3, which has no family, on the setup 1
        db.tests = [...db.tests, { ...db.find(2005)!, id: 3001, testTypeConfigId: 3 }]
        listen()

        await runOneByOne([3001, 2005])
        await vi.advanceTimersByTimeAsync(2000)

        expect(db.find(3001)).toMatchObject({
            status: EpicSvtTestStatus.Failed,
            testResultStatus: EpicSvtTestResultStatus.Error,
            resultMessage: 'The agent of test setup 1 refused the test: The test type "Test Type #3" has no family: no tool can run it. '
                + 'Set its family and familyTestType',
            startedAt: null,
        })
        expect(starts.map(({ current }) => current.testId)).toEqual([2005])
    })

    it('keeps the queue of a "later" (503: no tool of the family) with the message of the agent, and tries again after 10 s', async () => {
        emptyTheQueue()
        const testTypes = TestBed.inject(EpicSvtTestTypesApiClient)
        const testType = (await call(testTypes.fetchList())).value!.find((item) => item.id === 2)!
        const spy = vi.spyOn(testTypes, 'fetchList').mockReturnValue(of([{ ...testType, family: 'Prober', familyTestType: 'Align' }]))
        listen()

        await call(api.runTests([2005]))
        await vi.advanceTimersByTimeAsync(1500)

        const reason = 'Test setup 1 has no tool of the family "Prober": add it to SVT_TEST_PROCESSING_AGENT_TOOLS of its agent'
        expect(setupOf(1)).toMatchObject({ phase: EpicSupervisorSetupPhase.Waiting, waiting: 1, next: [2005], hold: { reason } })
        expect(db.find(2005)?.status).toBe(EpicSvtTestStatus.Queued)

        spy.mockRestore()
        await vi.advanceTimersByTimeAsync(EpicSupervisorMock.RETRY_MS + 2000)
        expect(starts.map(({ current }) => current.testId)).toEqual([2005])
        expect(setupOf(1)?.hold).toBeNull()
    })

    it('ends with CANCELLED, not ERROR, a test refused for good while a cancel names it, as the real one (NIT-3)', async () => {
        emptyTheQueue()
        // a pending test of the test type 3, which has no family, on the setup 1: its agent refuses it (409)
        db.tests = [...db.tests, { ...db.find(2005)!, id: 3001, testTypeConfigId: 3 }]
        listen()
        await call(api.runTests([3001]))
        await vi.advanceTimersByTimeAsync(400)
        expect(setupOf(1)).toMatchObject({ phase: EpicSupervisorSetupPhase.Starting, testId: 3001 })

        const cancel = await call(api.cancelTests([3001]), 2000)

        expect(cancel.value?.items).toEqual([{ testId: 3001, outcome: 'cancelled', testSetupId: 1, message: null }])
        expect(db.find(3001)).toMatchObject({
            status: EpicSvtTestStatus.Cancelled,
            resultMessage: 'Cancelled in the queue by user 4',
            startedAt: null,
        })
    })

    it('keeps the since of a hold while its reason stays, also over the start of each retry (NIT-4)', async () => {
        emptyTheQueue()
        const testTypes = TestBed.inject(EpicSvtTestTypesApiClient)
        const testType = (await call(testTypes.fetchList())).value!.find((item) => item.id === 2)!
        vi.spyOn(testTypes, 'fetchList').mockReturnValue(of([{ ...testType, family: 'Prober', familyTestType: 'Align' }]))
        listen()
        await call(api.runTests([2005]))
        await vi.advanceTimersByTimeAsync(1500)
        const first = setupOf(1)?.hold
        expect(first?.reason)
            .toBe('Test setup 1 has no tool of the family "Prober": add it to SVT_TEST_PROCESSING_AGENT_TOOLS of its agent')
        const seen = received.length

        await vi.advanceTimersByTimeAsync(2 * EpicSupervisorMock.RETRY_MS + 2000)

        const phases = received.slice(seen).map((value) => value.state!.setups.find((setup) => setup.testSetupId === 1)?.phase)
        expect(phases).toContain(EpicSupervisorSetupPhase.Starting)
        expect(phases).not.toContain(EpicSupervisorSetupPhase.Idle)
        expect(setupOf(1)?.hold).toEqual(first)
    })

    it('refuses the cancel of a running test whose agent gives no answer with the text of the real one (NIT-5)', async () => {
        emptyTheQueue()
        listen()
        await call(api.runTests([2005]))
        await vi.advanceTimersByTimeAsync(2000)
        vi.spyOn(agents, 'abortOn').mockReturnValue(throwError(() => new HttpErrorResponse({ status: 0 })))

        const cancel = await call(api.cancelTests([2005]), 1500)

        expect(cancel.value?.items).toEqual([{
            testId: 2005,
            outcome: 'refused',
            testSetupId: 1,
            message: 'The agent of test setup 1 does not answer: test 2005 may be aborting or not; see the state of the setup',
        }])
    })

    it('keeps the queue of a setup without a pretend agent, and says why', async () => {
        emptyTheQueue()
        listen()

        const run = await call(api.runTests([ON_SETUP_3]))
        await vi.advanceTimersByTimeAsync(30_000)

        expect(run.value?.items).toEqual([{ testId: ON_SETUP_3, outcome: 'queued', testSetupId: 3, message: null }])
        expect(setupOf(3)).toEqual({
            testSetupId: 3,
            agent: { seen: false, online: false, lastSeenAt: null },
            phase: EpicSupervisorSetupPhase.Waiting,
            testId: null,
            waiting: 1,
            next: [ON_SETUP_3],
            hold: { reason: 'No agent of test setup 3 was seen since the Supervisor started', since: expect.any(String) },
        })
        expect(db.find(ON_SETUP_3)?.status).toBe(EpicSvtTestStatus.Queued)

        const cancel = await call(api.cancelTests([ON_SETUP_3]), 1500)
        expect(cancel.value?.items[0].outcome).toBe('cancelled')
        await vi.advanceTimersByTimeAsync(1000)
        expect(setupOf(3)).toBeUndefined()
    })

    it('refuses each test that it cannot queue or cancel with the text of the Supervisor', async () => {
        emptyTheQueue()
        listen()
        await call(api.runTests([2005]))
        await vi.advanceTimersByTimeAsync(1500)

        const run = await call(api.runTests([2005, 2001, 1, 99_999]))
        expect(run.value?.items).toEqual([
            { testId: 2005, outcome: 'refused', testSetupId: 1, message: 'Test 2005 runs already' },
            { testId: 2001, outcome: 'refused', testSetupId: 1, message: 'Test 2001 runs already' },
            {
                testId: 1,
                outcome: 'refused',
                testSetupId: 1,
                message: 'Test 1 has ended (SUCCESS): a test runs once; create a new test to run it again',
            },
            { testId: 99_999, outcome: 'refused', testSetupId: null, message: NOT_IN_DB },
        ])

        await call(api.runTests([2003, 1996]))
        const queuedTwice = await call(api.runTests([1996]))
        expect(queuedTwice.value?.items[0].message).toBe('Test 1996 is in the queue already')

        const cancel = await call(api.cancelTests([1995, 1, 99_999, 4]), 1500)
        expect(cancel.value?.items).toEqual([
            { testId: 1995, outcome: 'refused', testSetupId: 1, message: 'Test 1995 is not in the queue: nothing to cancel' },
            { testId: 1, outcome: 'refused', testSetupId: 1, message: 'Test 1 has ended already (SUCCESS)' },
            { testId: 99_999, outcome: 'refused', testSetupId: null, message: NOT_IN_DB },
            {
                testId: 4,
                outcome: 'refused',
                testSetupId: 2,
                message: 'Test 4 does not run on test setup 2: it has ended, or it was never started here. See the state of the setup',
            },
        ])
    })

    it('refuses a whole request as the BFF and the Supervisor do: the ids (400), no user (403)', async () => {
        for (const testIds of [[], [1, 1], [0], [1.5], Array.from({ length: 101 }, (_, index) => index + 1)]) {
            const refused = await call(api.runTests(testIds))
            expect(refused.error?.status).toBe(400)
            expect(refused.error?.error.message)
                .toEqual(['testIds must be a list of 1 to 100 different test ids, each an integer from 1 to 2147483647'])
        }

        window.localStorage.removeItem(EpicAuthMock.STORAGE_KEY)
        const noUser = await call(api.cancelTests([2005]))
        expect(noUser.error?.status).toBe(403)
        expect(noUser.error?.error.message).toBe('CancelTests needs a user: send the header svt_userId')
        expect(db.find(2005)?.status).toBe(EpicSvtTestStatus.Pending)
    })

})
