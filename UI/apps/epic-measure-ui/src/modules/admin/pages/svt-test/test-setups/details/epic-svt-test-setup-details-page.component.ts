import { Component, computed, effect, inject, input, OnInit, Signal, untracked } from '@angular/core'
import { toObservable, toSignal } from '@angular/core/rxjs-interop'
import { MatDivider } from '@angular/material/list'
import { MatTooltip } from '@angular/material/tooltip'
import { RouterLink, RouterOutlet } from '@angular/router'
import { Store } from '@ngrx/store'
import { TranslatePipe } from '@ngx-translate/core'
import { toEpicApiErrorMessage } from 'epic-ui/api'
import { EpicAuthHasRolePipe } from 'epic-ui/common/auth'
import {
    EpicButtonModule,
    EpicIconComponent,
    EpicIconMatOutlinedPipe,
    EpicLoaderComponent,
    EpicNoResultModule, EpicBreadcrumbs, EpicBreadcrumbsModule,
    EpicContentErrorMessagePipe,
    EpicContentErrorModule,
    EpicLabelModule,
    EpicNavTabs,
    EpicSearchBoxComponent,
    EpicTabsModule,
} from 'epic-ui/common/components'
import { EpicLayoutLightModule } from 'epic-ui/common/layout'
import { EpicSvtTestCancelDialogService } from 'epic-ui/shared/svt-test/tests'
import {
    EpicSupervisorFacade,
    EpicSupervisorMarkComponent,
    EpicSvtTestSetupAgentPanelComponent,
    EpicSvtTestSetupConfigCreateDialogService,
    EpicSvtTestSetupQueue,
    EpicSvtTestSetupQueueComponent,
    EpicSvtTestSetupQueueDataSource,
    EpicSvtTestSetupsActions,
    EpicSvtTestSetupsSelectors,
    EpicTestProcessingFacade,
    EpicTestProcessingStreamMarkComponent,
} from 'epic-ui/shared/svt-tests'
import { BaseComponent, EpicSearchPipe, ProcessingStore, SearchQuery } from 'epic-ui/utils'
import { filter, takeUntil } from 'rxjs'
import { EpicSvtTestQueuePage, EpicSvtTestSetup, EpicSvtTestSetupConfig, EpicTestProcessingSetupState } from 'svt-ts-types'

import StoreSelectors = EpicSvtTestSetupsSelectors
import StoreActions = EpicSvtTestSetupsActions
import Queue = EpicSvtTestSetupQueue


/**
 * A test setup with its configurations, the panel of its agent (#479: its own `EpicTestProcessingFacade`), and the card of
 * its queue (#489: its own `EpicSvtTestSetupQueueDataSource`, read when the page opens and on Refresh). Since #491 the card
 * follows the Supervisor (its own `EpicSupervisorFacade`, which opens no stream): the line of what the Supervisor does
 * with the setup, a read of the queue by itself when `waiting` or `next` of the setup change (at most one a second), and
 * a Cancel per row (the question and the call of the lists of tests).
 */
@Component({
    selector: 'epic-svt-test-setup-details-page',
    templateUrl: 'epic-svt-test-setup-details-page.component.html',
    providers: [
        EpicTestProcessingFacade,
        EpicSupervisorFacade,
        EpicSvtTestSetupQueueDataSource,
    ],
    imports: [
        EpicAuthHasRolePipe,
        EpicSvtTestSetupAgentPanelComponent,
        EpicSvtTestSetupQueueComponent,
        EpicSupervisorMarkComponent,
        EpicTestProcessingStreamMarkComponent,
        EpicLayoutLightModule,
        EpicButtonModule,
        EpicContentErrorModule,
        EpicIconComponent,
        MatDivider,
        RouterLink,
        MatTooltip,
        TranslatePipe,
        EpicLabelModule,
        EpicIconMatOutlinedPipe,
        EpicTabsModule,
        RouterOutlet,
        EpicSearchBoxComponent,
        EpicSearchPipe,
        EpicNoResultModule,
        EpicLoaderComponent,
        EpicContentErrorMessagePipe,
        EpicBreadcrumbsModule,
    ],
})
export class EpicSvtTestSetupDetailsPageComponent extends BaseComponent implements OnInit {

    readonly testSetupId = input<string>()

    readonly testSetup: Signal<EpicSvtTestSetup>
    readonly testSetupConfigs: Signal<EpicSvtTestSetupConfig[]>
    readonly dataFetchingProcessing: Signal<ProcessingStore.EventProcessingState>

    readonly navTabs = computed<EpicNavTabs.NavTabInfo[]>(() =>
        this.testSetupConfigs()
            .map((item) => ({
                routerLink: `./config/${item.id}`,
                label: item.name,
                routerLinkActiveOptions: { exact: false },
                additionalData: {
                    isDefault: item.id === this.testSetup()?.defaultConfigId,
                },
            })),
    )

