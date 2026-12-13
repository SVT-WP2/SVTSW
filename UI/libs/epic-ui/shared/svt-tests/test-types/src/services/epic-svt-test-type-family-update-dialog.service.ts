import { inject, Injectable } from '@angular/core'
import { MatDialog } from '@angular/material/dialog'
import { toEpicApiErrorMessage } from 'epic-ui/api'
import { EpicNotificationService } from 'epic-ui/common/components'
import { MatDialogHelpers } from 'epic-ui/utils/material'
import { catchError, EMPTY, switchMap, takeUntil, tap } from 'rxjs'
import { EpicSvtTestType } from 'svt-ts-types'

import { EpicSvtTestTypeFamilyUpdateDialog, EpicSvtTestTypeFamilyUpdateDialogComponent } from '../dialogs'
import { EpicSvtTestTypeFamilyUpdateForm } from '../forms'
import { EpicSvtTestTypesStoreFacade } from '../store'

import { EpicSvtTestTypeFamilyOfferService } from './epic-svt-test-type-family-offer.service'

import Dialog = EpicSvtTestTypeFamilyUpdateDialog
import Form = EpicSvtTestTypeFamilyUpdateForm
import DialogSize = MatDialogHelpers.DialogSize


/**
 * Opens "Edit family" for one test type. Save sends the two fields only (`updateRequestAction` of the store): the store
 * takes the test type of the answer, so the pages show the new family. A refusal stays in the dialog, which can be sent
 * again. The two fields offer what the online agents report (`EpicSvtTestTypeFamilyOfferService`, #479).
 */
@Injectable({ providedIn: 'root' })
export class EpicSvtTestTypeFamilyUpdateDialogService {

    // DI
    protected readonly dialog = inject(MatDialog)
    protected readonly epicNotificationService = inject(EpicNotificationService)
    protected readonly epicSvtTestTypesStoreFacade = inject(EpicSvtTestTypesStoreFacade)
    protected readonly familyOfferService = inject(EpicSvtTestTypeFamilyOfferService)

    openDialog(testType: EpicSvtTestType, options?: { onSuccess?: ((result: EpicSvtTestType) => void) }): void {
        const { onSuccess } = options ?? {}
        const dialogRef = MatDialogHelpers.openDialog<EpicSvtTestTypeFamilyUpdateDialogComponent, Dialog.Data>(
            this.dialog,
            EpicSvtTestTypeFamilyUpdateDialogComponent,
            { testTypeName: testType.name, formData: Form.toFormData(testType), familyOffer: this.familyOfferService.read() },
            {
                ...MatDialogHelpers.getDefaultConfig(DialogSize.Small),
            },
        )
        const component = dialogRef.componentInstance

        component.submit$
            .pipe(
                takeUntil(component.destroyed$),
                tap(() => component.isProcessing = true),
                switchMap((formData) => this.epicSvtTestTypesStoreFacade
                    .update(testType.id, Form.formDataToUpdateRequest(formData))
                    .pipe(
                        catchError((error: unknown) => {
                            const message = toEpicApiErrorMessage(error)
                            component.processingError = message
                            component.isProcessing = false
                            this.epicNotificationService.error(message, 'Processing Error')
                            return EMPTY
                        }),
                    ),
                ),
            )
            .subscribe((result) => {
                component.isProcessing = false
                this.epicNotificationService.doneMessage()
                if (onSuccess) {
                    onSuccess(result)
                }
                dialogRef.close()
            })
    }

}
