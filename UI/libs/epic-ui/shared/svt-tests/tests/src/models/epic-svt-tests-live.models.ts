import { EpicSupervisorLive, EpicTestProcessingLive } from 'epic-ui/shared/svt-tests'
import { asyncScheduler, catchError, debounceTime, EMPTY, filter, groupBy, mergeMap, Observable, switchMap, throttleTime } from 'rxjs'
import { EpicSvtTest, EpicSvtTestResultStatus, EpicSvtTestStatus, EpicTestProcessingPhase } from 'svt-ts-types'

import Live = EpicTestProcessingLive
import SupervisorLive = EpicSupervisorLive


/**
 * What the lists of tests show of the live state of the agents (#479) and of the Supervisor (#490): the status cell with
 * the progress or the place in the queue, Run, Cancel and Abort, and the read of one row when its test changed. Pure
 * functions of a row of the list (what the DB has) and of the live view that the page gives the list (from
 * `EpicTestProcessingFacade` and `EpicSupervisorFacade`). "Running" and "Queued" come from the DB (D3 of #470, #489); the
 * live part is shown when an agent shows the test, or when the Supervisor shows its place.
 */
export namespace EpicSvtTestsLive {

    /** The live state that a list of tests shows: the page gives it as an input. */
    export type View = {
        /** The tests that an online agent shows in `current` (`runningByTestId` of the facade). */
        running: ReadonlyMap<number, Live.RunningTest>
        /** The test of each `last`: its finish is in the DB (`lastByTestId`). */
        last: ReadonlyMap<number, Live.LastTest>
        /** The tests whose run, cancel or abort is on its way (`sending` of both facades). */
        sending: ReadonlySet<number>
        /** The place of each waiting test in the queue of its setup (`placeByTestId` of `EpicSupervisorFacade`). */
        places: ReadonlyMap<number, SupervisorLive.Place>
        /** What the Supervisor does with each setup (`setupById`): the hold of a queue. */
        setups: ReadonlyMap<number, SupervisorLive.SetupView>
    }

    export const EMPTY_VIEW: View = { running: new Map(), last: new Map(), sending: new Set(), places: new Map(), setups: new Map() }

    /** The stop icon of a row: Cancel of a waiting test (`CancelTests` of the Supervisor), or Abort of a running one. */
    export type StopKind = 'cancel' | 'abort'

    /** The live view in the context of a grid, as the list puts it there and its cells read it. */
    export type Holder = { current: View }

    export type GridContext = { live?: Holder }

    /** What a row needs: a test as the DB has it. */
    export type Row = Pick<EpicSvtTest, 'id' | 'status' | 'resultMessage'>

    /** A test changes its row at most once a second: a burst of changes gives a read at once and one at its end. */
    export const ROW_READ_INTERVAL_MS = 1000

    /** A test that changed nothing for this long frees its group of reads: the page keeps no group per test for its life. */
    export const ROW_READ_IDLE_MS = 30_000

    export const TEXT = {
        run: 'Run: put the test into the queue of its test setup',
        cancel: 'Cancel',
        abort: 'Abort',
        aborting: 'Aborting',
        onSetup: (testSetupId: number) => `test setup ${testSetupId}`,
    } as const

    export function viewOf(context: unknown): View {
        return (context as GridContext | null | undefined)?.live?.current ?? EMPTY_VIEW
    }

    /** The status of a result, as the BFF derives it (`resolveEpicSvtTestStatus`). */
    export function statusOfResult(resultStatus: EpicSvtTestResultStatus): EpicSvtTestStatus {
        switch (resultStatus) {
            case EpicSvtTestResultStatus.Success:
            case EpicSvtTestResultStatus.PartialSuccess:
                return EpicSvtTestStatus.Completed
            case EpicSvtTestResultStatus.Cancelled:
                return EpicSvtTestStatus.Cancelled
            default:
                return EpicSvtTestStatus.Failed
        }
    }

    /**
     * The row has no result yet: Pending, Queued or Running in the DB. An agent can show a queued test (the Supervisor
     * started it, or a person did), as a pending one.
     */
    export function isOpen(row: Row): boolean {
        return row.status === EpicSvtTestStatus.Pending
            || row.status === EpicSvtTestStatus.Queued
            || row.status === EpicSvtTestStatus.Running
    }

    /** The test that an agent shows in `current`, while the row has no result yet; a finish in the DB wins (D3). */
    export function runningOf(row: Row, view: View): Live.RunningTest | null {
        return isOpen(row) ? view.running.get(row.id) ?? null : null
    }