    readonly breadcrumbs = computed<EpicBreadcrumbs.Breadcrumb[]>(() => [
        {
            id: 'list',
            label: 'Test Setups',
            routerLink: '../../list',
        },
        {
            id: 'details',
            label: this.testSetup()?.name ?? 'Details',
            active: true,
            disabled: true,
        },
    ])

    /** The state of the agent of this setup; `null` while the page knows none. */
    readonly agentState = computed<EpicTestProcessingSetupState | null>(() => this.facade.states().get(+this.testSetupId()) ?? null)

    /** The last page of the queue of this setup that was read, and the state of the read. */
    readonly queueState: Signal<SearchQuery.DataState<EpicSvtTestQueuePage>>
    /** The text of the last read of the queue that failed; `null` when it worked. */
    readonly queueError = computed(() => {
        const error = this.queueState().loadingProcessing.processingError
        return error ? toEpicApiErrorMessage(error) : null
    })
    /** What the Supervisor does with this setup; `null` while its state does not name the setup. */
    readonly supervisorSetup = computed(() => this.supervisor.setupById().get(+this.testSetupId()) ?? null)
    /** The line of the Supervisor above the queue: `Runs test <n>`, `Waits since <time>: <reason>`, ... */
    readonly supervisorLine = computed(() => Queue.supervisorLineOf(this.supervisorSetup(), this.supervisor.online()))
    /** The rows whose Cancel is off: a request on its way, and the test that the Supervisor starts or runs. */
    readonly cancelOffIds = computed(() => Queue.cancelOffIds(this.supervisor.sending(), this.supervisorSetup()))

    searchTerm: string

    // DI
    protected readonly facade = inject(EpicTestProcessingFacade)
    protected readonly queueDataSource = inject(EpicSvtTestSetupQueueDataSource)
    protected readonly supervisor = inject(EpicSupervisorFacade)
    protected readonly cancelDialog = inject(EpicSvtTestCancelDialogService)
    protected readonly store = inject(Store)
    protected readonly epicSvtTestSetupConfigCreateDialogService = inject(EpicSvtTestSetupConfigCreateDialogService)

    constructor() {
        super()

        this.dataFetchingProcessing = this.store.selectSignal(StoreSelectors.selectFetchAllProcessing)
        const allTestSetups = this.store.selectSignal(StoreSelectors.selectAllTestSetups)
        const allTestSetupConfigs = this.store.selectSignal(StoreSelectors.selectAllTestSetupConfigs)
        const isAllDataFetched = this.store.selectSignal(StoreSelectors.selectIsAllDataFetched)

        this.testSetupConfigs = computed<EpicSvtTestSetupConfig[]>(() => {
            return allTestSetupConfigs().filter(item => item.setupId === +this.testSetupId())
        })

        this.testSetup = computed<EpicSvtTestSetup>(() => {
            return allTestSetups().find(item => item.id === +this.testSetupId())
        })

        if (!isAllDataFetched()) {
            this.store.dispatch(
                StoreActions.fetchAllRequestAction({}),
            )
        }

        this.queueState = toSignal(this.queueDataSource.dataState$, { requireSync: true })
        // the queue of the setup that the page shows: read when the page opens, and again for another setup
        effect(() => {
            const testSetupId = +this.testSetupId()
            if (testSetupId) {
                untracked(() => this.queueDataSource.show(testSetupId))
            }
        })

        // the queue follows the Supervisor: read again when `waiting` or `next` of this setup change, at most once a second
        Queue.reloads(toObservable(computed(() => Queue.queueKeyOf(this.supervisorSetup(), this.supervisor.known()))))
            .pipe(takeUntil(this.destroyed$))
            .subscribe(() => this.queueDataSource.refresh())

        // a test that a read no longer lists shows its new state: its Cancel may turn on again (`rowRead` of #490)
        this.queueDataSource.data$
            .pipe(takeUntil(this.destroyed$))
            .subscribe((queue) => {
                Queue.readTestIds(this.supervisor.sending(), queue).forEach((testId) => this.supervisor.rowRead(testId))
            })

    }

    ngOnInit(): void {
        this.facade.connect()
    }

    onRefreshQueue(): void {
        this.queueDataSource.refresh()
    }

    /** Cancel of a waiting test of the card: the question, then `CancelTests` of the Supervisor (as in the lists of tests). */
    onCancelQueued(testId: number): void {
        this.cancelDialog.ask(testId)
            .pipe(
                filter(Boolean),
                takeUntil(this.destroyed$),
            )
            .subscribe(() => void this.supervisor.cancel([testId]))
    }

    onCreateConfig(): void {
        this.epicSvtTestSetupConfigCreateDialogService.openDialog({ testSetupId: this.testSetup().id })
    }

}
