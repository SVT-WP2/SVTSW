import { Component, computed, effect, EventEmitter, input, Input, OnChanges, Output, signal, SimpleChanges } from '@angular/core'
import { AgGridModule } from 'ag-grid-angular'
import { GridApi, GridReadyEvent, IDatasource } from 'ag-grid-community'
import { AgGridCellEventDirective, AgIconActionsCellModule, EpicAgGridCell } from 'epic-ui/common/ag-grid'
import { BaseComponent } from 'epic-ui/utils'

import { EpicSvtTestsGrid, EpicSvtTestsLive, EpicSvtTestsSelection } from '../../models'
import { EpicSvtTestsSelectionBarComponent } from '../tests-selection-bar'

import Grid = EpicSvtTestsGrid


@Component({
    selector: 'epic-svt-tests-list',
    templateUrl: 'epic-svt-tests-list.component.html',
    standalone: true,
    imports: [
        AgGridModule,
        AgIconActionsCellModule,
        AgGridCellEventDirective,
        EpicSvtTestsSelectionBarComponent,
    ],
})
export class EpicSvtTestsListComponent extends BaseComponent implements OnChanges {

    /** Rows are pulled block by block by the grid itself — see `EpicSvtTestsGridDataSource`. */
    @Input({ required: true }) datasource: IDatasource | undefined

    @Output() rowClicked$ = new EventEmitter<Grid.RowEntity>()
    @Output() details$ = new EventEmitter<Grid.RowEntity>()
    @Output() run$ = new EventEmitter<Grid.RowEntity>()
    @Output() cancel$ = new EventEmitter<Grid.RowEntity>()
    @Output() abort$ = new EventEmitter<Grid.RowEntity>()
    /** "Run selected" (#491): the ids that it sends and the rows picked at the click; the page calls `run` of the Supervisor. */
    @Output() runSelected$ = new EventEmitter<EpicSvtTestsSelection.Click>()
    /** "Cancel selected" (#491): the picked waiting and running tests, and the rows picked; the page asks, then calls `cancel`. */
    @Output() cancelSelected$ = new EventEmitter<EpicSvtTestsSelection.Click<EpicSvtTestsSelection.CancelButton>>()

    /**
     * The live state of the agents and of the Supervisor, from the facades of the page: the status cell, Run, Cancel and
     * Abort follow it.
     */
    readonly live = input<EpicSvtTestsLive.View>(EpicSvtTestsLive.EMPTY_VIEW)
    /**
     * The user may run, cancel and abort tests (the role `User`, `epicHasRole` of the page): the list has the buttons, the
     * check boxes of the rows and "Run selected" and "Cancel selected" above them.
     */
    readonly canRun = input(false)
    /** A call of the Supervisor on its way, and whether a Supervisor runs: "Run selected" and "Cancel selected" follow it. */
    readonly selectionContext = input<EpicSvtTestsSelection.Context>(EpicSvtTestsSelection.IDLE)

    readonly colDefs = computed(() => Grid.getColDefs({ canRun: this.canRun() }))
    /** A check box per loaded row for a user who may run tests; no "select all": the rows come in blocks (#491). */
    readonly rowSelection = computed(() => Grid.getRowSelection(this.canRun(), 'infinite'))

    /** The picked rows, with the data that the grid has for them now. */
    readonly selectedRows = signal<Grid.RowEntity[]>([])
    /** "Run selected" and "Cancel selected": what they send, and whether they are on. */
    readonly selection = computed(() => EpicSvtTestsSelection.viewOf(this.selectedRows(), this.live(), this.selectionContext()))

    /** The live view that the cells read, in the context of the grid (`EpicSvtTestsGrid.applyLiveView` changes it). */
    readonly liveHolder: EpicSvtTestsLive.Holder = { current: EpicSvtTestsLive.EMPTY_VIEW }

    readonly gridOptions = Grid.getGridOptions(this.liveHolder)

    protected gridApi: GridApi<Grid.RowEntity> | undefined

    constructor() {
        super()
        effect(() => Grid.applyLiveView(this.gridApi, this.liveHolder, this.live()))
    }

    /**
     * A new data source (another filter, a reload) starts the list again from its first block: the picked rows are let go,
     * so that no test is sent that the list does not show any more (the grid would keep them picked by their ids).
     */
    ngOnChanges(changes: SimpleChanges): void {
        if (changes['datasource'] && !changes['datasource'].firstChange) {
            this.clearSelection()
        }
    }

    onGridReady(event: GridReadyEvent<Grid.RowEntity>): void {
        this.gridApi = event.api
    }

    /**
     * The grid only shows its "no rows" overlay on its own for the client side row model, so with the infinite
     * one it has to be driven by hand. Until the first block arrives the grid still holds its placeholder row,
     * so the overlay never flashes over data that is merely still loading.
     */
    onModelUpdated(): void {
        if (!this.gridApi) {
            return
        }

        if (this.gridApi.getDisplayedRowCount() === 0) {
            this.gridApi.showNoRowsOverlay()
        }
        else {
            this.gridApi.hideOverlay()
        }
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

    onRowClicked(rowData: Grid.RowEntity): void {
        this.rowClicked$.emit(rowData)
    }

    /** The person picked or let go of rows. */
    onSelectionChanged(): void {
        this.syncSelection()
    }

    onRunSelected(button: EpicSvtTestsSelection.Button): void {
        this.runSelected$.emit({ button, pickedIds: this.pickedIds() })
    }

    onCancelSelected(button: EpicSvtTestsSelection.CancelButton): void {
        this.cancelSelected$.emit({ button, pickedIds: this.pickedIds() })
    }

    /**
     * Lets go of the picked rows of `testIds` (the page, after an answered call of "Run selected" or "Cancel selected": the
     * rows picked at the click), or of every picked row.
     */
    clearSelection(testIds?: readonly number[]): void {
        Grid.deselect(this.gridApi, testIds)
        this.syncSelection()
    }

    /** The row of a test is loaded: the infinite row model holds only the blocks that the user scrolled to. */
    hasRow(testId: number): boolean {
        return !!this.gridApi?.getRowNode(String(testId))?.data
    }

    /** Shows a test that was read again in its row; a row that is not loaded (any more) is left alone. */
    updateRow(row: Grid.RowEntity): void {
        const rowNode = this.gridApi?.getRowNode(String(row.id))
        if (rowNode?.data) {
            rowNode.setData(row)
            // a picked row keeps its pick with its new data: the buttons above the list count its new status
            if (rowNode.isSelected()) {
                this.syncSelection()
            }
        }
    }

    protected syncSelection(): void {
        this.selectedRows.set(this.gridApi && !this.gridApi.isDestroyed() ? this.gridApi.getSelectedRows() : [])
    }

    protected pickedIds(): number[] {
        return this.selectedRows().map((row) => row.id)
    }

}
