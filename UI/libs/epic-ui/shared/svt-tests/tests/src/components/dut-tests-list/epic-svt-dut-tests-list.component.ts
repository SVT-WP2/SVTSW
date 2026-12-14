import { Component, computed, effect, EventEmitter, input, Input, Output, signal } from '@angular/core'
import { AgGridModule } from 'ag-grid-angular'
import { GridApi, GridReadyEvent, RowClickedEvent } from 'ag-grid-community'
import { AgGridCellEventDirective, AgIconActionsCellModule, EpicAgGridCell } from 'epic-ui/common/ag-grid'
import { BaseComponent } from 'epic-ui/utils'

import { EpicSvtTestsGrid, EpicSvtTestsLive, EpicSvtTestsSelection } from '../../models'
import { EpicSvtTestsSelectionBarComponent } from '../tests-selection-bar'

import Grid = EpicSvtTestsGrid


@Component({
    selector: 'epic-svt-dut-tests-list',
    templateUrl: 'epic-svt-dut-tests-list.component.html',
    standalone: true,
    imports: [
        AgGridModule,
        AgIconActionsCellModule,
        AgGridCellEventDirective,
        EpicSvtTestsSelectionBarComponent,
    ],
})
export class EpicSvtDutTestsListComponent extends BaseComponent {

    /** Every test of the DUT, already narrowed down by the filter bar — see `EpicSvtDutTestsDataSource`. */
    @Input({ required: true }) entitiesList: Grid.RowEntity[] = []

    @Output() rowClicked$ = new EventEmitter<Grid.RowEntity>()
    @Output() details$ = new EventEmitter<Grid.RowEntity>()
    @Output() run$ = new EventEmitter<Grid.RowEntity>()
    @Output() cancel$ = new EventEmitter<Grid.RowEntity>()
    @Output() abort$ = new EventEmitter<Grid.RowEntity>()
    /** "Run selected" (#491): the ids that it sends and the rows picked at the click; the container calls `run` of the Supervisor. */
    @Output() runSelected$ = new EventEmitter<EpicSvtTestsSelection.Click>()
    /** "Cancel selected" (#491): the picked waiting and running tests, and the rows picked; the container asks, then calls `cancel`. */
    @Output() cancelSelected$ = new EventEmitter<EpicSvtTestsSelection.Click<EpicSvtTestsSelection.CancelButton>>()

    /**
     * The live state of the agents and of the Supervisor, from the facades of the container: the status cell, Run, Cancel and
     * Abort follow it.
     */
    readonly live = input<EpicSvtTestsLive.View>(EpicSvtTestsLive.EMPTY_VIEW)
    /**
     * The user may run, cancel and abort tests (the role `User`, `epicHasRole` of the container): the list has the buttons,
     * the check boxes of the rows and "Run selected" and "Cancel selected" above them.
     */
    readonly canRun = input(false)
    /** A call of the Supervisor on its way, and whether a Supervisor runs: "Run selected" and "Cancel selected" follow it. */
    readonly selectionContext = input<EpicSvtTestsSelection.Context>(EpicSvtTestsSelection.IDLE)

    // the page already is one single DUT, so both DUT columns would repeat the same value in every row
    readonly colDefs = computed(() => Grid.getColDefs({
        excludeColIds: [Grid.ColId.dutEntityName, Grid.ColId.dutId],
        canRun: this.canRun(),
    }))
    /** A check box per row for a user who may run tests; the one of the header picks the rows of the filter (#491). */
    readonly rowSelection = computed(() => Grid.getRowSelection(this.canRun(), 'clientSide'))

    /** The picked rows, with the data that the grid has for them now. */
    readonly selectedRows = signal<Grid.RowEntity[]>([])
    /** "Run selected" and "Cancel selected": what they send, and whether they are on. */
    readonly selection = computed(() => EpicSvtTestsSelection.viewOf(this.selectedRows(), this.live(), this.selectionContext()))

    /** The live view that the cells read, in the context of the grid (`EpicSvtTestsGrid.applyLiveView` changes it). */
    readonly liveHolder: EpicSvtTestsLive.Holder = { current: EpicSvtTestsLive.EMPTY_VIEW }

    readonly gridOptions = Grid.getClientSideGridOptions(this.liveHolder)

    protected gridApi: GridApi<Grid.RowEntity> | undefined

    constructor() {
        super()
        effect(() => Grid.applyLiveView(this.gridApi, this.liveHolder, this.live()))
    }

    onGridReady(event: GridReadyEvent<Grid.RowEntity>): void {
        this.gridApi = event.api
    }

    onCellEvent(event: EpicAgGridCell.CellRendererEvent<Grid.CellEventEvent, any, Grid.RowEntity>): void {
        switch (event.eventName) {
            case Grid.CellEventEvent.Details:
                this.details$.emit(event.rowData)
                break
            case Grid.CellEventEvent.Run:
                this.run$.emit(event.rowData)
                break
            case Grid.CellEventEvent.Cancel:
                this.cancel$.emit(event.rowData)
                break
            case Grid.CellEventEvent.Abort:
                this.abort$.emit(event.rowData)
                break
            default:
            // DO NOTHING
        }
    }

    onRowClicked(event: RowClickedEvent<Grid.RowEntity>): void {
        this.rowClicked$.emit(event.data)
    }

    /**
     * The person picked or let go of rows, or the rows changed: a row that the filter leaves out is let go by the grid, and
     * a row read again keeps its pick with its new data (the buttons above the list count its new status).
     */
    onSelectionChanged(): void {
        this.selectedRows.set(this.gridApi && !this.gridApi.isDestroyed() ? this.gridApi.getSelectedRows() : [])
    }

    onRunSelected(button: EpicSvtTestsSelection.Button): void {
        this.runSelected$.emit({ button, pickedIds: this.pickedIds() })
    }

    onCancelSelected(button: EpicSvtTestsSelection.CancelButton): void {
        this.cancelSelected$.emit({ button, pickedIds: this.pickedIds() })
    }

    /**
     * Lets go of the picked rows of `testIds` (the container, after an answered call of "Run selected" or "Cancel
     * selected": the rows picked at the click), or of every picked row.
     */
    clearSelection(testIds?: readonly number[]): void {
        Grid.deselect(this.gridApi, testIds)
        this.onSelectionChanged()
    }

    protected pickedIds(): number[] {
        return this.selectedRows().map((row) => row.id)
    }

}