    /**
     * The status of a test with what the agents show: Running while an agent shows it in `current` (also before the list
     * read it again); the status of its result when a `last` names it and the row has none yet; else the status of the
     * row. A row whose finish is in the DB keeps its status: an agent may still show the test in `recording` for up to
     * about 40 s after it wrote the finish (while the process of its tool ends: 20 s, then 10 s after SIGTERM and 10 s
     * after SIGKILL).
     */
    export function statusOf(row: Row, view: View): EpicSvtTestStatus {
        if (runningOf(row, view)) {
            return EpicSvtTestStatus.Running
        }
        const last = view.last.get(row.id)
        if (last && isOpen(row)) {
            return statusOfResult(last.resultStatus)
        }
        return row.status
    }

    /** The result message of a row, or the one of the `last` that names it while the row has none yet. */
    export function resultMessageOf(row: Row | undefined, view: View): string | null {
        if (!row) {
            return null
        }
        if (row.resultMessage) {
            return row.resultMessage
        }
        const last = view.last.get(row.id)
        return last && statusOf(row, view) !== row.status ? last.message : null
    }

    export type StatusCell = {
        /** The status the colours follow; `Aborting` wears the colours of a warning. */
        status: EpicSvtTestStatus | undefined
        aborting: boolean
        text: string
        tooltip: string | null
    }

    /**
     * The status cell: `Running 37 %` (the percent when the tool gives one), `Aborting` in the phase `aborting`, with the
     * step, the message, the phase and the setup as its tooltip (`step 7 of 19: 40 V · phase running · test setup 2`); a
     * test that is Running in the DB and that no agent shows keeps the plain `Running`. A waiting test (Queued, and no
     * online agent shows it) is `Queued`, or `Queued (3)` when the Supervisor shows its place, with the place and the
     * reason of a hold of its setup as its tooltip (`Place 3 in the queue of test setup 2`, `The queue waits: <reason>`).
     */
    export function statusCellOf(row: Row | undefined, view: View): StatusCell {
        if (!row) {
            return { status: undefined, aborting: false, text: '', tooltip: null }
        }
        const running = runningOf(row, view)
        if (!running) {
            const status = statusOf(row, view)
            if (status === EpicSvtTestStatus.Queued) {
                return queuedCellOf(row, view)
            }
            return { status, aborting: false, text: status, tooltip: null }
        }
        const aborting = running.phase === EpicTestProcessingPhase.Aborting
        const percent = Live.percentText(running.progress)
        const text = aborting ? TEXT.aborting : [EpicSvtTestStatus.Running, percent].filter(Boolean).join(' ')
        const tooltip = [Live.progressText(running.progress), Live.TEXT.phase(running.phase), TEXT.onSetup(running.testSetupId)]
            .filter(Boolean)
            .join(' · ')
        return { status: EpicSvtTestStatus.Running, aborting, text, tooltip }
    }

    /** The cell of a waiting test: `Queued (3)` with its place and the hold of its setup, or `Queued`. */
    function queuedCellOf(row: Row, view: View): StatusCell {
        const place = view.places.get(row.id) ?? null
        if (!place) {
            return { status: EpicSvtTestStatus.Queued, aborting: false, text: SupervisorLive.TEXT.queued(null), tooltip: null }
        }
        const reason = view.setups.get(place.testSetupId)?.hold?.reason
        const parts = [
            SupervisorLive.TEXT.place(place.place, place.testSetupId),
            ...(reason ? [SupervisorLive.TEXT.queueWaits(reason)] : []),
        ]
        // one line, as the tooltip of a running test: the tooltip of a cell shows no line break
        const tooltip = parts.join(' · ')
        return { status: EpicSvtTestStatus.Queued, aborting: false, text: SupervisorLive.TEXT.queued(place.place), tooltip }
    }

    /**
     * Run: a test that nobody asked to run (Pending, and no agent shows it) and whose request is not on its way: it goes
     * into the queue of its setup (`RunTests` of the Supervisor). A queued test is not queued again. The Supervisor and
     * the agent decide the rest (D4).
     */
    export function canRun(row: Row | undefined, view: View): boolean {
        return !!row && statusOf(row, view) === EpicSvtTestStatus.Pending && !view.sending.has(row.id)
    }

    /**
     * The meaning of the stop icon of a row: `cancel` for a waiting test (Queued, and no online agent shows it), else
     * `abort` (a test that runs; for any other test the icon is off).
     */
    export function stopKindOf(row: Row | undefined, view: View): StopKind {
        return !!row && statusOf(row, view) === EpicSvtTestStatus.Queued ? 'cancel' : 'abort'
    }

    /** Cancel: a waiting test (Queued, and no online agent shows it) whose request is not on its way. */
    export function canCancel(row: Row | undefined, view: View): boolean {
        return !!row && statusOf(row, view) === EpicSvtTestStatus.Queued && !view.sending.has(row.id)
    }

