import { Component, computed, DestroyRef, inject } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { ActivatedRoute } from '@angular/router'
import { EpicAuthHasRolePipe } from 'epic-ui/common/auth'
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
    EpicWpMachineAgentFunctionRun,
    EpicWpMachineAgentFunctionsComponent,
    EpicWpMachineAgentHeaderComponent,
    EpicWpMachineAgentSessionComponent,
    EpicWpMachineAgentStateComponent,
    EpicWpMachineAlignDialogService,
    EpicWpMachineCommandConfirmDialogService,
    EpicWpMachineCommands,
    EpicWpMachineFunctions,
    EpicWpMachineSetupDialogService,
    EpicWpMachineTakeOverDialogService,
} from 'epic-ui/shared/wp'
import { filter } from 'rxjs'
import { EpicWpAgentFunction, epicWpAgentFunctionRule } from 'svt-ts-types'


/**
 * The page of one WP machine (`/wp-machines/details/:wpMachineId`, #436, #437, #463): the live state of the machine as
 * its agent (WPAgentNext) sees it, its session, the functions of the agent (connect and disconnect in the header, the
 * others in their panel, the alignment through its dialog), every command of the agent's list with its form (for
 * `Expert` and higher: a raw command needs at least `Expert`, #464), the activity of this visit, and the recording of
 * the loaded wafer and the installed probe card. Thin: the facade (`EpicWpMachineAgentFacade`, one per page) owns the
 * data; the components of `epic-ui/shared/wp` show it.
 */
@Component({
    selector: 'epic-wp-machine-details-page',
    templateUrl: 'epic-wp-machine-details-page.component.html',
    providers: [EpicWpMachineAgentFacade],
    imports: [
        EpicAuthHasRolePipe,
        EpicLayoutLightModule,
        EpicBreadcrumbsModule,
        EpicLoaderComponent,
        EpicContentErrorModule,
        EpicContentErrorMessagePipe,
        EpicWpMachineAgentHeaderComponent,
        EpicWpMachineAgentSessionComponent,
        EpicWpMachineAgentStateComponent,
        EpicWpMachineAgentFunctionsComponent,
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

    /**
     * **Read now** sends `ShowStatus`: disabled by the same rule as a command. It is a raw command, so the page shows it to
     * `Expert` and higher only (`showReadNow`, #464 review), as the commands panel.
     */
    readonly readNowDisabledReason = computed(() => this.facade.whyCannotRun('ShowStatus'))
    readonly waferChangeDisabledReason = computed(() => this.facade.whySetupCannotRun('wafer'))
    readonly probeCardChangeDisabledReason = computed(() => this.facade.whySetupCannotRun('probeCard'))
    readonly alignDisabledReason = computed(() => this.facade.whyFunctionCannotRun(EpicWpAgentFunction.AlignLoadedWafer))

    // DI
    protected readonly facade = inject(EpicWpMachineAgentFacade)
    protected readonly takeOverDialogService = inject(EpicWpMachineTakeOverDialogService)
    protected readonly confirmDialogService = inject(EpicWpMachineCommandConfirmDialogService)
    protected readonly setupDialogService = inject(EpicWpMachineSetupDialogService)
    protected readonly alignDialogService = inject(EpicWpMachineAlignDialogService)
    protected readonly activatedRoute = inject(ActivatedRoute)
    protected readonly destroyRef = inject(DestroyRef)

    constructor() {
        this.facade.start(this.wpMachineId)
    }

    get wpMachineId(): number {
        return +this.activatedRoute.snapshot.params['wpMachineId']
    }

    /** **Connect**: the function `Connect` (#463). */
    onConnect(): void {
        void this.facade.runFunction(EpicWpAgentFunction.Connect, {})
    }

    /** **Reconnect**: `Connect` with `force`. */
    onReconnect(): void {
        void this.facade.runFunction(EpicWpAgentFunction.Connect, { force: true })
    }

    onDisconnect(): void {
        void this.facade.runFunction(EpicWpAgentFunction.Disconnect, {})
    }

    /**
     * A function of the panel (#463): sent at once; the alignment after its dialog (the project); `Contact` after the
     * confirm dialog, which names it.
     */
    onRunFunction({ fn, ask, request }: EpicWpMachineAgentFunctionRun): void {
        switch (ask) {
            case 'project':
                this.onAlign()
                return
            case 'confirm':
                this.confirmDialogService.openDialog({
                    machineName: this.facade.machine()?.name ?? '',
                    command: fn,
                    summary: epicWpAgentFunctionRule(fn)?.summary ?? '',
                    reasons: EpicWpMachineFunctions.confirmReasonsOf(fn),
                })
                    .pipe(
                        filter((confirmed) => confirmed),
                        takeUntilDestroyed(this.destroyRef),
                    )
                    .subscribe(() => void this.facade.runFunction(fn, {}))
                return
            default:
                void this.facade.runFunction(fn, request)
        }
    }

    /** **Align the wafer**: the dialog of the projects that fit the loaded wafer; **Align** sends `AlignLoadedWafer`. */
    onAlign(): void {
        const machine = this.facade.machine()
        if (!machine) {
            return
        }
        const wafer = this.facade.state()?.setup?.wafer ?? null
        this.alignDialogService.openDialog({
            machineName: machine.name,
            wpMachineId: machine.id,
            wafer: wafer ? { id: wafer.id, orientation: wafer.orientation } : null,
            disabledReason: this.alignDisabledReason,
            align: (wpProjectId) => void this.facade.runFunction(EpicWpAgentFunction.AlignLoadedWafer, { wpProjectId }),
        })
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe()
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
