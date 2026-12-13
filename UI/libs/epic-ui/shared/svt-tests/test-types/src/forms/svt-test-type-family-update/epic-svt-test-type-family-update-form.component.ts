import { Component, inject, input, OnInit } from '@angular/core'
import { FormGroup } from '@angular/forms'
import { MAT_FORM_FIELD_DEFAULT_OPTIONS, MatFormFieldDefaultOptions } from '@angular/material/form-field'
import { EpicContentErrorModule, EpicLoaderComponent } from 'epic-ui/common/components'
import { BaseFormWithFactoryComponent } from 'epic-ui/utils'

import { EpicSvtTestTypeFamilyFieldsComponent } from '../../components'
import { EpicSvtTestTypeFamily } from '../../models'

import { EpicSvtTestTypeFamilyUpdateFormFactory } from './epic-svt-test-type-family-update-form.factory'
import { EpicSvtTestTypeFamilyUpdateForm } from './epic-svt-test-type-family-update-form.models'

import Form = EpicSvtTestTypeFamilyUpdateForm


@Component({
    selector: 'epic-svt-test-type-family-update-form',
    templateUrl: 'epic-svt-test-type-family-update-form.component.html',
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
        EpicLoaderComponent,
        EpicContentErrorModule,
        EpicSvtTestTypeFamilyFieldsComponent,
    ],
})
export class EpicSvtTestTypeFamilyUpdateFormComponent
    extends BaseFormWithFactoryComponent<Form.FormData, FormGroup<Form.FormGroupControls>>
    implements OnInit {

    /** What the online agents report, for the two fields (#479). */
    readonly familyOffer = input<EpicSvtTestTypeFamily.Offer>(EpicSvtTestTypeFamily.EMPTY_OFFER)

    protected readonly formFactory = inject(EpicSvtTestTypeFamilyUpdateFormFactory)

}
