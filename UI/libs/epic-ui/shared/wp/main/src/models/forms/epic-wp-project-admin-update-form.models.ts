import { FormControl, FormGroup, Validators } from '@angular/forms'
import { EpicSelectFormControl, FileHelpers } from 'epic-ui/utils'
import {
    EPIC_WP_DIE_HINT,
    EPIC_WP_DIE_PATTERN,
    EpicWaferType,
    EpicWpMachine,
    EpicWpProject,
    EpicWpProjectCreateRequest,
    EpicWpProjectUpdateRequest,
} from 'svt-ts-types'


export namespace EpicWpProjectAdminUpdateForm {

    export enum FormField {
        wpMachineId = 'wpMachineId',
        waferTypeId = 'waferTypeId',
        name = 'name',
        asicFamilyType = 'asicFamilyType',
        orientation = 'orientation',
        alignmentDie = 'alignmentDie',
        homeDie = 'homeDie',
        alignmentProjectName = 'alignmentProjectName',
        local2GlobalMap = 'local2GlobalMap',
    }

    /**
     * What the form is open for. `Create` (also a clone): every field. `Details`: every field disabled, no save.
     * `Edit` (an `Expert` and above): every field but the machine and the wafer type, which a project never changes.
     */
    export enum FormMode {
        Create = 'Create',
        Details = 'Details',
        Edit = 'Edit',
    }

    /** The longest alignment project name that the DB agent stores (`WaferProbeProject.alignmentProjectName`). */
    export const ALIGNMENT_PROJECT_NAME_MAX_LENGTH = 100

    export const Hints = {
        alignmentDie: EPIC_WP_DIE_HINT,
        alignmentProjectName: 'The SENTIO project that is open while the wafer is aligned. '
            + 'For a project that aligns on itself: its own name.',
    } as const

    export type FormData = {
        wpMachineId: number
        waferTypeId: number
        name: string
        asicFamilyType: string
        orientation: string
        alignmentDie: string
        homeDie: string
        alignmentProjectName: string | null
        local2GlobalMap: File // JSON string
    }

    export type FormGroupControls = {
        [FormField.wpMachineId]: EpicSelectFormControl<number, EpicWpMachine>
        [FormField.waferTypeId]: EpicSelectFormControl<number, EpicWaferType>
        [FormField.name]: FormControl<string | null>
        [FormField.asicFamilyType]: EpicSelectFormControl
        [FormField.orientation]: EpicSelectFormControl
        [FormField.alignmentDie]: FormControl<string | null>
        [FormField.homeDie]: FormControl<string | null>
        [FormField.alignmentProjectName]: FormControl<string | null>
        [FormField.local2GlobalMap]: FormControl<File | null>
    }

    /** The alignment die is checked with the die rule of `svt-ts-types` (`col,row`), as the BFF and the DB agent do. */
    export function createFromGroup(formData?: Partial<FormData>): FormGroup<FormGroupControls> {
        return new FormGroup({
            [FormField.name]: new FormControl<string | null>(formData?.name || null, Validators.required),
            [FormField.wpMachineId]: new EpicSelectFormControl<number, EpicWpMachine>(formData?.wpMachineId || null, Validators.required),
            [FormField.waferTypeId]: new EpicSelectFormControl<number, EpicWaferType>(formData?.waferTypeId || null, Validators.required),
            [FormField.asicFamilyType]: new EpicSelectFormControl(formData?.asicFamilyType || null, Validators.required),
            [FormField.orientation]: new EpicSelectFormControl(formData?.orientation || null, Validators.required),
            [FormField.alignmentDie]: new FormControl<string | null>(
                formData?.alignmentDie || null,
                [Validators.required, Validators.pattern(EPIC_WP_DIE_PATTERN)],
            ),
            [FormField.homeDie]: new FormControl<string | null>(formData?.homeDie || null, Validators.required),
            [FormField.alignmentProjectName]: new FormControl<string | null>(
                formData?.alignmentProjectName || null,
                Validators.maxLength(ALIGNMENT_PROJECT_NAME_MAX_LENGTH),
            ),
            [FormField.local2GlobalMap]: new FormControl<File | null>(formData?.local2GlobalMap || null, Validators.required),
        })
    }

    /**
     * Puts the form in its mode. In `Edit` the alignment die is marked as touched: a die that was stored before the die
     * rule (`1.1`) shows its error at once, and the form cannot be saved until it is corrected.
     */
    export function applyFormMode(formGroup: FormGroup<FormGroupControls>, mode: FormMode): void {
        switch (mode) {
            case FormMode.Details:
                Object.values(formGroup.controls).forEach(control => control.disable())
                break
            case FormMode.Edit:
                formGroup.controls[FormField.wpMachineId].disable()
                formGroup.controls[FormField.waferTypeId].disable()
                formGroup.controls[FormField.alignmentDie].markAsTouched()
                break
            default:
                // Create: every field
        }
    }

    export function toFormData(entity: EpicWpProject): FormData {
        return {
            wpMachineId: entity.wpMachineId,
            waferTypeId: entity.waferTypeId,
            name: entity.name,
            asicFamilyType: entity.asicFamilyType,
            orientation: entity.orientation,
            // a row from before the die rule may have none: the field is then empty and required
            alignmentDie: entity.alignmentDie ?? '',
            homeDie: entity.homeDie,
            alignmentProjectName: entity.alignmentProjectName ?? null,
            local2GlobalMap: FileHelpers.stringContentToJsonFile(entity.local2GlobalMap, 'local-2-global-map.json'),
        }
    }

    export async function formDataToCreateRequest(formData: FormData): Promise<EpicWpProjectCreateRequest> {
        const local2GlobalMap = await FileHelpers.extractFileStringContent(formData.local2GlobalMap)
        return {
            wpMachineId: formData.wpMachineId,
            waferTypeId: formData.waferTypeId,
            name: formData.name,
            asicFamilyType: formData.asicFamilyType,
            orientation: formData.orientation,
            alignmentDie: formData.alignmentDie,
            homeDie: formData.homeDie,
            alignmentProjectName: trimmedTextOrNull(formData.alignmentProjectName),
            local2GlobalMap,
        }
    }

    /** The body of the update: every value but the machine and the wafer type; an empty alignment project is `null`. */
    export async function formDataToUpdateRequest(formData: FormData): Promise<EpicWpProjectUpdateRequest> {
        const local2GlobalMap = await FileHelpers.extractFileStringContent(formData.local2GlobalMap)
        return {
            name: formData.name,
            asicFamilyType: formData.asicFamilyType,
            orientation: formData.orientation,
            alignmentDie: formData.alignmentDie,
            homeDie: formData.homeDie,
            alignmentProjectName: trimmedTextOrNull(formData.alignmentProjectName),
            local2GlobalMap,
        }
    }

    function trimmedTextOrNull(text: string | null | undefined): string | null {
        return text?.trim() || null
    }

}
