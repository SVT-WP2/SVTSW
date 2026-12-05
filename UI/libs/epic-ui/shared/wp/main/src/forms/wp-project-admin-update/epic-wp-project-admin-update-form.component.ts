import { Component, inject, Input, OnInit } from '@angular/core'
import { FormGroup, FormsModule, ReactiveFormsModule } from '@angular/forms'
import { MatOption } from '@angular/material/core'
import { MatDatepickerModule } from '@angular/material/datepicker'
import {
    MAT_FORM_FIELD_DEFAULT_OPTIONS,
    MatError,
    MatFormField,
    MatFormFieldDefaultOptions,
    MatFormFieldModule,
    MatHint,
    MatLabel,
} from '@angular/material/form-field'
import { MatInput, MatInputModule } from '@angular/material/input'
import { MatSelect } from '@angular/material/select'
import {
    EpicFilePickerComponent,
    EpicChipsAutocompleteFormControlModule,
    EpicContentErrorModule,
    EpicLoaderComponent,
    EpicNoResultModule,
} from 'epic-ui/common/components'
import { BaseFormWithFactoryComponent } from 'epic-ui/utils'

import { EpicWpProjectAdminUpdateForm } from '../../models'

import { EpicWpProjectAdminUpdateFormFactory } from './epic-wp-project-admin-update-form.factory'

import Form = EpicWpProjectAdminUpdateForm


@Component({
    selector: 'epic-wp-project-admin-update-form',
    templateUrl: 'epic-wp-project-admin-update-form.component.html',
    standalone: true,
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
        MatFormField,
        MatInput,
        MatLabel,
        MatError,
        MatHint,
        MatFormFieldModule,
        MatInputModule,
        MatDatepickerModule,
        EpicChipsAutocompleteFormControlModule,
        FormsModule,
        EpicLoaderComponent,
        EpicContentErrorModule,
        EpicNoResultModule,
        MatOption,
        MatSelect,
        EpicFilePickerComponent,
    ],
})
export class EpicWpProjectAdminUpdateFormComponent extends BaseFormWithFactoryComponent<Form.FormData, FormGroup<Form.FormGroupControls>>
    implements OnInit {

    /** `Details`: read only; `Edit`: the machine and the wafer type are disabled (`Form.applyFormMode`). */
    @Input() mode: Form.FormMode = Form.FormMode.Create

    override formGroup: FormGroup<Form.FormGroupControls>

    readonly FormField = Form.FormField
    readonly Hints = Form.Hints
    readonly ALIGNMENT_PROJECT_NAME_MAX_LENGTH = Form.ALIGNMENT_PROJECT_NAME_MAX_LENGTH

    protected readonly formFactory = inject(EpicWpProjectAdminUpdateFormFactory)

    protected override initFormGroup() {

        super.initFormGroup()

        Form.applyFormMode(this.formGroup, this.mode)
    }

}
