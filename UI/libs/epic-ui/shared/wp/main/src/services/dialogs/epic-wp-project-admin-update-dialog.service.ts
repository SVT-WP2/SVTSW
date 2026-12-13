import { inject, Injectable } from '@angular/core'
import { MatDialog, MatDialogRef } from '@angular/material/dialog'
import { Actions, ofType } from '@ngrx/effects'
import { Store } from '@ngrx/store'
import { EpicNotificationService } from 'epic-ui/common/components'
import { MatDialogHelpers } from 'epic-ui/utils/material'
import { first, from, map, merge, of, switchMap, takeUntil, tap } from 'rxjs'

import { EpicWpProjectAdminUpdateDialogComponent } from '../../dialogs'
import { EpicWpProjectAdminUpdateDialog, EpicWpProjectAdminUpdateForm } from '../../models'
import { EpicWpProjectsActions, EpicWpProjectsSelectors } from '../../store'

import Dialog = EpicWpProjectAdminUpdateDialog
import Form = EpicWpProjectAdminUpdateForm
import DialogSize = MatDialogHelpers.DialogSize
import StoreAction = EpicWpProjectsActions
import StoreSelectors = EpicWpProjectsSelectors


@Injectable({ providedIn: 'root' })
export class EpicWpProjectAdminUpdateDialogService {

    protected dialogRef: MatDialogRef<EpicWpProjectAdminUpdateDialogComponent>

    // DI
    protected readonly dialog = inject(MatDialog)
    protected readonly store = inject(Store)
    protected readonly actions$ = inject(Actions)
    protected readonly epicNotificationService = inject(EpicNotificationService)

    constructor() {
        merge(
            this.actions$.pipe(ofType(StoreAction.createSuccessAction)),
            this.actions$.pipe(ofType(StoreAction.updateSuccessAction)),
        )
            .subscribe(() => {
                this.dialogRef.componentInstance.isProcessing = false
                this.epicNotificationService.doneMessage()
                this.dialogRef.close()
            })

        merge(
            this.actions$.pipe(ofType(StoreAction.createErrorAction)),
            this.actions$.pipe(ofType(StoreAction.updateErrorAction)),
        )
            .subscribe((error) => {
                this.dialogRef.componentInstance.isProcessing = false
                this.epicNotificationService.error(error.error.message)
                this.dialogRef.componentInstance.processingError = error.error.message
            })
    }

    /**
     * No id: a new project. An id: its details, a clone of it (`isClone`), or its change (`isEdit`, an `Expert` and above:
     * the BFF refuses the others).
     */
    openDialog(entityId?: number, options?: { isClone?: boolean; isEdit?: boolean }): void {
        const wafer$ = entityId
            ? this.store.select(StoreSelectors.selectOneEntityById(entityId))
            : of(undefined)

        wafer$
            .pipe(
                first(),
            )
            .subscribe((entity) => {
                this.dialogRef = MatDialogHelpers.openDialog<EpicWpProjectAdminUpdateDialogComponent, Dialog.Data>(
                    this.dialog,
                    EpicWpProjectAdminUpdateDialogComponent,
                    {
                        formData: entity ? Form.toFormData(entity) : undefined,
                        isClone: options?.isClone || false,
                        isEdit: options?.isEdit || false,
                    },
                    {
                        ...MatDialogHelpers.getDefaultConfig(DialogSize.Small),
                    },
                )

                this.dialogRef.componentInstance.submit$
                    .pipe(
                        takeUntil(this.dialogRef.componentInstance.destroyed$),
                        tap(() => this.dialogRef.componentInstance.isProcessing = true),
                        switchMap((formData) => {
                            if (entity && options?.isEdit) {
                                // update
                                return from(Form.formDataToUpdateRequest(formData))
                                    .pipe(
                                        map(update => StoreAction.updateRequestAction({ id: entity.id, update })),
                                    )
                            }
                            else {
                                // create
                                return from(Form.formDataToCreateRequest(formData))
                                    .pipe(
                                        map(create => StoreAction.createRequestAction({ create })),
                                    )
                            }
                        }),
                    )
                    .subscribe((action) => {
                        this.store.dispatch(action)
                    })
            })
    }

}
