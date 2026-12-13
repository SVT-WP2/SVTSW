import { Component, computed, effect, inject, input, OnDestroy, OnInit, signal, Signal } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { EpicAuthHasRolePipe } from 'epic-ui/common/auth'
import { EpicButtonModule, EpicContentErrorMessagePipe, EpicContentErrorModule, EpicLoaderComponent } from 'epic-ui/common/components'
import { EpicTestProcessingFacade, EpicTestProcessingStreamMarkComponent } from 'epic-ui/shared/svt-tests'
import { BaseComponent, ProcessingStore } from 'epic-ui/utils'
import { filter, takeUntil } from 'rxjs'
import { EpicSvtDutEntityName } from 'svt-ts-types'

import { EpicSvtDutTestsListComponent, EpicSvtDutTestsStatsComponent, EpicSvtTestsListFilterComponent } from '../../components'
import {
    EpicSvtDutTestsStats,
    EpicSvtTestsGrid,
    EpicSvtTestsListFilterData,
    EpicSvtTestsLive,
    EpicSvtTestsListFilterValue,
    getDefaultEpicSvtTestsListFilterValue,
    getEpicSvtDutTestsStats,
    isEpicSvtTestsListFilterValueEmpty,
    matchesEpicSvtTestsListQueryFilter,
    toEpicSvtTestsListQueryFilter,
} from '../../models'
import { EpicSvtDutTestsDataSource, EpicSvtTestAbortDialogService, EpicSvtTestsListFilterDataSource } from '../../services'


/**
 * The tests of one single DUT, together with the statistics they add up to. Unlike the global list this one
 * holds every row of its DUT at once, so both the filter bar and the statistics are answered locally.
 *
 * Both data sources are provided here rather than in the root injector: they belong to the DUT this component
 * was handed, and they are disconnected together with it. So is the live state of the agents of the test setups
 * (`EpicTestProcessingFacade`, #479): Run and Abort, the progress in the status cell, and a row read again when its
 * test changed (the list holds every row of the DUT, so the row is replaced in place: no reload, no loader).
 */
@Component({
    selector: 'epic-svt-dut-tests-container',
    templateUrl: 'epic-svt-dut-tests-container.component.html',
    providers: [
        EpicSvtDutTestsDataSource,
        EpicSvtTestsListFilterDataSource,
        EpicTestProcessingFacade,
    ],
    imports: [
        EpicAuthHasRolePipe,
        EpicTestProcessingStreamMarkComponent,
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

    /** What the list shows of the agents: the tests they run, their last tests, the requests on their way. */
    readonly live = computed<EpicSvtTestsLive.View>(() => ({
        running: this.facade.runningByTestId(),
        last: this.facade.lastByTestId(),
        sending: this.facade.sending(),
    }))
    /** The stream of the agents is down: the mark "No live updates". */
    readonly streamDown = computed(() => this.facade.streamDown())

    // DI
    protected readonly dataSource = inject(EpicSvtDutTestsDataSource)
    protected readonly filterDataSource = inject(EpicSvtTestsListFilterDataSource)
    protected readonly facade = inject(EpicTestProcessingFacade)
    protected readonly abortDialog = inject(EpicSvtTestAbortDialogService)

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
            this.facade.testChanged$,
            (testId) => this.dataSource.hasRow(testId),
            (testId) => this.dataSource.fetchRow(testId),
        )
            .pipe(takeUntil(this.destroyed$))
            .subscribe((row) => this.dataSource.replaceRow(row))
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

    onRun(row: EpicSvtTestsGrid.RowEntity): void {
        void this.facade.start(row.id)
    }

    onAbort(row: EpicSvtTestsGrid.RowEntity): void {
        this.abortDialog.ask(row.id)
            .pipe(
                filter(Boolean),
                takeUntil(this.destroyed$),
            )
            .subscribe(() => void this.facade.abort(row.id))
    }

}
