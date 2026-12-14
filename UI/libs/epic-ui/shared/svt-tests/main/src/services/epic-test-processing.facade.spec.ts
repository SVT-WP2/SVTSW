import { HttpErrorResponse } from '@angular/common/http'
import { TestBed } from '@angular/core/testing'
import { EpicSupervisorApiClient, EpicTestProcessingApiClient, EpicTestProcessingEvents, EpicTestProcessingEventsClient } from 'epic-ui/api'
import { EpicSupervisorMock, EpicTestProcessingMock } from 'epic-ui/api/__mock__'
import { EpicNotificationService } from 'epic-ui/common/components'
import { Observable, of, Subject, throwError } from 'rxjs'
import {
    EpicSupervisorStateReceived,
    EpicTestProcessingAbortResult,
    EpicTestProcessingPhase,
    EpicTestProcessingSetupState,
    EpicTestProcessingState,
} from 'svt-ts-types'

import { EpicTestProcessingFacade } from './epic-test-processing.facade'

import Mock = EpicTestProcessingMock


const RUN = '2026-12-12T08:00:00.000Z'

function setupState(testSetupId: number, seq: number, change: Partial<EpicTestProcessingState> = {}): EpicTestProcessingSetupState {
    const sentAt = new Date(Date.parse(RUN) + seq * 5000).toISOString()
    return { testSetupId, online: true, receivedAt: sentAt, state: Mock.newState(testSetupId, { seq, sentAt, ...change }, RUN) }
}

/** What the BFF knows of the Supervisor: a state of the pretend Supervisor with `seq`. */
function supervisorState(seq: number, online = true): EpicSupervisorStateReceived {
    const sentAt = new Date(Date.parse(RUN) + seq * 5000).toISOString()
    return { online, receivedAt: sentAt, state: EpicSupervisorMock.newState({ seq, sentAt }, RUN) }
}

function httpError(status: number, message: string): HttpErrorResponse {
    return new HttpErrorResponse({ status, error: { statusCode: status, message } })
}

