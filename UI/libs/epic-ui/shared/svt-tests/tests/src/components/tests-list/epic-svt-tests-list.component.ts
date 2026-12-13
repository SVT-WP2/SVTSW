import { Component, computed, effect, EventEmitter, input, Input, Output } from '@angular/core'
import { AgGridModule } from 'ag-grid-angular'
import { GridApi, GridReadyEvent, IDatasource } from 'ag-grid-community'
import { AgGridCellEventDirective, AgIconActionsCellModule, EpicAgGridCell } from 'epic-ui/common/ag-grid'
import { BaseComponent } from 'epic-ui/utils'

import { EpicSvtTestsGrid, EpicSvtTestsLive } from '../../models'

import Grid = EpicSvtTestsGrid


@Component({
    selector: 'epic-svt-tests-list',
    templateUrl: 'epic-svt-tests-list.component.html',
    standalone: true,
    imports: [
        AgGridModule,
        AgIconActionsCellModule,
        AgGridCellEventDirective,
    ],
})
export class EpicSvtTestsListComponent extends BaseComponent {

    /** Rows are pulled block by block by the grid itself — see `EpicSvtTestsGridDataSource`. */
    @Input({ required: true }) datasource: IDatasource | undefined

    @Output() rowClicked$ = new EventEmitter<Grid.RowEntity>()
    @Output() details$ = new EventEmitter<Grid.RowEntity>()
    @Output() run$ = new EventEmitter<Grid.RowEntity>()
    @Output() abort$ = new EventEmitter<Grid.RowEntity>()

    /** The live state of the agents, from the facade of the page: the status cell, Run and Abort follow it. */
    readonly live = input<EpicSvtTestsLive.View>(EpicSvtTestsLive.EMPTY_VIEW)
    /** The user may run and abort tests (the role `User`, `epicHasRole` of the page): the list has Run and Abort. */
    readonly canRun = input(false)

    readonly colDefs = computed(() => Grid.getColDefs({ canRun: this.canRun() }))

    /** The live view that the cells read, in the context of the grid (`EpicSvtTestsGrid.applyLiveView` changes it). */
    readonly liveHolder: EpicSvtTestsLive.Holder = { current: EpicSvtTestsLive.EMPTY_VIEW }

    readonly gridOptions = Grid.getGridOptions(this.liveHolder)

    protected gridApi: GridApi<Grid.RowEntity> | undefined

    constructor() {
        super()
        effect(() => Grid.applyLiveView(this.gridApi, this.liveHolder, this.live()))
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

    /** The row of a test is loaded: the infinite row model holds only the blocks that the user scrolled to. */
    hasRow(testId: number): boolean {
        return !!this.gridApi?.getRowNode(String(testId))?.data
    }

    /** Shows a test that was read again in its row; a row that is not loaded (any more) is left alone. */
    updateRow(row: Grid.RowEntity): void {
        const rowNode = this.gridApi?.getRowNode(String(row.id))
        if (rowNode?.data) {
            rowNode.setData(row)
        }
    }

}
