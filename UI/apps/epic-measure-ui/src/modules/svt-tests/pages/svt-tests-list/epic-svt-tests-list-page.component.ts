import { Component, computed, effect, inject, OnDestroy, OnInit, signal, Signal, viewChild } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { MatTooltip } from '@angular/material/tooltip'
import { IDatasource } from 'ag-grid-community'
import { EpicAuthHasRolePipe } from 'epic-ui/common/auth'
import {
    EpicButtonModule,
    EpicContentErrorMessagePipe,
    EpicContentErrorModule,
    EpicIconComponent,
} from 'epic-ui/common/components'
import { EpicLayoutLightModule } from 'epic-ui/common/layout'
import {
    EpicSvtTestAbortDialogService,
    EpicSvtTestCancelDialogService,
    EpicSvtTestCreateDialogService,
    EpicSvtTestsCancelSelectedDialogService,
    EpicSvtTestsGrid,
    EpicSvtTestsGridDataSource,
    EpicSvtTestsListComponent,
    EpicSvtTestsListFilterComponent,
    EpicSvtTestsListFilterData,
    EpicSvtTestsListFilterDataSource,
    EpicSvtTestsListFilterValue,
    EpicSvtTestsLive,
    EpicSvtTestsSelection,
    getDefaultEpicSvtTestsListFilterValue,
    toEpicSvtTestsListQueryFilter,
} from 'epic-ui/shared/svt-test/tests'
import {
    EpicSupervisorFacade,
    EpicSupervisorMarkComponent,
    EpicTestProcessingFacade,
    EpicTestProcessingStreamMarkComponent,
} from 'epic-ui/shared/svt-tests'
import { BaseComponent, ProcessingStore } from 'epic-ui/utils'
import { filter, merge, takeUntil } from 'rxjs'
import { EpicSvtTestTemplate } from 'svt-ts-types'


/**
 * `/svt-tests`: every test, block by block. With the live state of the agents of the test setups (#479, its own
 * `EpicTestProcessingFacade`) and of the Supervisor (#490, its own `EpicSupervisorFacade`, which opens no stream): Run
 * (into the queue of the setup) and Cancel through the Supervisor, Abort directly to the agent, the progress or the
 * place in the queue in the status cell, and the row of a test read again when the test changed (the list is not
 * reloaded: its place would be lost). Since #491 several tests at once: "Run selected" and "Cancel selected" of the picked
 * rows (only loaded rows can be picked), one call each, and the picks let go after an answered call.
 */
@Component({
    selector: 'epic-svt-tests-list-page',
    templateUrl: 'epic-svt-tests-list-page.component.html',
    providers: [
        EpicTestProcessingFacade,
        EpicSupervisorFacade,
    ],
    imports: [
        EpicAuthHasRolePipe,
        EpicTestProcessingStreamMarkComponent,
        EpicSupervisorMarkComponent,
        EpicLayoutLightModule,
        MatTooltip,
        EpicIconComponent,
        EpicButtonModule,
        EpicContentErrorModule,
        EpicContentErrorMessagePipe,
        EpicSvtTestsListComponent,
        EpicSvtTestsListFilterComponent,
    ],
})
export class EpicSvtTestsListPageComponent extends BaseComponent implements OnInit, OnDestroy {

    readonly headerFilterValue = signal<EpicSvtTestsListFilterValue>(getDefaultEpicSvtTestsListFilterValue())

    readonly datasource: Signal<IDatasource | undefined>
    readonly dataFetchingProcessing: Signal<ProcessingStore.EventProcessingState | undefined>
    readonly filterData: Signal<EpicSvtTestsListFilterData | null | undefined>

    readonly list = viewChild(EpicSvtTestsListComponent)

    /**
     * What the list shows of the agents and of the Supervisor: the tests they run, their last tests, the requests on their
     * way, the places in the queues and their holds.
     */
    readonly live = computed<EpicSvtTestsLive.View>(() => ({
        running: this.facade.runningByTestId(),
        last: this.facade.lastByTestId(),
        sending: new Set([...this.facade.sending(), ...this.supervisor.sending()]),
        places: this.supervisor.placeByTestId(),
        setups: this.supervisor.setupById(),
    }))
    /** The stream of the agents is down: the mark "No live updates". */
    readonly streamDown = computed(() => this.facade.streamDown())
    /** The page knows that no Supervisor runs: the mark "The Supervisor does not run". */
    readonly supervisorDown = computed(() => this.supervisor.down())
    /** "Run selected" and "Cancel selected" are off while a call runs and while no Supervisor runs (#491). */
    readonly selectionContext = computed<EpicSvtTestsSelection.Context>(() => ({
        calling: this.supervisor.calling(),
        supervisor: EpicSvtTestsSelection.supervisorStatusOf(this.supervisor.known(), this.supervisor.online()),
    }))

