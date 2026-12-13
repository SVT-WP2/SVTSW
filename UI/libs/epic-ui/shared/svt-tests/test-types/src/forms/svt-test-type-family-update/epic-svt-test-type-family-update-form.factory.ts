import { Injectable } from '@angular/core'
import { FormGroup } from '@angular/forms'
import { Observable, of } from 'rxjs'

import { EpicSvtTestTypeFamilyUpdateForm } from './epic-svt-test-type-family-update-form.models'

import Form = EpicSvtTestTypeFamilyUpdateForm


@Injectable({ providedIn: 'root' })
export class EpicSvtTestTypeFamilyUpdateFormFactory {

    createFormGroup(initFormData?: Partial<Form.FormData>): Observable<FormGroup<Form.FormGroupControls>> {
        return of(Form.createFromGroup(initFormData))
    }

}
