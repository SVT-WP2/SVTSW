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
    EpicWpMachineAgent,
    EpicWpMachineAgentActivityComponent,
    EpicWpMachineAgentCommandRun,
    EpicWpMachineAgentCommandsComponent,
    EpicWpMachineAgentFacade,
    EpicWpMachineAgentHeaderComponent,
    EpicWpMachineAgentSessionComponent,
    EpicWpMachineAgentStateComponent,
    EpicWpMachineCommandConfirmDialogService,
    EpicWpMachineCommands,
    EpicWpMachineSetupDialogService,
    EpicWpMachineTakeOverDialogService,
} from 'epic-ui/shared/wp'
import { filter } from 'rxjs'


/**
 * The page of one WP machine (`/wp-machines/details/:wpMachineId`, #436, #437): the live state of the machine as its
 * agent (WPAgentNext) sees it, its session, every command of the agent's list with its form, the activity of this visit,
 * and the recording of the loaded wafer and the installed probe card. Thin: the facade (`EpicWpMachineAgentFacade`, one
 * per page) owns the data; the components of `epic-ui/shared/wp` show it.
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
        EpicWpMachineAgentCommandsComponent,
        EpicWpMachineAgentActivityComponent,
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
    readonly waferChangeDisabledReason = computed(() => this.facade.whySetupCannotRun('wafer'))
    readonly probeCardChangeDisabledReason = computed(() => this.facade.whySetupCannotRun('probeCard'))

    // DI
    protected readonly facade = inject(EpicWpMachineAgentFacade)
    protected readonly takeOverDialogService = inject(EpicWpMachineTakeOverDialogService)
    protected readonly confirmDialogService = inject(EpicWpMachineCommandConfirmDialogService)
    protected readonly setupDialogService = inject(EpicWpMachineSetupDialogService)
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

    /**
     * A command of the panel: sent at once, or after the confirm dialog for a `Developer` command that moves the chuck or
     * changes the machine, and for `RestartTool`.
     */
    onRun({ command, params }: EpicWpMachineAgentCommandRun): void {
        if (!EpicWpMachineCommands.needsConfirmation(command)) {
            void this.facade.execute(command.name, params)
            return
        }
        this.confirmDialogService.openDialog({
            machineName: this.facade.machine()?.name ?? '',
            command: command.name,
            summary: command.summary,
            reasons: EpicWpMachineCommands.confirmReasonsOf(command),
        })
            .pipe(
                filter((confirmed) => confirmed),
                takeUntilDestroyed(this.destroyRef),
            )
            .subscribe(() => void this.facade.execute(command.name, params))
    }

    onChangeSetup(kind: EpicWpMachineAgent.SetupKind): void {
        const setup = this.facade.state()?.setup ?? null
        const current = kind === 'wafer' ? setup?.wafer : setup?.probeCard
        this.setupDialogService.openDialog({
            kind,
            machineName: this.facade.machine()?.name ?? '',
            current: current ? { id: current.id, orientation: current.orientation } : null,
            disabledReason: kind === 'wafer' ? this.waferChangeDisabledReason : this.probeCardChangeDisabledReason,
            record: (request) => this.facade.recordSetup(kind, request),
        })
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe()
    }

    onTakeControl(): void {
        void this.facade.takeControl()
    }

    onRelease(): void {
        void this.facade.release()
    }

    /** Asks first, naming the user who holds the machine, or the process of my own user that holds it (#459). */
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
            myProcess: EpicWpMachineAgent.isMyOtherProcess(session, this.facade.me()),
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
