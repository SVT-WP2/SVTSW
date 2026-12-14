import { HttpErrorResponse } from '@angular/common/http'
import { TestBed } from '@angular/core/testing'
import { EpicSupervisorApiClient, EpicTestProcessingApiClient, EpicTestProcessingEvents, EpicTestProcessingEventsClient } from 'epic-ui/api'
import { EpicSupervisorMock } from 'epic-ui/api/__mock__'
import { EpicNotificationService } from 'epic-ui/common/components'
import { Observable, of, Subject, throwError } from 'rxjs'
import {
    EpicSupervisorSetup,
    EpicSupervisorSetupPhase,
    EpicSupervisorStateReceived,
    EpicSupervisorTestOutcome,
    EpicSupervisorTestResult,
    EpicSupervisorTestsResult,
} from 'svt-ts-types'

import { EpicSupervisorFacade } from './epic-supervisor.facade'
import { EpicTestProcessingFacade } from './epic-test-processing.facade'

import Mock = EpicSupervisorMock


const AT = '2026-12-13T08:00:00.000Z'

function received(seq: number, setups: EpicSupervisorSetup[], online = true): EpicSupervisorStateReceived {
    return { online, receivedAt: AT, state: Mock.newState({ seq, setups }, AT) }
}

function item(testId: number, outcome: EpicSupervisorTestOutcome, message: string | null = null): EpicSupervisorTestResult {
    return { testId, outcome, testSetupId: 1, message }
}

function httpError(status: number, message: string): HttpErrorResponse {
    return new HttpErrorResponse({ status, error: { statusCode: status, message } })
}

