import { Component, computed, effect, EventEmitter, input, Input, Output } from '@angular/core'
import { AgGridModule } from 'ag-grid-angular'
import { GridApi, GridReadyEvent, RowClickedEvent } from 'ag-grid-community'
import { AgGridCellEventDirective, AgIconActionsCellModule, EpicAgGridCell } from 'epic-ui/common/ag-grid'
import { BaseComponent } from 'epic-ui/utils'

import { EpicSvtTestsGrid, EpicSvtTestsLive } from '../../models'

import Grid = EpicSvtTestsGrid


@Component({
    selector: 'epic-svt-dut-tests-list',
    templateUrl: 'epic-svt-dut-tests-list.component.html',
    standalone: true,
    imports: [
        AgGridModule,
        AgIconActionsCellModule,
        AgGridCellEventDirective,
    ],
})
export class EpicSvtDutTestsListComponent extends BaseComponent {

    /** Every test of the DUT, already narrowed down by the filter bar — see `EpicSvtDutTestsDataSource`. */
    @Input({ required: true }) entitiesList: Grid.RowEntity[] = []

    @Output() rowClicked$ = new EventEmitter<Grid.RowEntity>()
    @Output() details$ = new EventEmitter<Grid.RowEntity>()
    @Output() run$ = new EventEmitter<Grid.RowEntity>()
    @Output() abort$ = new EventEmitter<Grid.RowEntity>()

    /** The live state of the agents, from the facade of the container: the status cell, Run and Abort follow it. */
    readonly live = input<EpicSvtTestsLive.View>(EpicSvtTestsLive.EMPTY_VIEW)
    /** The user may run and abort tests (the role `User`, `epicHasRole` of the container): the list has Run and Abort. */
    readonly canRun = input(false)

    // the page already is one single DUT, so both DUT columns would repeat the same value in every row
    readonly colDefs = computed(() => Grid.getColDefs({
        excludeColIds: [Grid.ColId.dutEntityName, Grid.ColId.dutId],
        canRun: this.canRun(),
    }))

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

}
