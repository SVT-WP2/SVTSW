import { FormGroup } from '@angular/forms'
import { EpicSvtTestType, EpicSvtTestTypeUpdateRequest } from 'svt-ts-types'

import { EpicSvtTestTypeFamily } from '../../models'

import Family = EpicSvtTestTypeFamily


/** The form of the dialog "Edit family": the two fields of the family of a test type, and nothing else. */
export namespace EpicSvtTestTypeFamilyUpdateForm {

    export type FormData = Family.Value

    export type FormGroupControls = Family.Controls

    export const FormField: Record<keyof FormGroupControls, keyof FormGroupControls> = {
        family: 'family',
        familyTestType: 'familyTestType',
    }

    export function createFromGroup(formData?: Partial<FormData>): FormGroup<FormGroupControls> {
        return new FormGroup<FormGroupControls>(Family.createControls(formData), { validators: Family.pairValidator })
    }

    /** The current family of the test type: the dialog opens filled with it. */
    export function toFormData(entity: EpicSvtTestType): FormData {
        return {
            family: entity.family,
            familyTestType: entity.familyTestType,
        }
    }

    /**
     * Only the two fields go with the request, never the DUT types: two texts (trimmed) set the family, two `null`s
     * clear it (both fields empty).
     */
    export function formDataToUpdateRequest(formData: FormData): EpicSvtTestTypeUpdateRequest {
        return Family.toPair(formData) ?? { family: null, familyTestType: null }
    }

}
