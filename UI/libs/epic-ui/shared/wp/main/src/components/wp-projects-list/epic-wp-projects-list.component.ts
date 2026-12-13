import { Component, computed, EventEmitter, input, Input, Output } from '@angular/core'
import { AgGridModule } from 'ag-grid-angular'
import { RowClickedEvent } from 'ag-grid-community'
import { AgGridCellEventDirective, AgIconActionsCellModule, EpicAgGridCell } from 'epic-ui/common/ag-grid'
import { BaseComponent } from 'epic-ui/utils'
import { EpicWpProject } from 'svt-ts-types'

import { EpicWpProjectsAdminGrid } from '../../models'

import CellEventEvent = EpicWpProjectsAdminGrid.CellEventEvent


@Component({
    selector: 'epic-wp-projects-list',
    templateUrl: 'epic-wp-projects-list.component.html',
    imports: [
        AgGridModule,
        AgIconActionsCellModule,
        AgGridCellEventDirective,
    ],
})
export class EpicWpProjectsListComponent extends BaseComponent {

    @Input({ required: true }) entitiesList!: EpicWpProject[]

    @Output() rowClicked$ = new EventEmitter<EpicWpProject>()
    @Output() clone$ = new EventEmitter<EpicWpProject>()
    @Output() details$ = new EventEmitter<EpicWpProject>()
    @Output() edit$ = new EventEmitter<EpicWpProject>()

    /** The user is an `Expert` or above: the page decides it with `epicHasRole`, the rows get the Edit action. */
    readonly canEdit = input(false)

    readonly colDefs = computed(() => EpicWpProjectsAdminGrid.getColDefs({ canEdit: this.canEdit() }))
    readonly gridOptions = EpicWpProjectsAdminGrid.getGridOptions()

    onRowClicked(event: RowClickedEvent<EpicWpProject>) {
        this.rowClicked$.emit(event.data)
    }

    onCellEvent(event: EpicAgGridCell.CellRendererEvent<EpicWpProjectsAdminGrid.CellEventEvent, any, EpicWpProject>): void {
        switch (event.eventName) {

            case CellEventEvent.Details:
                this.details$.emit(event.rowData)
                break

            case CellEventEvent.Clone:
                this.clone$.emit(event.rowData)
                break

            case CellEventEvent.Edit:
                this.edit$.emit(event.rowData)
                break

            default:
                // DO NOTHING
        }
    }

}
