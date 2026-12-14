import { HttpErrorResponse, provideHttpClient } from '@angular/common/http'
import { TestBed } from '@angular/core/testing'
import {
    EpicSvtTestSetupConfigsApiClient,
    EpicSvtTestTypeConfigsApiClient,
    EpicSvtTestTypesApiClient,
    EpicTestProcessingApiClient,
    EpicTestProcessingEvents,
    EpicTestProcessingEventsClient,
} from 'epic-ui/api'
import { BehaviorSubject, NEVER, Observable, of, Subscription } from 'rxjs'
import {
    EpicSvtTestResultStatus,
    EpicSvtTestStatus,
    EpicTestProcessingPhase,
    EpicTestProcessingSetupState,
    EpicTestProcessingState,
} from 'svt-ts-types'

import { EpicSupervisorMockSupervisor } from '../../supervisor'
import {
    EpicSvtTestSetupConfigsApiClientMock,
    EpicSvtTestsMockDb,
    EpicSvtTestTypeConfigsApiClientMock,
    EpicSvtTestTypesApiClientMock,
} from '../../svt-tests'
import { EpicTestProcessingMock } from '../models'

import { EpicTestProcessingEventsClientMock } from './epic-test-processing-events.api-client.mock'
import { EpicTestProcessingMockAgents } from './epic-test-processing-mock-agents.service'
import { EpicTestProcessingApiClientMock } from './epic-test-processing.api-client.mock'


/** Pending tests of the mock data: 2005 on setup 1 (SelfCheck), 2003 and 5 on setup 2, 2004 on setup 3 (no agent). */
const ON_SETUP_1 = 2005
const ON_SETUP_2 = 2003
const ALSO_ON_SETUP_2 = 5
const ON_SETUP_3 = 2004
/** The user who queued a test: the pretend Supervisor starts it with that user. */
const USER_ID = 4

