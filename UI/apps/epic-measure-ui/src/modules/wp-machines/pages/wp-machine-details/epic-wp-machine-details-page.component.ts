import { Component, computed, DestroyRef, inject } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { ActivatedRoute } from '@angular/router'
import {
    EpicBreadcrumbs,
    EpicBreadcrumbsModule,
    EpicContentErrorMessagePipe,
    EpicContentErrorModule,
    EpicLoaderComponent,
} from 'epic-ui/common/components'
import { EpicLayoutLightModule } from 'epic-ui/common/layout'
import {
    EpicWpMachineAgentFacade,
    EpicWpMachineAgentHeaderComponent,
    EpicWpMachineAgentSessionComponent,
    EpicWpMachineAgentStateComponent,
    EpicWpMachineTakeOverDialogService,
    EpicWpMachineAgent,
} from 'epic-ui/shared/wp'
import { filter } from 'rxjs'


/**
 * The page of one WP machine (`/wp-machines/details/:wpMachineId`, #436): the live state of the machine as its agent
 * (WPAgentNext) sees it, and its session. Thin: the facade (`EpicWpMachineAgentFacade`, one per page) owns the data;
 * the components of `epic-ui/shared/wp` show it. #437 adds the commands and the setup.
 */
@Component({
    selector: 'epic-wp-machine-details-page',
    templateUrl: 'epic-wp-machine-details-page.component.html',
    providers: [EpicWpMachineAgentFacade],
    imports: [
        EpicLayoutLightModule,
        EpicBreadcrumbsModule,
        EpicLoaderComponent,
        EpicContentErrorModule,
        EpicContentErrorMessagePipe,
        EpicWpMachineAgentHeaderComponent,
        EpicWpMachineAgentSessionComponent,
        EpicWpMachineAgentStateComponent,
    ],
})
export class EpicWpMachineDetailsPageComponent {

    readonly breadcrumbs = computed<EpicBreadcrumbs.Breadcrumb[]>(() => [
        {
            id: 'list',
            label: 'Wafer Probe Machines',
            routerLink: '../../list',
        },
        {
            id: 'details',
            label: this.facade.machine()?.name ?? 'Details',
            active: true,
            disabled: true,
        },
    ])

    /** **Read now** sends `ShowStatus`: disabled by the same rule as a command. */
    readonly readNowDisabledReason = computed(() => this.facade.whyCannotRun('ShowStatus'))

    // DI
    protected readonly facade = inject(EpicWpMachineAgentFacade)
    protected readonly takeOverDialogService = inject(EpicWpMachineTakeOverDialogService)
    protected readonly activatedRoute = inject(ActivatedRoute)
    protected readonly destroyRef = inject(DestroyRef)

    constructor() {
        this.facade.start(this.wpMachineId)
    }

    get wpMachineId(): number {
        return +this.activatedRoute.snapshot.params['wpMachineId']
    }

    onConnect(): void {
        void this.facade.execute('Initialize')
    }

    onReconnect(): void {
        void this.facade.execute('Initialize', { force: true })
    }

    onDisconnect(): void {
        void this.facade.execute('Disconnect')
    }

    onReadNow(): void {
        void this.facade.execute('ShowStatus')
    }

    onTakeControl(): void {
        void this.facade.takeControl()
    }

    onRelease(): void {
        void this.facade.release()
    }

    /** Asks first, naming the user who holds the machine. */
    onTakeOver(): void {
        const session = this.facade.session()
        const machine = this.facade.machine()
        if (!session || !machine) {
            return
        }
        this.takeOverDialogService.openDialog({
            machineName: machine.name,
            holderName: EpicWpMachineAgent.holderName(session),
            process: session.process,
        })
            .pipe(
                filter((confirmed) => confirmed),
                takeUntilDestroyed(this.destroyRef),
            )
            .subscribe(() => void this.facade.takeOver())
    }

    onDismissNotice(): void {
        this.facade.dismissSessionNotice()
    }

}