    // DI
    protected readonly dataSource = inject(EpicSvtTestsGridDataSource)
    protected readonly filterDataSource = inject(EpicSvtTestsListFilterDataSource)
    protected readonly epicSvtTestCreateDialogService = inject(EpicSvtTestCreateDialogService)
    protected readonly facade = inject(EpicTestProcessingFacade)
    protected readonly supervisor = inject(EpicSupervisorFacade)
    protected readonly abortDialog = inject(EpicSvtTestAbortDialogService)
    protected readonly cancelDialog = inject(EpicSvtTestCancelDialogService)
    protected readonly cancelSelectedDialog = inject(EpicSvtTestsCancelSelectedDialogService)

    constructor() {
        super()
        this.datasource = this.dataSource.datasource
        this.dataFetchingProcessing = this.dataSource.fetchDataProcessing
        this.filterData = toSignal(this.filterDataSource.data$)

        // every filter change hands the grid a new data source, which drops its blocks and starts from the top
        effect(() => {
            this.dataSource.actionSetFilter(
                toEpicSvtTestsListQueryFilter(this.headerFilterValue(), this.filterData()),
            )
        })
    }

    /**
     * No explicit initial load here — the grid asks the data source for the first block as soon as it is
     * rendered, which is also why the grid must never be hidden behind a loader.
     */
    ngOnInit(): void {
        this.dataSource.connect()
        this.filterDataSource.connect()
        this.filterDataSource.load()
        this.facade.connect()

        EpicSvtTestsLive.rowReads(
            merge(this.facade.testChanged$, this.supervisor.testChanged$),
            (testId) => !!this.list()?.hasRow(testId),
            (testId) => this.dataSource.fetchRow(testId),
        )
            .pipe(takeUntil(this.destroyed$))
            .subscribe((row) => {
                this.list()?.updateRow(row)
                // the row shows the new status now: Run and Cancel of the test may turn on again
                this.supervisor.rowRead(row.id)
            })
    }

    override ngOnDestroy(): void {
        super.ngOnDestroy()
        this.dataSource.disconnect()
        this.dataSource.resetState()
        this.filterDataSource.disconnect()
    }

    onReload(): void {
        this.filterDataSource.load(true)
        this.dataSource.actionReload()
    }

    onCreate(): void {
        this.epicSvtTestCreateDialogService.openDialog({
            onSuccess: () => this.onReload(),
        })
    }

    /** Run: into the queue of its setup, no question (the Supervisor starts it). */
    onRun(row: EpicSvtTestsGrid.RowEntity): void {
        void this.supervisor.run([row.id])
    }

    /** Cancel of a waiting test: the question, then `CancelTests` of the Supervisor. */
    onCancel(row: EpicSvtTestsGrid.RowEntity): void {
        this.cancelDialog.ask(row.id)
            .pipe(
                filter(Boolean),
                takeUntil(this.destroyed$),
            )
            .subscribe(() => void this.supervisor.cancel([row.id]))
    }

    /** Abort of a running test: the question, then `AbortTest` directly to the agent (also when the Supervisor does not run). */
    onAbort(row: EpicSvtTestsGrid.RowEntity): void {
        this.abortDialog.ask(row.id)
            .pipe(
                filter(Boolean),
                takeUntil(this.destroyed$),
            )
            .subscribe(() => void this.facade.abort(row.id))
    }

    /** "Run selected": the picked Pending tests with one `run`, no question; the picks of the click are let go after its answer. */
    onRunSelected(click: EpicSvtTestsSelection.Click): void {
        void this.runSelected(click)
    }

    /** "Cancel selected": the question with the two counts, then one `cancel`; the picks of the click are let go after its answer. */
    onCancelSelected(click: EpicSvtTestsSelection.Click<EpicSvtTestsSelection.CancelButton>): void {
        this.cancelSelectedDialog.ask(click.button.waitingIds.length, click.button.runningIds.length)
            .pipe(
                filter(Boolean),
                takeUntil(this.destroyed$),
            )
            .subscribe(() => void this.cancelSelected(click))
    }

    onEdit(entity: EpicSvtTestTemplate): void {
        console.log('NOT IMPLEMENTED')
    }

    onRowClicked(entity: EpicSvtTestTemplate): void {
        console.log('NOT IMPLEMENTED')
    }

    /** A row that the person picked while the call ran stays picked. */
    protected async runSelected(click: EpicSvtTestsSelection.Click): Promise<void> {
        const result = await this.supervisor.run(click.button.testIds)
        if (result.ok) {
            this.list()?.clearSelection(click.pickedIds)
        }
    }

    protected async cancelSelected(click: EpicSvtTestsSelection.Click<EpicSvtTestsSelection.CancelButton>): Promise<void> {
        const result = await this.supervisor.cancel(click.button.testIds)
        if (result.ok) {
            this.list()?.clearSelection(click.pickedIds)
        }
    }

}
