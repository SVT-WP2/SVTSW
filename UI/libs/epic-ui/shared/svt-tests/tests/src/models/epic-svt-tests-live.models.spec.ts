import { ColDef, GridApi, IRowNode } from 'ag-grid-community'
import { AgIconActionsCell, AgLabelCell, EpicAgGridCell } from 'epic-ui/common/ag-grid'
import { EpicTestProcessingLive } from 'epic-ui/shared/svt-tests'
import { DEFAULT_SYSTEM_COLORS } from 'epic-ui/utils/colors'
import { Observable, of, Subject, throwError } from 'rxjs'
import {
    EpicSvtDutEntityName,
    EpicSvtTestResultStatus,
    EpicSvtTestStatus,
    EpicTestProcessingPhase,
    EpicTestProcessingProgress,
} from 'svt-ts-types'

import { EpicSvtTestsGrid } from './epic-svt-tests-grid.models'
import { EpicSvtTestsLive } from './epic-svt-tests-live.models'

import Grid = EpicSvtTestsGrid
import Live = EpicSvtTestsLive


const AT = '2026-12-12T08:00:00.000Z'

function row(id: number, status: EpicSvtTestStatus, resultMessage: string | null = null): Grid.RowEntity {
    return {
        id,
        dutEntityName: EpicSvtDutEntityName.Asic,
        dutId: 1,
        testTypeConfigId: 1,
        testSetupConfigId: 1,
        createdAt: AT,
        startedAt: status === EpicSvtTestStatus.Pending ? null : AT,
        finishedAt: null,
        pathToResult: null,
        testResultStatus: null,
        resultMessage,
        status,
        createdByUserId: 2,
        createdByUserName: 'Operator',
        testType: null,
        testTypeConfig: null,
        testSetup: null,
        testSetupConfig: null,
    }
}

function progress(step: number, percent: number | null, message: string | null = `${step * 10} V`): EpicTestProcessingProgress {
    return { step, totalSteps: 19, percent, message, at: AT }
}

function running(testId: number, phase: EpicTestProcessingPhase, testProgress: EpicTestProcessingProgress | null = null) {
    return { testId, testSetupId: 2, phase, progress: testProgress, userId: 2, acceptedAt: AT } satisfies EpicTestProcessingLive.RunningTest
}

function view(change: Partial<Live.View> = {}): Live.View {
    return { ...Live.EMPTY_VIEW, ...change }
}

function column(colDefs: ColDef[], colId: Grid.ColId): ColDef {
    const colDef = colDefs.find((item) => (item.colId ?? item.field) === colId)
    if (!colDef) {
        throw new Error(`No column ${colId}`)
    }
    return colDef
}

/** The arguments of a cell getter of the grid: the row, and the context of the list with its live view. */
function cellArgs(rowData: Grid.RowEntity, live: Live.View): EpicAgGridCell.CellParamValueGetterArgs<Grid.RowEntity> {
    return { rowData, params: { context: { live: { current: live } } } } as EpicAgGridCell.CellParamValueGetterArgs<Grid.RowEntity>
}

