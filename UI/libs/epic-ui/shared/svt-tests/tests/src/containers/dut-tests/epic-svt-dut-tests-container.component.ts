import { Component, computed, effect, inject, input, OnDestroy, OnInit, signal, Signal, viewChild } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { EpicAuthHasRolePipe } from 'epic-ui/common/auth'
import { EpicButtonModule, EpicContentErrorMessagePipe, EpicContentErrorModule, EpicLoaderComponent } from 'epic-ui/common/components'
import {
    EpicSupervisorFacade,
    EpicSupervisorMarkComponent,
    EpicTestProcessingFacade,
    EpicTestProcessingStreamMarkComponent,
} from 'epic-ui/shared/svt-tests'
import { BaseComponent, ProcessingStore } from 'epic-ui/utils'
import { filter, merge, takeUntil } from 'rxjs'
import { EpicSvtDutEntityName } from 'svt-ts-types'

import { EpicSvtDutTestsListComponent, EpicSvtDutTestsStatsComponent, EpicSvtTestsListFilterComponent } from '../../components'
import {
    EpicSvtDutTestsStats,
    EpicSvtTestsGrid,
    EpicSvtTestsListFilterData,
    EpicSvtTestsLive,
    EpicSvtTestsListFilterValue,
    EpicSvtTestsSelection,
    getDefaultEpicSvtTestsListFilterValue,
    getEpicSvtDutTestsStats,
    isEpicSvtTestsListFilterValueEmpty,
    matchesEpicSvtTestsListQueryFilter,
    toEpicSvtTestsListQueryFilter,
} from '../../models'
import {
    EpicSvtDutTestsDataSource,
    EpicSvtTestAbortDialogService,
    EpicSvtTestCancelDialogService,
    EpicSvtTestsCancelSelectedDialogService,
    EpicSvtTestsListFilterDataSource,
} from '../../services'


/**
 * The tests of one single DUT, together with the statistics they add up to. Unlike the global list this one
 * holds every row of its DUT at once, so both the filter bar and the statistics are answered locally.
 *
 * Both data sources are provided here rather than in the root injector: they belong to the DUT this component
 * was handed, and they are disconnected together with it. So is the live state of the agents of the test setups
 * (`EpicTestProcessingFacade`, #479) and of the Supervisor (`EpicSupervisorFacade`, #490): Run (into the queue of the
 * setup) and Cancel through the Supervisor, Abort directly to the agent, the progress or the place in the queue in the
 * status cell, and a row read again when its test changed (the list holds every row of the DUT, so the row is replaced
 * in place: no reload, no loader). Since #491 several tests at once: "Run selected" and "Cancel selected" of the picked
 * rows, one call each, and the picks let go after an answered call.
 */
@Component({
    selector: 'epic-svt-dut-tests-container',
    templateUrl: 'epic-svt-dut-tests-container.component.html',
    providers: [
        EpicSvtDutTestsDataSource,
        EpicSvtTestsListFilterDataSource,
        EpicTestProcessingFacade,
        EpicSupervisorFacade,
    ],
    imports: [
        EpicAuthHasRolePipe,
        EpicTestProcessingStreamMarkComponent,
        EpicSupervisorMarkComponent,
        EpicButtonModule,
        EpicContentErrorMessagePipe,
        EpicContentErrorModule,
        EpicLoaderComponent,
        EpicSvtDutTestsListComponent,
        EpicSvtDutTestsStatsComponent,
        EpicSvtTestsListFilterComponent,
    ],
})
export class EpicSvtDutTestsContainerComponent extends BaseComponent implements OnInit, OnDestroy {

    readonly dutEntityName = input.required<EpicSvtDutEntityName>()
    readonly dutId = input.required<number>()

    readonly headerFilterValue = signal<EpicSvtTestsListFilterValue>(getDefaultEpicSvtTestsListFilterValue())

    readonly entitiesList: Signal<EpicSvtTestsGrid.RowEntity[] | null | undefined>
    readonly dataFetchingProcessing: Signal<ProcessingStore.EventProcessingState | undefined>
    readonly filterData: Signal<EpicSvtTestsListFilterData | null | undefined>

    /** The filter bar is answered here — every row of the DUT is already in, nothing is fetched again. */
    readonly filteredEntitiesList = computed<EpicSvtTestsGrid.RowEntity[]>(() => {
        const queryFilter = toEpicSvtTestsListQueryFilter(this.headerFilterValue(), this.filterData())

        return (this.entitiesList() || [])
            .filter(item => matchesEpicSvtTestsListQueryFilter(item, queryFilter))
    })

    /** The statistics follow the filter bar, so with nothing filtered they cover the whole history of the DUT. */
    readonly stats = computed<EpicSvtDutTestsStats>(() => getEpicSvtDutTestsStats(this.filteredEntitiesList()))

    /**
     * The same over the whole history, so a filtered count can be read against the one it was taken out of.
     * Only while something is actually filtered out — with an empty filter bar both would say the same thing.
     */
    readonly totalStats = computed<EpicSvtDutTestsStats | null>(() => (
        isEpicSvtTestsListFilterValueEmpty(this.headerFilterValue())
            ? null
            : getEpicSvtDutTestsStats(this.entitiesList() || [])
    ))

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

    readonly list = viewChild(EpicSvtDutTestsListComponent)

    // DI
    protected readonly dataSource = inject(EpicSvtDutTestsDataSource)
    protected readonly filterDataSource = inject(EpicSvtTestsListFilterDataSource)
    protected readonly facade = inject(EpicTestProcessingFacade)
    protected readonly supervisor = inject(EpicSupervisorFacade)
    protected readonly abortDialog = inject(EpicSvtTestAbortDialogService)
    protected readonly cancelDialog = inject(EpicSvtTestCancelDialogService)
    protected readonly cancelSelectedDialog = inject(EpicSvtTestsCancelSelectedDialogService)

    constructor() {
        super()

        this.entitiesList = toSignal(this.dataSource.data$)
        this.dataFetchingProcessing = toSignal(this.dataSource.loadingProcessing$)
        this.filterData = toSignal(this.filterDataSource.data$)

        // a different DUT is a different list — setting the filter is what triggers the initial load as well
        effect(() => {
            this.dataSource.setFilter({
                dutEntityName: this.dutEntityName(),
                dutId: this.dutId(),
            })
        })
    }

    ngOnInit(): void {
        this.filterDataSource.load()
        this.facade.connect()

        EpicSvtTestsLive.rowReads(
            merge(this.facade.testChanged$, this.supervisor.testChanged$),
            (testId) => this.dataSource.hasRow(testId),
            (testId) => this.dataSource.fetchRow(testId),
        )
            .pipe(takeUntil(this.destroyed$))
            .subscribe((row) => {
                this.dataSource.replaceRow(row)
                // the row shows the new status now: Run and Cancel of the test may turn on again
                this.supervisor.rowRead(row.id)
            })
    }

    override ngOnDestroy(): void {
        super.ngOnDestroy()
        this.dataSource.disconnect()
        this.filterDataSource.disconnect()
    }

    reload(): void {
        this.filterDataSource.load(true)
        this.dataSource.load(true)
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
