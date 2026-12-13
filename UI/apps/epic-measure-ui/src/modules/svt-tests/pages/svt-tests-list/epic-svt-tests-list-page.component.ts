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
    EpicSvtTestCreateDialogService,
    EpicSvtTestsGrid,
    EpicSvtTestsGridDataSource,
    EpicSvtTestsListComponent,
    EpicSvtTestsListFilterComponent,
    EpicSvtTestsListFilterData,
    EpicSvtTestsListFilterDataSource,
    EpicSvtTestsListFilterValue,
    EpicSvtTestsLive,
    getDefaultEpicSvtTestsListFilterValue,
    toEpicSvtTestsListQueryFilter,
} from 'epic-ui/shared/svt-test/tests'
import { EpicTestProcessingFacade, EpicTestProcessingStreamMarkComponent } from 'epic-ui/shared/svt-tests'
import { BaseComponent, ProcessingStore } from 'epic-ui/utils'
import { filter, takeUntil } from 'rxjs'
import { EpicSvtTestTemplate } from 'svt-ts-types'


/**
 * `/svt-tests`: every test, block by block. With the live state of the agents of the test setups (#479, its own
 * `EpicTestProcessingFacade`): Run and Abort, the progress in the status cell, and the row of a test read again when the
 * test changed (the list is not reloaded: its place would be lost).
 */
@Component({
    selector: 'epic-svt-tests-list-page',
    templateUrl: 'epic-svt-tests-list-page.component.html',
    providers: [
        EpicTestProcessingFacade,
    ],
    imports: [
        EpicAuthHasRolePipe,
        EpicTestProcessingStreamMarkComponent,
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

    /** What the list shows of the agents: the tests they run, their last tests, the requests on their way. */
    readonly live = computed<EpicSvtTestsLive.View>(() => ({
        running: this.facade.runningByTestId(),
        last: this.facade.lastByTestId(),
        sending: this.facade.sending(),
    }))
    /** The stream of the agents is down: the mark "No live updates". */
    readonly streamDown = computed(() => this.facade.streamDown())

    // DI
    protected readonly dataSource = inject(EpicSvtTestsGridDataSource)
    protected readonly filterDataSource = inject(EpicSvtTestsListFilterDataSource)
    protected readonly epicSvtTestCreateDialogService = inject(EpicSvtTestCreateDialogService)
    protected readonly facade = inject(EpicTestProcessingFacade)
    protected readonly abortDialog = inject(EpicSvtTestAbortDialogService)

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
            this.facade.testChanged$,
            (testId) => !!this.list()?.hasRow(testId),
            (testId) => this.dataSource.fetchRow(testId),
        )
            .pipe(takeUntil(this.destroyed$))
            .subscribe((row) => this.list()?.updateRow(row))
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

    onEdit(entity: EpicSvtTestTemplate): void {
        console.log('NOT IMPLEMENTED')
    }

    onRowClicked(entity: EpicSvtTestTemplate): void {
        console.log('NOT IMPLEMENTED')
    }

}
