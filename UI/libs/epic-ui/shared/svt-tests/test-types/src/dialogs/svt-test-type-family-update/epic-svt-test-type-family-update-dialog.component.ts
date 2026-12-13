import { Component, computed, inject } from '@angular/core'
import { FormGroup } from '@angular/forms'
import { MatButton } from '@angular/material/button'
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog'
import { TranslatePipe } from '@ngx-translate/core'
import { EpicAlertModule, EpicIconComponent, EpicMatDialogModule } from 'epic-ui/common/components'
import { BaseFormDialogComponent } from 'epic-ui/utils'

import { EpicSvtTestTypeFamilyUpdateForm, EpicSvtTestTypeFamilyUpdateFormComponent } from '../../forms'
import { EpicSvtTestTypeFamily } from '../../models'

import { EpicSvtTestTypeFamilyUpdateDialog } from './epic-svt-test-type-family-update-dialog.models'

import Form = EpicSvtTestTypeFamilyUpdateForm
import Dialog = EpicSvtTestTypeFamilyUpdateDialog


/** "Edit family": the two fields of the family of one test type. Both empty clears the family. */
@Component({
    selector: 'epic-svt-test-type-family-update-dialog',
    templateUrl: './epic-svt-test-type-family-update-dialog.component.html',
    imports: [
        MatDialogModule,
        MatButton,
        TranslatePipe,
        EpicMatDialogModule,
        EpicAlertModule,
        EpicIconComponent,
        EpicSvtTestTypeFamilyUpdateFormComponent,
    ],
})
export class EpicSvtTestTypeFamilyUpdateDialogComponent extends BaseFormDialogComponent<Form.FormData> {

    readonly dialogData = inject<Dialog.Data>(MAT_DIALOG_DATA)

    readonly familyOffer = computed(() => this.dialogData.familyOffer?.() ?? EpicSvtTestTypeFamily.EMPTY_OFFER)

    formGroup: FormGroup<Form.FormGroupControls>

    onFormGroupReady(formGroup: FormGroup<Form.FormGroupControls>): void {
        this.formGroup = formGroup
    }

}