    /**
     * Abort: a test that is Running in the DB or that an agent shows, and whose request is not on its way. It goes to the
     * agent directly (#479, D17 of #471): it works also when the Supervisor does not run.
     */
    export function canAbort(row: Row | undefined, view: View): boolean {
        return !!row && statusOf(row, view) === EpicSvtTestStatus.Running && !view.sending.has(row.id)
    }

    /**
     * The tests whose cells change between two views: their running entry, their last, their request on its way, their
     * place in a queue, or the hold of the setup of that queue.
     */
    export function changedRowIds(previous: View, next: View): number[] {
        const result = new Set<number>()
        for (const testId of new Set([...previous.places.keys(), ...next.places.keys()])) {
            const before = previous.places.get(testId)
            const after = next.places.get(testId)
            const holdOf = (view: View, place: SupervisorLive.Place | undefined) => place
                ? view.setups.get(place.testSetupId)?.hold?.reason ?? null
                : null
            const moved = before?.place !== after?.place || before?.testSetupId !== after?.testSetupId
            if (moved || holdOf(previous, before) !== holdOf(next, after)) {
                result.add(testId)
            }
        }
        for (const testId of new Set([...previous.running.keys(), ...next.running.keys()])) {
            if (!isSameRunning(previous.running.get(testId), next.running.get(testId))) {
                result.add(testId)
            }
        }
        for (const testId of new Set([...previous.last.keys(), ...next.last.keys()])) {
            if (!isSameLast(previous.last.get(testId), next.last.get(testId))) {
                result.add(testId)
            }
        }
        for (const testId of new Set([...previous.sending, ...next.sending])) {
            if (previous.sending.has(testId) !== next.sending.has(testId)) {
                result.add(testId)
            }
        }
        return [...result]
    }

    /**
     * The tests whose buttons may change between two views: an agent shows the test or stops showing it, a `last` names
     * it or stops naming it, or its request starts or ends. A new progress or phase, or a new place in a queue, changes no
     * button: the actions cell is not drawn again for it, so that a click on it is not lost while the test runs or waits.
     */
    export function changedActionRowIds(previous: View, next: View): number[] {
        const result = new Set<number>()
        const differ = (left: ReadonlySet<number> | ReadonlyMap<number, unknown>, right: typeof left) => {
            for (const testId of new Set([...left.keys(), ...right.keys()])) {
                if (left.has(testId) !== right.has(testId)) {
                    result.add(testId)
                }
            }
        }
        differ(previous.running, next.running)
        differ(previous.last, next.last)
        differ(previous.sending, next.sending)
        return [...result]
    }

    /**
     * The rows to show again when tests change (`testChanged$` of the facade), by test:
     *
     * - at most one read of a test per `ms`: the first change at once, the last change of a burst at its end;
     * - only of a test whose row the list has (`hasRow`, asked when the read is due);
     * - the reads of one test are sequential, the newest winning: a read that is still on its way when the next one
     *   starts is dropped, so an older answer never comes after a newer one;
     * - a read that fails is left out; a test that changed nothing for `idleMs` frees its group.
     */
    export function rowReads<TRow>(
        changed$: Observable<number>,
        hasRow: (testId: number) => boolean,
        read: (testId: number) => Observable<TRow>,
        ms = ROW_READ_INTERVAL_MS,
        idleMs = ROW_READ_IDLE_MS,
    ): Observable<TRow> {
        return changed$.pipe(
            groupBy((testId) => testId, { duration: (group) => group.pipe(debounceTime(idleMs)) }),
            mergeMap((group) => group.pipe(
                throttleTime(ms, asyncScheduler, { leading: true, trailing: true }),
                filter((testId) => hasRow(testId)),
                switchMap((testId) => read(testId).pipe(catchError(() => EMPTY))),
            )),
        )
    }

    function isSameRunning(left: Live.RunningTest | undefined, right: Live.RunningTest | undefined): boolean {
        if (!left || !right) {
            return left === right
        }
        const leftProgress = left.progress
        const rightProgress = right.progress
        return left.phase === right.phase
            && left.testSetupId === right.testSetupId
            && leftProgress?.step === rightProgress?.step
            && leftProgress?.totalSteps === rightProgress?.totalSteps
            && leftProgress?.percent === rightProgress?.percent
            && leftProgress?.message === rightProgress?.message
    }

    function isSameLast(left: Live.LastTest | undefined, right: Live.LastTest | undefined): boolean {
        if (!left || !right) {
            return left === right
        }
        return left.resultStatus === right.resultStatus && left.message === right.message && left.finishedAt === right.finishedAt
    }

}