describe('EpicTestProcessingApiClientMock, EpicTestProcessingEventsClientMock and the pretend agents', () => {

    let api: EpicTestProcessingApiClient
    let events: EpicTestProcessingEventsClient
    let agents: EpicTestProcessingMockAgents
    let db: EpicSvtTestsMockDb
    let subscription: Subscription
    let states: EpicTestProcessingSetupState[]

    /** The first value of a call, or its error, after the timers that it waits for (the reads of the mock data: 0.5 s). */
    async function call<T>(request$: Observable<T>): Promise<{ value?: T; error?: HttpErrorResponse }> {
        const result: { value?: T; error?: HttpErrorResponse } = {}
        request$.subscribe({ next: (value) => result.value = value, error: (error: HttpErrorResponse) => result.error = error })
        await vi.advanceTimersByTimeAsync(800)
        return result
    }

    function lastStateOf(testSetupId: number): EpicTestProcessingSetupState | undefined {
        return states.filter((item) => item.testSetupId === testSetupId).at(-1)
    }

    beforeEach(() => {
        vi.useFakeTimers()
        TestBed.configureTestingModule({
            providers: [
                provideHttpClient(),
                { provide: EpicSvtTestSetupConfigsApiClient, useClass: EpicSvtTestSetupConfigsApiClientMock },
                { provide: EpicSvtTestTypeConfigsApiClient, useClass: EpicSvtTestTypeConfigsApiClientMock },
                { provide: EpicSvtTestTypesApiClient, useClass: EpicSvtTestTypesApiClientMock },
                { provide: EpicTestProcessingApiClient, useClass: EpicTestProcessingApiClientMock },
                { provide: EpicTestProcessingEventsClient, useClass: EpicTestProcessingEventsClientMock },
                // the pretend agents alone: the pretend Supervisor would start the queued tests of the mock data at once
                { provide: EpicSupervisorMockSupervisor, useValue: { states: () => NEVER } },
            ],
        })
        api = TestBed.inject(EpicTestProcessingApiClient)
        events = TestBed.inject(EpicTestProcessingEventsClient)
        db = TestBed.inject(EpicSvtTestsMockDb)
        agents = TestBed.inject(EpicTestProcessingMockAgents)
        states = []
        subscription = events.connect().subscribe((event: EpicTestProcessingEvents.Event) => {
            if (event.kind === 'state') {
                states.push(event.setupState)
            }
        })
    })

    afterEach(() => {
        subscription.unsubscribe()
        TestBed.resetTestingModule()
        vi.useRealTimers()
    })

    it('opens the stream at once with the states now, sorted by the setup id: two agents online, the setup 3 offline', async () => {
        expect(states.map((item) => [item.testSetupId, item.online])).toEqual([[1, true], [2, true], [3, false]])
        expect(states[0].state?.tools.map((tool) => tool.family)).toEqual(['Dummy'])

        const setups = await call(api.fetchSetups())
        expect(setups.value?.map((item) => item.testSetupId)).toEqual([1, 2, 3])
        const never = await call(api.fetchSetupState(4))
        expect(never.value).toEqual({ testSetupId: 4, online: false, receivedAt: null, state: null })
    })

    it('sends the state of each agent every 5 s, with the next seq', async () => {
        const seq = lastStateOf(1)!.state!.seq
        await vi.advanceTimersByTimeAsync(EpicTestProcessingMock.PERIOD_MS)
        expect(lastStateOf(1)!.state!.seq).toBe(seq + 1)
        expect(lastStateOf(1)!.online).toBe(true)
    })

    it('runs a pretend test from its start to SUCCESS, with a progress, and records it in the mock tests', async () => {
        const started = await call(agents.start(1, ON_SETUP_1, USER_ID))

        expect(started.value).toMatchObject({ testId: ON_SETUP_1, testSetupId: 1 })
        expect(lastStateOf(1)?.state?.current?.userId).toBe(USER_ID)
        expect(db.find(ON_SETUP_1)?.status).toBe(EpicSvtTestStatus.Running)
        expect(lastStateOf(1)?.state?.current).toMatchObject({ testId: ON_SETUP_1, phase: EpicTestProcessingPhase.Starting })

        await vi.advanceTimersByTimeAsync(EpicTestProcessingMock.STARTING_MS + 2 * EpicTestProcessingMock.STEP_MS)
        expect(lastStateOf(1)?.state?.current).toMatchObject({
            phase: EpicTestProcessingPhase.Running,
            progress: { step: 3, totalSteps: 10, percent: 30, message: '30 V' },
        })

        await vi.advanceTimersByTimeAsync(8 * EpicTestProcessingMock.STEP_MS)
        expect(lastStateOf(1)?.state?.current?.phase).toBe(EpicTestProcessingPhase.Recording)
        await vi.advanceTimersByTimeAsync(EpicTestProcessingMock.RECORDING_MS)

        expect(lastStateOf(1)?.state?.current).toBeNull()
        expect(lastStateOf(1)?.state?.last).toMatchObject({
            testId: ON_SETUP_1,
            resultStatus: EpicSvtTestResultStatus.Success,
            message: 'SelfCheck SUCCESS: 10 of 10 steps',
        })
        expect(db.find(ON_SETUP_1)).toMatchObject({
            status: EpicSvtTestStatus.Completed,
            testResultStatus: EpicSvtTestResultStatus.Success,
            resultMessage: 'SelfCheck SUCCESS: 10 of 10 steps',
            pathToResult: `/var/lib/svt-test-results/test-${ON_SETUP_1}`,
        })
    })

    it('refuses a second test while the setup is busy (423), and a test that ran (409)', async () => {
        await call(agents.start(2, ON_SETUP_2, USER_ID))

        const busy = await call(agents.start(2, ALSO_ON_SETUP_2, USER_ID))
        expect(busy.error?.status).toBe(423)
        expect(busy.error?.error.message).toBe(`Test setup 2 runs test ${ON_SETUP_2}: wait until it has ended, or abort it`)
        expect(db.find(ALSO_ON_SETUP_2)?.status).toBe(EpicSvtTestStatus.Pending)

        await vi.advanceTimersByTimeAsync(20_000)
        const again = await call(agents.start(2, ON_SETUP_2, USER_ID))
        expect(again.error?.status).toBe(409)
        expect(again.error?.error.message)
            .toBe(`Test ${ON_SETUP_2} was started already: a test runs once; create a new test to run it again`)
    })

    it('runs two tests on two setups at the same time', async () => {
        await call(agents.start(1, ON_SETUP_1, USER_ID))
        await call(agents.start(2, ON_SETUP_2, USER_ID))

        expect(lastStateOf(1)?.state?.current?.testId).toBe(ON_SETUP_1)
        expect(lastStateOf(2)?.state?.current?.testId).toBe(ON_SETUP_2)
    })

    it('aborts a running test: aborting, then CANCELLED with the steps done', async () => {
        await call(agents.start(2, ON_SETUP_2, USER_ID))
        await vi.advanceTimersByTimeAsync(EpicTestProcessingMock.STARTING_MS + 2 * EpicTestProcessingMock.STEP_MS)

        const aborted = await call(api.abortTest(ON_SETUP_2))
        expect(aborted.value).toEqual({ testId: ON_SETUP_2, testSetupId: 2, phase: EpicTestProcessingPhase.Aborting })

        const second = await call(api.abortTest(ON_SETUP_2))
        expect(second.value?.phase).toBe(EpicTestProcessingPhase.Aborting)

        await vi.advanceTimersByTimeAsync(EpicTestProcessingMock.ABORTING_MS + EpicTestProcessingMock.RECORDING_MS)
        expect(lastStateOf(2)?.state?.current).toBeNull()
        expect(lastStateOf(2)?.state?.last).toMatchObject({ testId: ON_SETUP_2, resultStatus: EpicSvtTestResultStatus.Cancelled })
        expect(db.find(ON_SETUP_2)).toMatchObject({
            status: EpicSvtTestStatus.Cancelled,
            resultMessage: 'SelfCheck CANCELLED: 3 of 10 steps',
        })
    })

    it('aborts a test before its tool is ready: recording, then CANCELLED before it started', async () => {
        agents.start(1, ON_SETUP_1, USER_ID).subscribe()
        await vi.advanceTimersByTimeAsync(EpicTestProcessingMock.DELAY_MS + 600)
        const aborted = await call(api.abortTest(ON_SETUP_1))
        expect(aborted.value?.phase).toBe(EpicTestProcessingPhase.Recording)

        await vi.advanceTimersByTimeAsync(EpicTestProcessingMock.RECORDING_MS)
        expect(db.find(ON_SETUP_1)).toMatchObject({
            status: EpicSvtTestStatus.Cancelled,
            resultMessage: 'Cancelled before the test started',
        })
    })

    it('answers an abort in recording with recording, and changes nothing: the test ends with its own outcome', async () => {
        await call(agents.start(1, ON_SETUP_1, USER_ID))
        // the steps end at 10.5 s after the acceptance, recording lasts 0.5 s
        await vi.advanceTimersByTimeAsync(EpicTestProcessingMock.STARTING_MS + 10 * EpicTestProcessingMock.STEP_MS - 300)
        expect(lastStateOf(1)?.state?.current?.phase).toBe(EpicTestProcessingPhase.Recording)

        const aborted = await call(api.abortTest(ON_SETUP_1))
        expect(aborted.value?.phase).toBe(EpicTestProcessingPhase.Recording)

        expect(db.find(ON_SETUP_1)).toMatchObject({
            status: EpicSvtTestStatus.Completed,
            resultMessage: 'SelfCheck SUCCESS: 10 of 10 steps',
        })
    })

    it('refuses as the BFF and the agent do: no agent, an unknown test, a test that does not run, a test type with no family', async () => {
        const noAgent = await call(agents.start(3, ON_SETUP_3, USER_ID))
        expect(noAgent.error?.status).toBe(503)
        expect(noAgent.error?.error.message).toBe('No agent serves test setup 3')

        const unknown = await call(agents.start(1, 99_999, USER_ID))
        expect(unknown.error?.status).toBe(404)
        expect(unknown.error?.error.message).toBe('Test 99999 is not in the database: check the id of the test')
        const unknownAbort = await call(api.abortTest(99_999))
        expect(unknownAbort.error?.status).toBe(404)
        expect(unknownAbort.error?.error.message).toBe('Test 99999 not found')

        // the mock test 4 is Running in the "DB", and no agent runs it
        const notRunning = await call(api.abortTest(4))
        expect(notRunning.error?.status).toBe(409)
        expect(notRunning.error?.error.message)
            .toBe('Test 4 does not run on test setup 2: it has ended, or it was never started here. See the state of the setup')

        // a pending test of the test type 3, which has no family
        db.tests = [...db.tests, { ...db.find(ON_SETUP_1)!, id: 3001, testTypeConfigId: 3 }]
        const noFamily = await call(agents.start(1, 3001, USER_ID))
        expect(noFamily.error?.status).toBe(409)
        expect(noFamily.error?.error.message)
            .toBe('The test type "Test Type #3" has no family: no tool can run it. Set its family and familyTestType')
    })

    it('answers 503 for a tool that cannot run tests, with "no reason" when the tool gives none, as the agent (NIT-5)', async () => {
        const agent = (agents as unknown as { agents: Map<number, { state$: BehaviorSubject<EpicTestProcessingState> }> }).agents.get(1)!
        const state = agent.state$.getValue()
        agent.state$.next({ ...state, tools: [{ ...EpicTestProcessingMock.DUMMY_TOOL, ok: false, error: null }] })

        const notOk = await call(agents.start(1, ON_SETUP_1, USER_ID))

        expect(notOk.error?.status).toBe(503)
        expect(notOk.error?.error.message).toBe('The tool of the family "Dummy" cannot run tests: no reason. Correct the tool or '
            + 'SVT_TEST_PROCESSING_AGENT_TOOLS, then start the test again')
        expect(db.find(ON_SETUP_1)?.status).toBe(EpicSvtTestStatus.Pending)
    })

    it('answers 503 for a family that the setup has no tool of: a person corrects it at the setup (#486)', async () => {
        // the test type of 2005 (its test type configuration 2) with a family that no pretend agent has
        const testTypes = TestBed.inject(EpicSvtTestTypesApiClient)
        const testType = (await call(testTypes.fetchList())).value!.find((item) => item.id === 2)!
        vi.spyOn(testTypes, 'fetchList').mockReturnValue(of([{ ...testType, family: 'Prober', familyTestType: 'Align' }]))

        const noTool = await call(agents.start(1, ON_SETUP_1, USER_ID))
        expect(noTool.error?.status).toBe(503)
        expect(noTool.error?.error.message)
            .toBe('Test setup 1 has no tool of the family "Prober": add it to SVT_TEST_PROCESSING_AGENT_TOOLS of its agent')
        expect(db.find(ON_SETUP_1)?.status).toBe(EpicSvtTestStatus.Pending)
    })

})
