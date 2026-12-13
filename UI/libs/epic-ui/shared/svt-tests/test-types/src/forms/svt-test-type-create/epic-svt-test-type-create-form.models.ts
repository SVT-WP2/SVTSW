import { FormControl, FormGroup, Validators } from '@angular/forms'
import { EpicSelectFormControl, FileHelpers } from 'epic-ui/utils'
import { EpicSvtTestType, EpicSvtTestTypeCreateRequest } from 'svt-ts-types'

import { EpicSvtTestTypeFamily } from '../../models'

import Family = EpicSvtTestTypeFamily


export namespace EpicSvtTestTypeCreateForm {

    export const FormField: Record<keyof FormGroupControls, keyof FormGroupControls> = {
        name: 'name',
        dutTypes: 'dutTypes',
        configName: 'configName',
        configBody: 'configBody',
        configNote: 'configNote',
        family: 'family',
        familyTestType: 'familyTestType',
    }

    export type FormData = {
        name: string
        dutTypes: string[]
        configName: string | null
        configBody: File | null
        configNote: string | null
        /** Optional, with `familyTestType`: both or none (`EpicSvtTestTypeFamily`). */
        family: string | null
        familyTestType: string | null
    }

    export type FormGroupControls = {
        name: FormControl<string | null>
        dutTypes: EpicSelectFormControl<string[], string>
        configName: FormControl<string | null>
        configBody: FormControl<File | null>
        configNote: FormControl<string | null>
        family: FormControl<string | null>
        familyTestType: FormControl<string | null>
    }

    export function createFromGroup(formData?: Partial<FormData>): FormGroup<FormGroupControls> {
        return new FormGroup({
            name: new FormControl<string | null>(formData?.name || null, Validators.required),
            dutTypes: new EpicSelectFormControl<string[], string>(formData?.dutTypes || null, Validators.required),
            configName: new FormControl<string | null>(formData?.configName || null, Validators.required),
            configBody: new FormControl<File | null>(formData?.configBody || null, Validators.required),
            configNote: new FormControl<string | null>(formData?.configNote || null),
            ...Family.createControls(formData),
        }, { validators: Family.pairValidator })
    }

    export function toFormData(entity: EpicSvtTestType): FormData {
        return {
            name: entity.name,
            dutTypes: entity.dutTypes,
            configName: null,
            configBody: null,
            configNote: null,
            family: entity.family,
            familyTestType: entity.familyTestType,
        }
    }

    /** The family goes with the request only when both fields are filled: trimmed. With both empty, neither key is sent. */
    export async function formDataToCreateRequest(formData: FormData): Promise<EpicSvtTestTypeCreateRequest> {
        const configBody = await FileHelpers.extractFileStringContent(formData.configBody!)
        const family = Family.toPair(formData)
        return {
            name: formData.name,
            dutTypes: formData.dutTypes || [],
            testTypeConfig: {
                name: formData.configName || '',
                note: formData.configNote ?? null,
                configBody: configBody,
            },
            ...(family ?? {}),
        }
    }

}

