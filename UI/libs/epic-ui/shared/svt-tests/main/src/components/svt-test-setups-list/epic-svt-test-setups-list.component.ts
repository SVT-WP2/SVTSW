import { Component, effect, EventEmitter, input, Output } from '@angular/core'
import { AgGridModule } from 'ag-grid-angular'
import { GridApi, GridReadyEvent } from 'ag-grid-community'
import { AgGridCellEventDirective, AgIconActionsCellModule, EpicAgGridCell } from 'epic-ui/common/ag-grid'
import { BaseComponent } from 'epic-ui/utils'
import { EpicSvtTestSetup } from 'svt-ts-types'

import { EpicSupervisorLive, EpicSvtTestSetupsGrid, EpicTestProcessingLive } from '../../models'

import CellEventEvent = EpicSvtTestSetupsGrid.CellEventEvent


@Component({
    selector: 'epic-svt-test-setups-list',
    templateUrl: 'epic-svt-test-setups-list.component.html',
    imports: [
        AgGridModule,
        AgIconActionsCellModule,
        AgGridCellEventDirective,
    ],
})
export class EpicSvtTestSetupsListComponent extends BaseComponent {

    @Output() details$ = new EventEmitter<EpicSvtTestSetup>()

    /** The setups of the DB: the rows of the grid, never rebuilt for a state of an agent. */
    readonly entitiesList = input.required<EpicSvtTestSetup[]>()
    /** The live states of the agents, from the facade of the page: the column "Agent" (#479). */
    readonly agentStates = input<EpicTestProcessingLive.States>(new Map())
    /** The page knows the states of the agents (`statesKnown` of the facade); before, a setup without a state is "…". */
    readonly agentsKnown = input(true)
    /** What the Supervisor does with each setup (`setupById` of `EpicSupervisorFacade`): the column "Queue" (#491). */
    readonly supervisorSetups = input<ReadonlyMap<number, EpicSupervisorLive.SetupView>>(new Map())
    /** The page knows the state of the Supervisor (`known` of the facade); before, the column "Queue" says "…". */
    readonly supervisorKnown = input(true)
    /** A Supervisor runs (`online` of the facade); else the column "Queue" says "no Supervisor". */
    readonly supervisorOnline = input(true)

    /** The view of the agents that the cells "Agent" read, in the context of the grid. */
    readonly agentsHolder: EpicSvtTestSetupsGrid.AgentsHolder = { current: EpicSvtTestSetupsGrid.EMPTY_AGENTS }
    /** The view of the queues that the cells "Queue" read, in the context of the grid. */
    readonly queuesHolder: EpicSvtTestSetupsGrid.QueuesHolder = { current: EpicSvtTestSetupsGrid.EMPTY_QUEUES }

    readonly colDefs = EpicSvtTestSetupsGrid.getColDefs()
    readonly gridOptions = EpicSvtTestSetupsGrid.getGridOptions(this.agentsHolder, this.queuesHolder)

    protected gridApi: GridApi<EpicSvtTestSetupsGrid.RowEntity> | undefined

    constructor() {
        super()
        effect(() => EpicSvtTestSetupsGrid.applyAgents(
            this.gridApi,
            this.agentsHolder,
            { states: this.agentStates(), known: this.agentsKnown() },
        ))
        effect(() => EpicSvtTestSetupsGrid.applyQueues(
            this.gridApi,
            this.queuesHolder,
            { setups: this.supervisorSetups(), known: this.supervisorKnown(), online: this.supervisorOnline() },
        ))
    }

    onGridReady(event: GridReadyEvent<EpicSvtTestSetupsGrid.RowEntity>): void {
        this.gridApi = event.api
        EpicSvtTestSetupsGrid.refreshLiveCells(event.api)
    }

    onCellEvent(event: EpicAgGridCell.CellRendererEvent<EpicSvtTestSetupsGrid.CellEventEvent, any, EpicSvtTestSetup>): void {
        switch (event.eventName) {

            case CellEventEvent.Details:
                this.details$.emit(event.rowData)
                break

            default:
                // DO NOTHING
        }
    }

}