describe('EpicSvtTestsLive', () => {

    describe('the status cell', () => {

        it('shows the status of the DB when no agent shows the test: also a plain "Running"', () => {
            for (const status of Object.values(EpicSvtTestStatus)) {
                expect(Live.statusCellOf(row(7, status), view())).toEqual({ status, aborting: false, text: status, tooltip: null })
            }
        })

        it('shows "Running 37 %" while an agent runs the test, with the step, the message, the phase and the setup as its tooltip', () => {
            const live = view({ running: new Map([[7, running(7, EpicTestProcessingPhase.Running, progress(7, 36.8, '40 V'))]]) })

            expect(Live.statusCellOf(row(7, EpicSvtTestStatus.Running), live)).toEqual({
                status: EpicSvtTestStatus.Running,
                aborting: false,
                text: 'Running 37 %',
                tooltip: 'step 7 of 19: 40 V · phase running · test setup 2',
            })
        })

        it('shows "Running" without a percent, and "Aborting" in the phase aborting', () => {
            const starting = view({ running: new Map([[7, running(7, EpicTestProcessingPhase.Starting)]]) })
            expect(Live.statusCellOf(row(7, EpicSvtTestStatus.Running), starting))
                .toMatchObject({ text: 'Running', tooltip: 'phase starting · test setup 2' })

            const noPercent = view({ running: new Map([[7, running(7, EpicTestProcessingPhase.Running, progress(3, null))]]) })
            expect(Live.statusCellOf(row(7, EpicSvtTestStatus.Running), noPercent).text).toBe('Running')

            const aborting = view({ running: new Map([[7, running(7, EpicTestProcessingPhase.Aborting, progress(7, 36.8))]]) })
            expect(Live.statusCellOf(row(7, EpicSvtTestStatus.Running), aborting))
                .toMatchObject({ text: 'Aborting', aborting: true, status: EpicSvtTestStatus.Running })

            const recording = view({ running: new Map([[7, running(7, EpicTestProcessingPhase.Recording, progress(19, 100))]]) })
            expect(Live.statusCellOf(row(7, EpicSvtTestStatus.Running), recording).text).toBe('Running 100 %')
        })

        it('keeps the status of a row whose finish is in the DB, while the agent still shows the test in recording', () => {
            const message = 'Test 7 did not stop within 15 s after the abort and its tool was ended'
            const live = view({ running: new Map([[7, running(7, EpicTestProcessingPhase.Recording, progress(1, 5.3))]]) })

            expect(Live.statusCellOf(row(7, EpicSvtTestStatus.Failed, message), live))
                .toEqual({ status: EpicSvtTestStatus.Failed, aborting: false, text: EpicSvtTestStatus.Failed, tooltip: null })
            expect(Live.canAbort(row(7, EpicSvtTestStatus.Failed, message), live)).toBe(false)
            expect(Live.canRun(row(7, EpicSvtTestStatus.Failed, message), live)).toBe(false)
        })

        it('counts a test that an agent shows as running before the list read it again', () => {
            const live = view({ running: new Map([[7, running(7, EpicTestProcessingPhase.Starting)]]) })

            expect(Live.statusOf(row(7, EpicSvtTestStatus.Pending), live)).toBe(EpicSvtTestStatus.Running)
            expect(Live.statusCellOf(row(7, EpicSvtTestStatus.Pending), live).text).toBe('Running')
        })

        it('shows the result of the last of an agent while the row still says Running, with its message', () => {
            const last = {
                testId: 7,
                testSetupId: 2,
                resultStatus: EpicSvtTestResultStatus.Cancelled,
                message: 'Cancelled',
                finishedAt: AT,
            }
            const live = view({ last: new Map([[7, last]]) })

            expect(Live.statusOf(row(7, EpicSvtTestStatus.Running), live)).toBe(EpicSvtTestStatus.Cancelled)
            expect(Live.resultMessageOf(row(7, EpicSvtTestStatus.Running), live)).toBe('Cancelled')
            // a row that the DB already ended keeps its own status and message
            expect(Live.statusOf(row(7, EpicSvtTestStatus.Failed, 'its own'), live)).toBe(EpicSvtTestStatus.Failed)
            expect(Live.resultMessageOf(row(7, EpicSvtTestStatus.Failed, 'its own'), live)).toBe('its own')
            expect(Live.resultMessageOf(row(8, EpicSvtTestStatus.Running), live)).toBeNull()
        })

        it('maps each result to its status, as the BFF does', () => {
            expect(Live.statusOfResult(EpicSvtTestResultStatus.Success)).toBe(EpicSvtTestStatus.Completed)
            expect(Live.statusOfResult(EpicSvtTestResultStatus.PartialSuccess)).toBe(EpicSvtTestStatus.Completed)
            expect(Live.statusOfResult(EpicSvtTestResultStatus.Failure)).toBe(EpicSvtTestStatus.Failed)
            expect(Live.statusOfResult(EpicSvtTestResultStatus.Error)).toBe(EpicSvtTestStatus.Failed)
            expect(Live.statusOfResult(EpicSvtTestResultStatus.Cancelled)).toBe(EpicSvtTestStatus.Cancelled)
        })

        it('is the label of the column Status, from the live view in the context of the grid', () => {
            const status = column(Grid.getColDefs({ canRun: true }), Grid.ColId.status)
            const config = (status.cellRendererParams as AgLabelCell.CellExtraParams<Grid.RowEntity>).config as
                (args: EpicAgGridCell.CellParamValueGetterArgs<Grid.RowEntity>) => AgLabelCell.Config
            const format = status.valueFormatter as (params: { data: Grid.RowEntity; context: unknown }) => string
            const live = view({ running: new Map([[7, running(7, EpicTestProcessingPhase.Aborting, progress(7, 36.8))]]) })

            expect(format({ data: row(7, EpicSvtTestStatus.Running), context: { live: { current: live } } })).toBe('Aborting')
            expect(format({ data: row(7, EpicSvtTestStatus.Running), context: undefined })).toBe('Running')
            expect(config(cellArgs(row(7, EpicSvtTestStatus.Running), live))).toEqual({
                color: DEFAULT_SYSTEM_COLORS.WARNING_400,
                bgColor: DEFAULT_SYSTEM_COLORS.WARNING_50,
                tooltip: 'step 7 of 19: 70 V · phase aborting · test setup 2',
            })
            expect(config(cellArgs(row(7, EpicSvtTestStatus.Pending), view())))
                .toEqual({ color: DEFAULT_SYSTEM_COLORS.NEUTRAL_300, bgColor: DEFAULT_SYSTEM_COLORS.NEUTRAL_30 })
        })

    })

    describe('Run and Abort', () => {

        const actionsOf = (rowData: Grid.RowEntity, live: Live.View) => {
            const actions = column(Grid.getColDefs({ canRun: true }), Grid.ColId.actions)
            const getter = (actions.cellRendererParams as AgIconActionsCell.CellExtraParams<Grid.RowEntity>).actions as
                (args: EpicAgGridCell.CellParamValueGetterArgs<Grid.RowEntity>) => AgIconActionsCell.Action[]
            return getter(cellArgs(rowData, live))
        }

        it('has a play icon "Run" that sends Run, and a stop icon "Abort" that sends Abort', () => {
            const [run, abort] = actionsOf(row(7, EpicSvtTestStatus.Pending), view())

            expect(run).toMatchObject({ tooltip: 'Run', disabled: false })
            expect(run.onClick?.()).toEqual({ eventName: Grid.CellEventEvent.Run })
            expect(abort).toMatchObject({ tooltip: 'Abort', disabled: true })
            expect(abort.onClick?.()).toEqual({ eventName: Grid.CellEventEvent.Abort })
        })

        it('enables Run for a waiting test only, and Abort for a running one only, by the status of the DB', () => {
            const enabled = (status: EpicSvtTestStatus) => actionsOf(row(7, status), view()).map((action) => !action.disabled)

            expect(enabled(EpicSvtTestStatus.Pending)).toEqual([true, false])
            expect(enabled(EpicSvtTestStatus.Running)).toEqual([false, true])
            expect(enabled(EpicSvtTestStatus.Completed)).toEqual([false, false])
            expect(enabled(EpicSvtTestStatus.Failed)).toEqual([false, false])
            expect(enabled(EpicSvtTestStatus.Cancelled)).toEqual([false, false])
        })

        it('enables Abort for a test that an agent shows in each phase, before the row says Running', () => {
            for (const phase of Object.values(EpicTestProcessingPhase)) {
                const live = view({ running: new Map([[7, running(7, phase)]]) })
                expect(actionsOf(row(7, EpicSvtTestStatus.Pending), live).map((action) => !action.disabled)).toEqual([false, true])
            }
        })

        it('disables both while the request of the test is on its way', () => {
            const live = view({ sending: new Set([7]) })

            expect(actionsOf(row(7, EpicSvtTestStatus.Pending), live).map((action) => action.disabled)).toEqual([true, true])
            expect(actionsOf(row(7, EpicSvtTestStatus.Running), live).map((action) => action.disabled)).toEqual([true, true])
            expect(actionsOf(row(8, EpicSvtTestStatus.Pending), live)[0].disabled).toBe(false)
        })

        it('leaves the actions column out for a user who may not run tests', () => {
            const ids = (canRun: boolean) => Grid.getColDefs({ canRun }).map((colDef) => colDef.colId ?? colDef.field)

            expect(ids(true)).toContain(Grid.ColId.actions)
            expect(ids(false)).not.toContain(Grid.ColId.actions)
        })

    })

    describe('the live cells of a row are drawn again only when its live state changed', () => {

        it('gives the tests whose running entry, last or request changed', () => {
            const before = view({
                running: new Map([
                    [7, running(7, EpicTestProcessingPhase.Running, progress(3, 15))],
                    [8, running(8, EpicTestProcessingPhase.Running, progress(3, 15))],
                ]),
            })
            const after = view({
                running: new Map([
                    [7, running(7, EpicTestProcessingPhase.Running, progress(4, 21))],
                    [8, running(8, EpicTestProcessingPhase.Running, progress(3, 15))],
                    [9, running(9, EpicTestProcessingPhase.Starting)],
                ]),
                last: new Map([
                    [6, { testId: 6, testSetupId: 1, resultStatus: EpicSvtTestResultStatus.Success, message: 'ok', finishedAt: AT }],
                ]),
                sending: new Set([5]),
            })

            expect(Live.changedRowIds(before, after).sort()).toEqual([5, 6, 7, 9])
            expect(Live.changedRowIds(after, after)).toEqual([])
            expect(Live.changedRowIds(after, view()).sort()).toEqual([5, 6, 7, 8, 9])

            // a new progress of 7 changes no button: only a test that appears, a last and a request do
            expect(Live.changedActionRowIds(before, after).sort()).toEqual([5, 6, 9])
            expect(Live.changedActionRowIds(after, view()).sort()).toEqual([5, 6, 7, 8, 9])
        })

        it('puts the new view into the context, and refreshes the live cells of the loaded rows that changed', () => {
            const holder: Live.Holder = { current: view() }
            const rowNodes = new Map<string, IRowNode<Grid.RowEntity>>([
                ['7', { data: row(7, EpicSvtTestStatus.Running) } as IRowNode<Grid.RowEntity>],
            ])
            const api = {
                isDestroyed: () => false,
                getRowNode: (id: string) => rowNodes.get(id),
                refreshCells: vi.fn(),
            }
            const next = view({
                running: new Map([
                    [7, running(7, EpicTestProcessingPhase.Running, progress(3, 15))],
                    [9, running(9, EpicTestProcessingPhase.Running, progress(3, 15))],
                ]),
            })

            Grid.applyLiveView(api as unknown as GridApi<Grid.RowEntity>, holder, next)

            expect(holder.current).toBe(next)
            expect(api.refreshCells.mock.calls).toEqual([
                [{ rowNodes: [rowNodes.get('7')], columns: [Grid.ColId.status, Grid.ColId.resultMessage], force: true }],
                [{ rowNodes: [rowNodes.get('7')], columns: [Grid.ColId.actions], force: true }],
            ])

            api.refreshCells.mockClear()
            Grid.applyLiveView(api as unknown as GridApi<Grid.RowEntity>, holder, { ...next })
            expect(api.refreshCells).not.toHaveBeenCalled()

            // a new progress draws the status again, and leaves the buttons alone (a click on them is not lost)
            Grid.applyLiveView(api as unknown as GridApi<Grid.RowEntity>, holder, view({
                running: new Map([[7, running(7, EpicTestProcessingPhase.Running, progress(4, 21))]]),
            }))
            expect(api.refreshCells.mock.calls).toEqual([
                [{ rowNodes: [rowNodes.get('7')], columns: [Grid.ColId.status, Grid.ColId.resultMessage], force: true }],
            ])
        })

        it('only keeps the view while the grid is not there yet', () => {
            const holder: Live.Holder = { current: view() }
            const next = view({ sending: new Set([7]) })

            Grid.applyLiveView(undefined, holder, next)

            expect(holder.current).toBe(next)
        })

    })

    describe('the read of one row when its test changed', () => {

        beforeEach(() => {
            vi.useFakeTimers()
        })

        afterEach(() => {
            vi.useRealTimers()
        })

        it('reads a test at once, then at most once a second, and the last change of a burst at its end', () => {
            const changed$ = new Subject<number>()
            const reads: number[] = []
            Live.rowReads(changed$, () => true, (testId) => of(testId)).subscribe((testId) => reads.push(testId))

            changed$.next(7)
            changed$.next(8)
            expect(reads).toEqual([7, 8])

            vi.advanceTimersByTime(100)
            changed$.next(7)
            vi.advanceTimersByTime(300)
            changed$.next(7)
            expect(reads).toEqual([7, 8])

            vi.advanceTimersByTime(600)
            expect(reads).toEqual([7, 8, 7])
            vi.advanceTimersByTime(5000)
            expect(reads).toEqual([7, 8, 7])
        })

        it('reads one test in order, the newest winning: a slow first read that answers after the second is dropped (NIT 1)', () => {
            const changed$ = new Subject<number>()
            const first = new Subject<string>()
            const second = new Subject<string>()
            const reads = [first, second]
            const rows: string[] = []
            Live.rowReads(changed$, () => true, () => reads.shift()!).subscribe((value) => rows.push(value))

            changed$.next(7)
            vi.advanceTimersByTime(100)
            changed$.next(7)
            vi.advanceTimersByTime(900)
            // the second read is on its way: the first one is dropped
            second.next('Completed')
            first.next('Running')

            expect(rows).toEqual(['Completed'])
        })

        it('leaves alone a test whose row the list does not have, and goes on after a read that failed', () => {
            const changed$ = new Subject<number>()
            const reads: number[] = []
            const read = (testId: number): Observable<number> => testId === 9 ? throwError(() => new Error('404')) : of(testId)
            Live.rowReads(changed$, (testId) => testId !== 8, read).subscribe((testId) => reads.push(testId))

            changed$.next(8)
            changed$.next(9)
            changed$.next(7)

            expect(reads).toEqual([7])
        })

    })

})
