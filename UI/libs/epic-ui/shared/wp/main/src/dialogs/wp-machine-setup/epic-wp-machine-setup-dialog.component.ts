import { Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core'
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop'
import { FormControl, ReactiveFormsModule } from '@angular/forms'
import { MatButton } from '@angular/material/button'
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog'
import { MAT_FORM_FIELD_DEFAULT_OPTIONS, MatFormFieldDefaultOptions, MatFormFieldModule } from '@angular/material/form-field'
import { MatOption, MatSelect } from '@angular/material/select'
import { EpicWafersApiClient, EpicWpProbeCardsApiClient, toEpicApiErrorMessage } from 'epic-ui/api'
import { EpicAlertModule, EpicIconComponent, EpicLoaderComponent, EpicMatDialogModule, EpicNoResultModule } from 'epic-ui/common/components'
import { EpicEnumsFacade } from 'epic-ui/shared'
import { EpicSearchPipe } from 'epic-ui/utils'
import { NgxMatSelectSearchModule } from 'ngx-mat-select-search'
import { forkJoin, map, Observable, startWith } from 'rxjs'
import { EpicEnumName } from 'svt-ts-types'

import { EpicWpMachineSetupDialog } from '../../models'

import Dialog = EpicWpMachineSetupDialog


/**
 * Records what is on a WP machine (#437): the loaded wafer (a wafer by its serial number, with a text filter, and its
 * orientation, required) or the installed probe card (a probe card and its orientation, optional). **Record**, and
 * **Record as unloaded** / **Record as removed**. It sends through `data.record` (the facade, which takes control first
 * when no session is open); an error of the agent is shown here and the dialog stays open; after a success it closes
 * with `true` (the new setup arrives through the stream). It moves nothing.
 */
@Component({
    selector: 'epic-wp-machine-setup-dialog',
    templateUrl: './epic-wp-machine-setup-dialog.component.html',
    providers: [
        {
            provide: MAT_FORM_FIELD_DEFAULT_OPTIONS,
            useValue: {
                appearance: 'outline',
                floatLabel: 'always',
                subscriptSizing: 'dynamic',
            } as MatFormFieldDefaultOptions,
        },
    ],
    imports: [
        ReactiveFormsModule,
        MatDialogModule,
        MatButton,
        MatFormFieldModule,
        MatSelect,
        MatOption,
        NgxMatSelectSearchModule,
        EpicSearchPipe,
        EpicMatDialogModule,
        EpicAlertModule,
        EpicIconComponent,
        EpicLoaderComponent,
        EpicNoResultModule,
    ],
})
export class EpicWpMachineSetupDialogComponent implements OnInit {

    readonly dialogData = inject<Dialog.Data>(MAT_DIALOG_DATA)
    readonly kind = this.dialogData.kind
    readonly TEXT = Dialog.TEXT

    readonly idControl = new FormControl<number | null>(this.dialogData.current?.id ?? null)
    readonly orientationControl = new FormControl<string | null>(this.dialogData.current?.orientation ?? null)
    readonly searchControl = new FormControl<string>('', { nonNullable: true })

    readonly options = signal<Dialog.Option[]>([])
    readonly orientations = signal<string[]>([])
    readonly loading = signal(true)
    readonly loadError = signal<string | null>(null)
    readonly processing = signal(false)
    readonly error = signal<string | null>(null)

    readonly disabledReason = this.dialogData.disabledReason
    readonly id = toSignal(this.idControl.valueChanges.pipe(startWith(this.idControl.value)), { initialValue: this.idControl.value })
    readonly orientation = toSignal(
        this.orientationControl.valueChanges.pipe(startWith(this.orientationControl.value)),
        { initialValue: this.orientationControl.value },
    )
    readonly search = toSignal(this.searchControl.valueChanges, { initialValue: '' })
    readonly canRecord = computed(() => !this.disabledReason() && !this.processing()
        && Dialog.canRecord(this.kind, this.id(), this.orientation()))
    readonly canRecordNothing = computed(() => !this.disabledReason() && !this.processing()
        && Dialog.canRecordNothing(this.dialogData.current))
    readonly orientationRequired = Dialog.isOrientationRequired(this.kind)

    // DI
    protected readonly dialogRef = inject<MatDialogRef<EpicWpMachineSetupDialogComponent, boolean>>(MatDialogRef)
    protected readonly wafersApi = inject(EpicWafersApiClient)
    protected readonly probeCardsApi = inject(EpicWpProbeCardsApiClient)
    protected readonly enumsFacade = inject(EpicEnumsFacade)
    protected readonly destroyRef = inject(DestroyRef)

    ngOnInit(): void {
        forkJoin({
            options: this.optionsOf(),
            orientations: this.enumsFacade.fetchByEnumName(EpicEnumName.waferMapOrientation),
        })
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
                next: ({ options, orientations }) => {
                    this.options.set(options)
                    this.orientations.set(orientations)
                    this.loading.set(false)
                },
                error: (error: unknown) => {
                    const what = this.kind === 'wafer' ? 'wafers' : 'probe cards'
                    this.loadError.set(toEpicApiErrorMessage(error, Dialog.TEXT.listError(what)))
                    this.loading.set(false)
                },
            })
    }

    /** **Record**: the picked entry and its orientation. */
    onRecord(): Promise<void> {
        return this.send(Dialog.requestOf(this.idControl.value, this.orientationControl.value))
    }

    /** **Record as unloaded** / **Record as removed**. */
    onRecordNothing(): Promise<void> {
        return this.send(Dialog.requestOf(null, null, true))
    }

    protected async send(request: Dialog.Request): Promise<void> {
        if (this.disabledReason() || this.processing()) {
            return
        }
        this.processing.set(true)
        this.error.set(null)
        const result = await this.dialogData.record(request)
        this.processing.set(false)
        if (result.ok === false) {
            this.error.set(result.message)
            return
        }
        this.dialogRef.close(true)
    }

    protected optionsOf(): Observable<Dialog.Option[]> {
        if (this.kind === 'wafer') {
            return this.wafersApi.fetchAll()
                .pipe(map((wafers) => wafers.map((wafer) => ({ id: wafer.id, label: wafer.serialNumber }))))
        }
        return this.probeCardsApi.fetchAll()
            .pipe(map((cards) => cards.map((card) => ({ id: card.id, label: card.name }))))
    }

}
