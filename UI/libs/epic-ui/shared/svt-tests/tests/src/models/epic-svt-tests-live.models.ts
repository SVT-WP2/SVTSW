import { EpicTestProcessingLive } from 'epic-ui/shared/svt-tests'
import { asyncScheduler, catchError, debounceTime, EMPTY, filter, groupBy, mergeMap, Observable, switchMap, throttleTime } from 'rxjs'
import { EpicSvtTest, EpicSvtTestResultStatus, EpicSvtTestStatus, EpicTestProcessingPhase } from 'svt-ts-types'

import Live = EpicTestProcessingLive


/**
 * What the lists of tests show of the live state of the agents (#479): the status cell with the progress, Run and Abort,
 * and the read of one row when its test changed. Pure functions of a row of the list (what the DB has) and of the live
 * view that the page gives the list (from `EpicTestProcessingFacade`). "Running" comes from the DB (D3 of #470); the live
 * part is shown when an agent shows the test.
 */
export namespace EpicSvtTestsLive {

    /** The live state that a list of tests shows: the page gives it as an input. */
    export type View = {
        /** The tests that an online agent shows in `current` (`runningByTestId` of the facade). */
        running: ReadonlyMap<number, Live.RunningTest>
        /** The test of each `last`: its finish is in the DB (`lastByTestId`). */
        last: ReadonlyMap<number, Live.LastTest>
        /** The tests whose start or abort is on its way. */
        sending: ReadonlySet<number>
    }

    export const EMPTY_VIEW: View = { running: new Map(), last: new Map(), sending: new Set() }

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
        run: 'Run',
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

    /** The row has no result yet: Pending or Running in the DB. */
    export function isOpen(row: Row): boolean {
        return row.status === EpicSvtTestStatus.Pending || row.status === EpicSvtTestStatus.Running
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
     * test that is Running in the DB and that no agent shows keeps the plain `Running`.
     */
    export function statusCellOf(row: Row | undefined, view: View): StatusCell {
        if (!row) {
            return { status: undefined, aborting: false, text: '', tooltip: null }
        }
        const running = runningOf(row, view)
        if (!running) {
            const status = statusOf(row, view)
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

    /** Run: a test that waits (Pending, and no agent shows it) and whose request is not on its way. The agent decides the rest (D4). */
    export function canRun(row: Row | undefined, view: View): boolean {
        return !!row && statusOf(row, view) === EpicSvtTestStatus.Pending && !view.sending.has(row.id)
    }

    /** Abort: a test that is Running in the DB or that an agent shows, and whose request is not on its way. */
    export function canAbort(row: Row | undefined, view: View): boolean {
        return !!row && statusOf(row, view) === EpicSvtTestStatus.Running && !view.sending.has(row.id)
    }

    /** The tests whose cells change between two views: their running entry, their last, or their request on its way. */
    export function changedRowIds(previous: View, next: View): number[] {
        const result = new Set<number>()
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
     * it or stops naming it, or its request starts or ends. A new progress or phase changes no button: the actions cell
     * is not drawn again for it, so that a click on it is not lost while the test runs.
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