describe('EpicSupervisorFacade', () => {

    let events$: Subject<EpicTestProcessingEvents.Event>
    let processing: EpicTestProcessingFacade
    let facade: EpicSupervisorFacade
    let changed: number[]

    const api = { fetchSetups: vi.fn(), fetchSetupState: vi.fn(), abortTest: vi.fn() }
    const supervisorApi = { fetchState: vi.fn(), runTests: vi.fn(), cancelTests: vi.fn() }
    const eventsClient = { connect: vi.fn() }
    const notifications = { error: vi.fn(), success: vi.fn(), warning: vi.fn() }

    const send = (value: EpicSupervisorStateReceived) => events$.next({ kind: 'supervisor', received: value })
    const status = (value: EpicTestProcessingEvents.StreamStatus) => events$.next({ kind: 'status', status: value })

    beforeEach(() => {
        vi.useFakeTimers()
        vi.clearAllMocks()
        events$ = new Subject()
        changed = []
        api.fetchSetups.mockReturnValue(of([]))
        supervisorApi.fetchState.mockReturnValue(new Subject<EpicSupervisorStateReceived>())
        eventsClient.connect.mockImplementation(() => new Observable<EpicTestProcessingEvents.Event>((subscriber) => {
            const subscription = events$.subscribe(subscriber)
            return () => subscription.unsubscribe()
        }))
        TestBed.configureTestingModule({
            providers: [
                EpicTestProcessingFacade,
                EpicSupervisorFacade,
                { provide: EpicTestProcessingApiClient, useValue: api },
                { provide: EpicSupervisorApiClient, useValue: supervisorApi },
                { provide: EpicTestProcessingEventsClient, useValue: eventsClient },
                { provide: EpicNotificationService, useValue: notifications },
            ],
        })
        processing = TestBed.inject(EpicTestProcessingFacade)
        facade = TestBed.inject(EpicSupervisorFacade)
        facade.testChanged$.subscribe((testId) => changed.push(testId))
    })

    afterEach(() => {
        TestBed.resetTestingModule()
        vi.useRealTimers()
    })

    describe('the state, from the one stream of EpicTestProcessingFacade', () => {

        it('opens no stream of its own: the state comes from the stream of the agents', () => {
            processing.connect()
            status('open')
            send(received(5, [Mock.newSetup(1, { phase: EpicSupervisorSetupPhase.Running, testId: 11, waiting: 2, next: [12, 13] })]))

            expect(eventsClient.connect).toHaveBeenCalledTimes(1)
            expect(facade.online()).toBe(true)
            expect(facade.known()).toBe(true)
            expect(facade.down()).toBe(false)
            expect(facade.setupById().get(1)).toMatchObject({ phase: 'running', testId: 11, waiting: 2 })
            expect([...facade.placeByTestId()]).toEqual([[12, { place: 1, testSetupId: 1 }], [13, { place: 2, testSetupId: 1 }]])
        })

        it('is not down before it knows, and down once a state says that no Supervisor runs', () => {
            processing.connect()
            expect(facade.known()).toBe(false)
            expect(facade.down()).toBe(false)

            send(received(5, [], false))

            expect(facade.down()).toBe(true)
            expect(facade.online()).toBe(false)
        })

        it('is down when the first read failed (the page cannot reach the BFF), and from the polling while the stream is down', () => {
            supervisorApi.fetchState.mockReturnValue(throwError(() => httpError(502, 'Bad Gateway')))
            processing.connect()
            vi.advanceTimersByTime(5000)
            expect(facade.known()).toBe(true)
            expect(facade.down()).toBe(true)

            supervisorApi.fetchState.mockReturnValue(of(received(9, [Mock.newSetup(2, { next: [21] })])))
            vi.advanceTimersByTime(5000)
            expect(facade.down()).toBe(false)
            expect(facade.placeByTestId().get(21)).toEqual({ place: 1, testSetupId: 2 })
        })

        it('gives testChanged for each test that enters or leaves a next list between two states, not for the first state', () => {
            processing.connect()
            send(received(1, [Mock.newSetup(1, { next: [12, 13] })]))
            send(received(2, [Mock.newSetup(1, { next: [13, 14] })]))
            send(received(3, [Mock.newSetup(1, { next: [13, 14] })]))

            expect(changed).toEqual([12, 14])
        })

    })

    describe('run and cancel', () => {

        it('runs tests: the items, a notice, and testChanged for each queued test', async () => {
            const answer: EpicSupervisorTestsResult = { items: [item(5, EpicSupervisorTestOutcome.Queued)] }
            supervisorApi.runTests.mockReturnValue(of(answer))

            const result = await facade.run([5])

            expect(supervisorApi.runTests).toHaveBeenCalledWith([5])
            expect(result).toEqual({ ok: true, items: [item(5, EpicSupervisorTestOutcome.Queued)] })
            expect(notifications.success).toHaveBeenCalledWith('Test 5 is in the queue of test setup 1', 'Run test 5', false)
            expect(changed).toEqual([5])
        })

        it('warns with the count and the messages when some tests are refused, and reads every test again', async () => {
            supervisorApi.runTests.mockReturnValue(of({
                items: [item(5, EpicSupervisorTestOutcome.Queued), item(6, EpicSupervisorTestOutcome.Refused, 'Test 6 runs already')],
            }))

            const result = await facade.run([5, 6])

            expect(result.ok).toBe(true)
            expect(notifications.warning).toHaveBeenCalledWith('1 of 2 tests is in the queue: Test 6 runs already', 'Run 2 tests', false)
            expect(notifications.success).not.toHaveBeenCalled()
            // the refused test too: its row may be older than the DB (a test queued on another page behind the `next` list)
            expect(changed).toEqual([5, 6])
            // only the test that the answer changed waits for the read of its row
            expect([...facade.sending()]).toEqual([5])
        })

        it('cancels tests: "Test <n> is cancelled", or aborting on its setup', async () => {
            supervisorApi.cancelTests.mockReturnValueOnce(of({ items: [item(5, EpicSupervisorTestOutcome.Cancelled)] }))
            await facade.cancel([5])
            expect(notifications.success).toHaveBeenLastCalledWith('Test 5 is cancelled', 'Cancel test 5', false)

            supervisorApi.cancelTests.mockReturnValueOnce(of({ items: [item(6, EpicSupervisorTestOutcome.Aborting)] }))
            await facade.cancel([6])
            expect(notifications.success).toHaveBeenLastCalledWith('Test 6 is aborting on test setup 1', 'Cancel test 6', false)
            expect(supervisorApi.cancelTests.mock.calls).toEqual([[[5]], [[6]]])
            expect(changed).toEqual([5, 6])
        })

        it('shows a refusal of the whole request as it is, as an error, and reads every test again (it may have been served)', async () => {
            const message = 'The Supervisor does not run: tests cannot be queued or cancelled now'
            supervisorApi.runTests.mockReturnValue(throwError(() => httpError(503, message)))

            const result = await facade.run([5, 6])

            expect(result).toEqual({ ok: false, message })
            expect(notifications.error).toHaveBeenCalledWith(message, 'Run 2 tests', false)
            expect(changed).toEqual([5, 6])
        })

        it('says that the BFF did not answer when the error has no text', async () => {
            supervisorApi.cancelTests.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 0 })))

            expect(await facade.cancel([5])).toEqual({ ok: false, message: 'The tests could not be cancelled: the BFF did not answer' })
        })

        it('holds the tests in `sending` while the call runs, and sends no call that names one of them', async () => {
            const answer$ = new Subject<EpicSupervisorTestsResult>()
            supervisorApi.runTests.mockReturnValue(answer$)

            const first = facade.run([5, 6])
            expect([...facade.sending()]).toEqual([5, 6])
            expect(await facade.cancel([6])).toEqual({ ok: false, message: 'The request of test 6 is on its way: wait for its answer' })
            expect(supervisorApi.cancelTests).not.toHaveBeenCalled()

            answer$.next({ items: [item(5, EpicSupervisorTestOutcome.Queued), item(6, EpicSupervisorTestOutcome.Queued)] })
            await first
            // NIT-1 of the review: the rows still say Pending until they are read again
            expect([...facade.sending()]).toEqual([5, 6])
        })

        it('is `calling` while a call of run or cancel is on its way, also with two (the buttons of a selection, #491)', async () => {
            const run$ = new Subject<EpicSupervisorTestsResult>()
            const cancel$ = new Subject<EpicSupervisorTestsResult>()
            supervisorApi.runTests.mockReturnValue(run$)
            supervisorApi.cancelTests.mockReturnValue(cancel$)
            expect(facade.calling()).toBe(false)

            const run = facade.run([5])
            const cancel = facade.cancel([6])
            expect(facade.calling()).toBe(true)

            run$.next({ items: [item(5, EpicSupervisorTestOutcome.Queued)] })
            await run
            expect(facade.calling()).toBe(true)

            cancel$.error(httpError(503, 'The Supervisor does not answer'))
            await cancel
            expect(facade.calling()).toBe(false)

            // a call that is not sent (its test is on its way) does not count
            expect(await facade.run([5])).toMatchObject({ ok: false })
            expect(facade.calling()).toBe(false)
        })

        it('keeps a test that the answer changed in `sending` until its row is read again, at most 5 s (NIT-1 of the review)', async () => {
            supervisorApi.runTests.mockReturnValue(of({
                items: [item(5, EpicSupervisorTestOutcome.Queued), item(6, EpicSupervisorTestOutcome.Queued)],
            }))

            await facade.run([5, 6])
            expect([...facade.sending()]).toEqual([5, 6])
            expect(await facade.run([5])).toEqual({ ok: false, message: 'The request of test 5 is on its way: wait for its answer' })
            expect(supervisorApi.runTests).toHaveBeenCalledTimes(1)

            facade.rowRead(5)
            expect([...facade.sending()]).toEqual([6])
            facade.rowRead(5)
            facade.rowRead(42)
            expect([...facade.sending()]).toEqual([6])

            vi.advanceTimersByTime(4999)
            expect([...facade.sending()]).toEqual([6])
            vi.advanceTimersByTime(1)
            expect(facade.sending().size).toBe(0)
        })

        it('lets a refused test, and the tests of a refused request, leave `sending` with the answer: their rows stay', async () => {
            supervisorApi.cancelTests.mockReturnValueOnce(of({
                items: [item(5, EpicSupervisorTestOutcome.Cancelled), item(6, EpicSupervisorTestOutcome.Refused, 'Test 6 runs already')],
            }))
            await facade.cancel([5, 6])
            expect([...facade.sending()]).toEqual([5])

            supervisorApi.runTests.mockReturnValueOnce(throwError(() => httpError(503, 'The Supervisor does not answer')))
            await facade.run([7, 8])
            expect([...facade.sending()]).toEqual([5])
        })

        it('ends the waits for the rows with the page', async () => {
            supervisorApi.runTests.mockReturnValue(of({ items: [item(5, EpicSupervisorTestOutcome.Queued)] }))
            await facade.run([5])

            facade.ngOnDestroy()

            expect(vi.getTimerCount()).toBe(0)
        })

        it('shows no notice and gives no testChanged for an answer that comes after the page was left', async () => {
            supervisorApi.runTests.mockReturnValue(new Subject<never>())

            const pending = facade.run([5])
            facade.ngOnDestroy()

            expect(await pending).toEqual({ ok: false, message: 'The page was left before the answer came' })
            expect(notifications.error).not.toHaveBeenCalled()
            expect(changed).toEqual([])
        })

    })

})