describe('EpicTestProcessingFacade', () => {

    let events$: Subject<EpicTestProcessingEvents.Event>
    let streamClosed: boolean
    let facade: EpicTestProcessingFacade
    let changed: number[]

    const api = { fetchSetups: vi.fn(), fetchSetupState: vi.fn(), abortTest: vi.fn() }
    const supervisorApi = { fetchState: vi.fn() }
    const eventsClient = { connect: vi.fn() }
    const notifications = { error: vi.fn(), success: vi.fn() }

    const send = (value: EpicTestProcessingSetupState) => events$.next({ kind: 'state', setupState: value })
    const sendSupervisor = (received: EpicSupervisorStateReceived) => events$.next({ kind: 'supervisor', received })
    const status = (value: EpicTestProcessingEvents.StreamStatus) => events$.next({ kind: 'status', status: value })

    beforeEach(() => {
        vi.useFakeTimers()
        vi.clearAllMocks()
        events$ = new Subject()
        streamClosed = false
        changed = []
        api.fetchSetups.mockReturnValue(of([]))
        supervisorApi.fetchState.mockReturnValue(of({ online: false, receivedAt: null, state: null }))
        eventsClient.connect.mockImplementation(() => new Observable<EpicTestProcessingEvents.Event>((subscriber) => {
            const subscription = events$.subscribe(subscriber)
            return () => {
                streamClosed = true
                subscription.unsubscribe()
            }
        }))
        TestBed.configureTestingModule({
            providers: [
                EpicTestProcessingFacade,
                { provide: EpicTestProcessingApiClient, useValue: api },
                { provide: EpicSupervisorApiClient, useValue: supervisorApi },
                { provide: EpicTestProcessingEventsClient, useValue: eventsClient },
                { provide: EpicNotificationService, useValue: notifications },
            ],
        })
        facade = TestBed.inject(EpicTestProcessingFacade)
        facade.testChanged$.subscribe((testId) => changed.push(testId))
    })

    afterEach(() => {
        TestBed.resetTestingModule()
        vi.useRealTimers()
    })

    describe('the stream', () => {

        it('knows the states once a read of the setups answered, not while the reads fail (NIT 5 of the review)', () => {
            api.fetchSetups.mockReturnValue(throwError(() => httpError(502, 'Bad Gateway')))
            facade.connect()
            vi.advanceTimersByTime(5000)
            expect(facade.statesKnown()).toBe(false)

            api.fetchSetups.mockReturnValue(of([]))
            vi.advanceTimersByTime(5000)
            expect(facade.statesKnown()).toBe(true)
        })

        it('knows the states when the read at the open answers, not at the open: the states come after it', () => {
            const answer$ = new Subject<EpicTestProcessingSetupState[]>()
            api.fetchSetups.mockReturnValue(answer$)
            facade.connect()

            status('open')
            expect(facade.statesKnown()).toBe(false)
            send(setupState(1, 5))
            expect(facade.statesKnown()).toBe(false)

            answer$.next([setupState(1, 5)])
            expect(facade.statesKnown()).toBe(true)
        })

        it('knows the states when the read at the open fails: the stream gave them before the answer', () => {
            api.fetchSetups.mockReturnValue(throwError(() => httpError(502, 'Bad Gateway')))
            facade.connect()

            status('open')

            expect(facade.statesKnown()).toBe(true)
        })

        it('opens one stream, reads the setups once when it opens, and keeps the state of each setup', () => {
            facade.connect()
            facade.connect()
            expect(eventsClient.connect).toHaveBeenCalledTimes(1)
            expect(facade.stream()).toBe('connecting')
            expect(facade.streamDown()).toBe(false)

            status('open')
            send(setupState(1, 5, { current: Mock.newCurrent(11) }))
            send(setupState(2, 5, { last: Mock.newLast(10) }))

            expect(api.fetchSetups).toHaveBeenCalledTimes(1)
            expect(facade.streamUp()).toBe(true)
            expect(facade.setups().map((item) => item.testSetupId)).toEqual([1, 2])
            expect(facade.runningByTestId().get(11)?.phase).toBe(EpicTestProcessingPhase.Running)
            expect(facade.lastByTestId().get(10)?.testSetupId).toBe(2)
        })

        it('drops an older state of a setup', () => {
            facade.connect()
            send(setupState(1, 6, { current: Mock.newCurrent(11) }))
            send(setupState(1, 5))

            expect(facade.states().get(1)?.state?.seq).toBe(6)
        })

        it('reads the setups every 5 s while the stream is down, and stops when it is open again', () => {
            facade.connect()
            status('open')
            api.fetchSetups.mockClear()

            status('down')
            expect(facade.streamDown()).toBe(true)
            api.fetchSetups.mockReturnValue(of([setupState(1, 9, { current: Mock.newCurrent(11) })]))
            vi.advanceTimersByTime(4999)
            expect(api.fetchSetups).not.toHaveBeenCalled()
            vi.advanceTimersByTime(1)
            expect(api.fetchSetups).toHaveBeenCalledTimes(1)
            expect(facade.runningByTestId().has(11)).toBe(true)
            vi.advanceTimersByTime(5000)
            expect(api.fetchSetups).toHaveBeenCalledTimes(2)

            status('open')
            expect(api.fetchSetups).toHaveBeenCalledTimes(3)
            vi.advanceTimersByTime(60_000)
            expect(api.fetchSetups).toHaveBeenCalledTimes(3)
            expect(facade.streamUp()).toBe(true)
        })

        it('reads the setups also when the stream never opened, and keeps the page working when a read fails', () => {
            api.fetchSetups.mockReturnValue(throwError(() => httpError(502, 'Bad Gateway')))
            facade.connect()

            vi.advanceTimersByTime(10_000)

            expect(api.fetchSetups).toHaveBeenCalledTimes(2)
            expect(facade.setups()).toEqual([])
        })

        it('keeps a setup offline that the stream made offline while the read at the open was on its way', () => {
            const answer$ = new Subject<EpicTestProcessingSetupState[]>()
            api.fetchSetups.mockReturnValue(answer$)
            facade.connect()
            const online = setupState(1, 5, { current: Mock.newCurrent(11) })

            status('open')
            send(online)
            // the BFF found the setup quiet, after it made the answer of the read
            send({ ...online, online: false })
            answer$.next([online])

            expect(facade.states().get(1)?.online).toBe(false)
            expect(facade.runningByTestId().has(11)).toBe(false)
        })

        it('keeps a setup online that the stream gave first while the read at the open was on its way', () => {
            const answer$ = new Subject<EpicTestProcessingSetupState[]>()
            api.fetchSetups.mockReturnValue(answer$)
            facade.connect()

            status('open')
            send(setupState(1, 5))
            answer$.next([])

            expect(facade.states().get(1)?.online).toBe(true)
        })

        it('makes offline a setup that the BFF does not know any more when the stream opens again', () => {
            facade.connect()
            status('open')
            send(setupState(1, 5))
            status('down')

            api.fetchSetups.mockReturnValue(of([]))
            status('open')

            expect(facade.states().get(1)?.online).toBe(false)
        })

        it('gives testChanged when a test starts, changes its phase and ends, and not for its progress', () => {
            facade.connect()
            send(setupState(1, 5))
            send(setupState(1, 6, { current: Mock.newCurrent(11, { phase: EpicTestProcessingPhase.Starting, progress: null }) }))
            send(setupState(1, 7, { current: Mock.newCurrent(11) }))
            send(setupState(1, 8, { current: Mock.newCurrent(11, { progress: null }) }))
            send(setupState(1, 9, { last: Mock.newLast(11) }))
            send(setupState(1, 10, { last: Mock.newLast(11) }))

            expect(changed).toEqual([11, 11, 11])
        })

        it('reads the setups every 5 s while the tab is hidden (the stream is paused), without the mark "No live updates"', () => {
            facade.connect()
            status('open')
            api.fetchSetups.mockClear()

            status('paused')
            expect(facade.streamDown()).toBe(false)
            expect(facade.streamUp()).toBe(false)
            api.fetchSetups.mockReturnValue(of([setupState(1, 9, { current: Mock.newCurrent(11) })]))
            vi.advanceTimersByTime(5000)
            expect(api.fetchSetups).toHaveBeenCalledTimes(1)
            expect(changed).toEqual([])
            expect(facade.runningByTestId().has(11)).toBe(true)

            status('open')
            expect(api.fetchSetups).toHaveBeenCalledTimes(2)
            expect(facade.streamUp()).toBe(true)
        })

        it('closes the stream and ends the timers when the page is left', () => {
            facade.connect()
            status('down')

            facade.ngOnDestroy()
            vi.advanceTimersByTime(60_000)

            expect(streamClosed).toBe(true)
            expect(api.fetchSetups).not.toHaveBeenCalled()
        })

    })

    describe('the state of the Supervisor (#490)', () => {

        let supervisorValues: (EpicSupervisorStateReceived | null)[]

        beforeEach(() => {
            supervisorValues = []
            facade.supervisor$.subscribe((value) => supervisorValues.push(value))
        })

        it('keeps the last event supervisor of the one stream, and opens no second stream', () => {
            facade.connect()
            status('open')
            expect(facade.supervisorKnown()).toBe(true)

            sendSupervisor(supervisorState(3))
            sendSupervisor(supervisorState(4))

            expect(eventsClient.connect).toHaveBeenCalledTimes(1)
            expect(facade.supervisor()).toEqual(supervisorState(4))
            expect(facade.supervisorKnown()).toBe(true)
            expect(supervisorValues.map((value) => value?.state?.seq ?? null)).toEqual([null, null, 3, 4])
        })

        it('reads the state of the Supervisor once when the stream opens, next to the setups: a BFF that never saw one', () => {
            facade.connect()
            expect(facade.supervisorKnown()).toBe(false)

            status('open')

            expect(supervisorApi.fetchState).toHaveBeenCalledTimes(1)
            expect(facade.supervisor()).toEqual({ online: false, receivedAt: null, state: null })
            expect(facade.supervisorKnown()).toBe(true)
            vi.advanceTimersByTime(60_000)
            expect(supervisorApi.fetchState).toHaveBeenCalledTimes(1)
        })

        it('reads it every 5 s while the stream is down, with the setups, and stops when the stream is open again', () => {
            facade.connect()
            status('open')
            supervisorApi.fetchState.mockClear()

            status('down')
            supervisorApi.fetchState.mockReturnValue(of(supervisorState(9, false)))
            vi.advanceTimersByTime(4999)
            expect(supervisorApi.fetchState).not.toHaveBeenCalled()
            vi.advanceTimersByTime(1)
            expect(supervisorApi.fetchState).toHaveBeenCalledTimes(1)
            expect(facade.supervisor()).toEqual(supervisorState(9, false))
            vi.advanceTimersByTime(5000)
            expect(supervisorApi.fetchState).toHaveBeenCalledTimes(2)

            status('open')
            vi.advanceTimersByTime(60_000)
            expect(supervisorApi.fetchState).toHaveBeenCalledTimes(3)
        })

        it('knows the Supervisor when the first read failed: the page cannot ask it', () => {
            supervisorApi.fetchState.mockReturnValue(throwError(() => httpError(502, 'Bad Gateway')))
            facade.connect()

            vi.advanceTimersByTime(5000)

            expect(facade.supervisorKnown()).toBe(true)
            expect(facade.supervisor()).toBeNull()
        })

        it('keeps an event of the stream that came while a read was on its way: the stream is newer', () => {
            const answer$ = new Subject<EpicSupervisorStateReceived>()
            supervisorApi.fetchState.mockReturnValue(answer$)
            facade.connect()

            status('open')
            sendSupervisor(supervisorState(5))
            answer$.next(supervisorState(4))

            expect(facade.supervisor()).toEqual(supervisorState(5))
        })

        it('gives the setups when their read answers, also while the read of the Supervisor still waits (GetState: 3 s)', () => {
            supervisorApi.fetchState.mockReturnValue(new Subject<EpicSupervisorStateReceived>())
            api.fetchSetups.mockReturnValue(of([setupState(1, 5, { current: Mock.newCurrent(11) })]))
            facade.connect()

            status('open')

            expect(facade.runningByTestId().has(11)).toBe(true)
            expect(facade.statesKnown()).toBe(true)
            expect(facade.supervisorKnown()).toBe(false)
        })

        it('ends its Observable with the page', () => {
            let completed = false
            facade.supervisor$.subscribe({ complete: () => completed = true })

            facade.ngOnDestroy()

            expect(completed).toBe(true)
        })

    })

    describe('abort (directly to the agent, D17 of #471)', () => {

        it('says that the BFF did not answer when the error has no text', async () => {
            api.abortTest.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 0 })))

            const result = await facade.abort(12)

            expect(result).toEqual({ ok: false, message: 'Test 12 could not be aborted: the BFF did not answer' })
        })

        it('aborts a test: "aborting", "cancelled" for a test shown in starting, else "has ended"; a refusal as it is', async () => {
            facade.connect()
            send(setupState(2, 5, { current: Mock.newCurrent(12) }))
            api.abortTest.mockReturnValueOnce(of({ testId: 12, testSetupId: 2, phase: EpicTestProcessingPhase.Aborting }))
            await facade.abort(12)
            expect(notifications.success).toHaveBeenLastCalledWith('Test 12 is aborting on test setup 2', 'Abort test 12', false)

            // the page showed the test in starting: the answer recording is a cancel
            send(setupState(2, 6, { current: Mock.newCurrent(12, { phase: EpicTestProcessingPhase.Starting, progress: null }) }))
            api.abortTest.mockReturnValueOnce(of({ testId: 12, testSetupId: 2, phase: EpicTestProcessingPhase.Recording }))
            await facade.abort(12)
            expect(notifications.success).toHaveBeenLastCalledWith('Test 12 is cancelled on test setup 2', 'Abort test 12', false)

            // the test ended on its own and the page showed it in recording: nothing was cancelled (SHOULD 2 of the review)
            send(setupState(2, 7, { current: Mock.newCurrent(12, { phase: EpicTestProcessingPhase.Recording }) }))
            api.abortTest.mockReturnValueOnce(of({ testId: 12, testSetupId: 2, phase: EpicTestProcessingPhase.Recording }))
            await facade.abort(12)
            expect(notifications.success).toHaveBeenLastCalledWith(
                'Test 12 has ended on test setup 2: its outcome is being recorded',
                'Abort test 12',
                false,
            )

            const message = 'Test 12 does not run on test setup 2: it has ended, or it was never started here. See the state of the setup'
            api.abortTest.mockReturnValueOnce(throwError(() => httpError(409, message)))
            expect(await facade.abort(12)).toEqual({ ok: false, message })
            expect(notifications.error).toHaveBeenCalledWith(message, 'Abort test 12', false)
        })

        it('holds the test in `sending` while its call runs, and does not send it twice', async () => {
            const answer$ = new Subject<EpicTestProcessingAbortResult>()
            api.abortTest.mockReturnValue(answer$)

            const first = facade.abort(12)
            expect(facade.sending().has(12)).toBe(true)
            const second = await facade.abort(12)
            expect(second).toEqual({ ok: false, message: 'The request of test 12 is on its way: wait for its answer' })
            expect(api.abortTest).toHaveBeenCalledTimes(1)

            answer$.next({ testId: 12, testSetupId: 2, phase: EpicTestProcessingPhase.Aborting })
            await first
            expect(facade.sending().size).toBe(0)
        })

        it('shows no notice for an answer that comes after the page was left', async () => {
            const answer$ = new Subject<never>()
            api.abortTest.mockReturnValue(answer$)

            const pending = facade.abort(12)
            facade.ngOnDestroy()

            expect(await pending).toEqual({ ok: false, message: 'The page was left before the answer came' })
            expect(notifications.error).not.toHaveBeenCalled()
        })

        it('has no start: the UI runs a test through the Supervisor (#490)', () => {
            expect('start' in facade).toBe(false)
        })

    })

})
