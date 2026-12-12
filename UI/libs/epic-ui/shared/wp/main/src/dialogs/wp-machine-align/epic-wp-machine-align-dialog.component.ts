import { Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { MatButton } from '@angular/material/button'
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog'
import { MatRadioButton, MatRadioGroup } from '@angular/material/radio'
import { EpicWafersApiClient, EpicWpProjectsApiClient, toEpicApiErrorMessage } from 'epic-ui/api'
import { EpicAlertModule, EpicIconComponent, EpicLoaderComponent, EpicMatDialogModule } from 'epic-ui/common/components'
import { forkJoin } from 'rxjs'
import { EpicWafer } from 'svt-ts-types'

import { EpicWpMachineAlignDialog } from '../../models'

import Dialog = EpicWpMachineAlignDialog


/**
 * The dialog of the alignment of the loaded wafer (#463). It lists the WP projects of the machine
 * (`fetchWpMachineProjects`) whose wafer type is that of the loaded wafer (`GET /api/wafers/:id`) and whose orientation
 * is the recorded one; a project without a valid alignment die or without an alignment project is listed and cannot be
 * picked. With exactly one project that can be picked, it is picked; with none, the dialog says why. **Align** sends
 * `AlignLoadedWafer` through `data.align` and closes at once: the alignment takes minutes, and its progress and its
 * result (also a refusal of the agent, which checks the project again) show in the activity panel.
 */
@Component({
    selector: 'epic-wp-machine-align-dialog',
    templateUrl: './epic-wp-machine-align-dialog.component.html',
    imports: [
        MatDialogModule,
        MatButton,
        MatRadioGroup,
        MatRadioButton,
        EpicMatDialogModule,
        EpicAlertModule,
        EpicIconComponent,
        EpicLoaderComponent,
    ],
})
export class EpicWpMachineAlignDialogComponent implements OnInit {

    readonly dialogData = inject<Dialog.Data>(MAT_DIALOG_DATA)
    readonly TEXT = Dialog.TEXT

    readonly rows = signal<Dialog.Row[]>([])
    readonly wafer = signal<EpicWafer | null>(null)
    readonly picked = signal<number | null>(null)
    readonly loading = signal(true)
    readonly loadError = signal<string | null>(null)
    /** **Align** was pressed: the alignment is sent once, also on a second click while the dialog closes. */
    readonly sent = signal(false)

    readonly disabledReason = this.dialogData.disabledReason
    readonly emptyReason = computed(() => this.loading() || this.loadError()
        ? null
        : Dialog.emptyReasonOf(this.dialogData.wafer, this.rows(), this.dialogData.machineName))
    readonly canAlign = computed(() => !this.sent() && Dialog.canAlign(this.rows(), this.picked(), this.disabledReason()))

    // DI
    protected readonly dialogRef = inject<MatDialogRef<EpicWpMachineAlignDialogComponent, boolean>>(MatDialogRef)
    protected readonly projectsApi = inject(EpicWpProjectsApiClient)
    protected readonly wafersApi = inject(EpicWafersApiClient)
    protected readonly destroyRef = inject(DestroyRef)

    ngOnInit(): void {
        const loaded = this.dialogData.wafer
        if (!loaded) {
            this.loading.set(false)
            return
        }
        forkJoin({
            projects: this.projectsApi.fetchWpMachineProjects(this.dialogData.wpMachineId),
            wafer: this.wafersApi.fetchOne(loaded.id),
        })
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
                next: ({ projects, wafer }) => {
                    // A wafer that the DB does not have (`null` of a mock) fits no project: the dialog says so.
                    const rows = wafer ? Dialog.rowsOf(projects, wafer.waferTypeId, loaded.orientation) : []
                    this.wafer.set(wafer)
                    this.rows.set(rows)
                    this.picked.set(Dialog.initialPickOf(rows))
                    this.loading.set(false)
                },
                error: (error: unknown) => {
                    this.loadError.set(toEpicApiErrorMessage(error, Dialog.TEXT.loadError))
                    this.loading.set(false)
                },
            })
    }

    onPick(id: number): void {
        if (this.rows().some((row) => row.id === id && row.canPick)) {
            this.picked.set(id)
        }
    }

    /** **Align**: sends `AlignLoadedWafer` with the picked project, and closes. */
    onAlign(): void {
        const picked = this.picked()
        if (picked === null || !this.canAlign()) {
            return
        }
        this.sent.set(true)
        this.dialogData.align(picked)
        this.dialogRef.close(true)
    }

}
