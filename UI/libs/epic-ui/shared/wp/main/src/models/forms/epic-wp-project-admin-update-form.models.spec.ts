import { FileHelpers } from 'epic-ui/utils'
import { EpicWpProject } from 'svt-ts-types'

import { EpicWpProjectAdminUpdateDialog } from '../dialogs'

import { EpicWpProjectAdminUpdateForm } from './epic-wp-project-admin-update-form.models'

import Form = EpicWpProjectAdminUpdateForm
import FormField = EpicWpProjectAdminUpdateForm.FormField


const MAP = JSON.stringify([{ chip_name: 'NKF7', global_coordinates: { column: 1, row: 1 } }])

const PROJECT: EpicWpProject = {
    id: 3,
    wpMachineId: 1,
    waferTypeId: 2,
    name: 'Project #3',
    asicFamilyType: 'BABYMOSS',
    orientation: 'South',
    alignmentDie: '-1,1',
    homeDie: '3.3',
    alignmentProjectName: 'Align Project A',
    local2GlobalMap: MAP,
}

/** The form of the project, in a mode, as the dialog opens it. */
function formOf(project: EpicWpProject, mode: Form.FormMode) {
    const formGroup = Form.createFromGroup(Form.toFormData(project))
    Form.applyFormMode(formGroup, mode)
    return formGroup
}

describe('EpicWpProjectAdminUpdateForm', () => {

    it('checks the alignment die with the die rule of svt-ts-types', () => {
        const control = Form.createFromGroup().controls[FormField.alignmentDie]

        for (const die of ['-1,1', '12, -3', ' 0,0 ']) {
            control.setValue(die)
            expect(control.valid, die).toBe(true)
        }
        for (const notADie of ['1.1', '1;1', '1,', 'a,b']) {
            control.setValue(notADie)
            expect(control.hasError('pattern'), notADie).toBe(true)
        }
        control.setValue('')
        expect(control.hasError('required')).toBe(true)
    })

    it('makes the alignment project optional, at most 100 characters', () => {
        const formGroup = formOf({ ...PROJECT, alignmentProjectName: null }, Form.FormMode.Create)
        const control = formGroup.controls[FormField.alignmentProjectName]

        expect(control.value).toBeNull()
        expect(formGroup.valid).toBe(true)
        control.setValue('x'.repeat(Form.ALIGNMENT_PROJECT_NAME_MAX_LENGTH))
        expect(control.valid).toBe(true)
        control.setValue('x'.repeat(Form.ALIGNMENT_PROJECT_NAME_MAX_LENGTH + 1))
        expect(control.hasError('maxlength')).toBe(true)
    })

    it('has the hints of the ticket', () => {
        expect(Form.Hints.alignmentDie).toBe('col,row, for example -1,1')
        expect(Form.Hints.alignmentProjectName)
            .toBe('The SENTIO project that is open while the wafer is aligned. For a project that aligns on itself: its own name.')
    })

    it('Edit: fills the values of the row, disables the machine and the wafer type only', () => {
        const formGroup = formOf(PROJECT, Form.FormMode.Edit)

        expect(formGroup.getRawValue()).toMatchObject({
            wpMachineId: 1, waferTypeId: 2, name: 'Project #3', alignmentDie: '-1,1', alignmentProjectName: 'Align Project A',
        })
        const disabled = Object.values(FormField).filter(field => formGroup.controls[field].disabled)
        expect(disabled).toEqual([FormField.wpMachineId, FormField.waferTypeId])
        expect(formGroup.valid).toBe(true)
    })

    it('Edit: a row whose die is not a die shows the error at once, and cannot be saved until it is corrected', () => {
        const formGroup = formOf({ ...PROJECT, alignmentDie: '1.1' }, Form.FormMode.Edit)
        const control = formGroup.controls[FormField.alignmentDie]

        expect(control.touched).toBe(true)
        expect(control.hasError('pattern')).toBe(true)
        expect(formGroup.valid).toBe(false)

        control.setValue('1,1')
        expect(formGroup.valid).toBe(true)
    })

    it('Details: every field disabled; Create: none', () => {
        const details = formOf(PROJECT, Form.FormMode.Details)
        const create = formOf(PROJECT, Form.FormMode.Create)

        expect(Object.values(FormField).every(field => details.controls[field].disabled)).toBe(true)
        expect(Object.values(FormField).some(field => create.controls[field].disabled)).toBe(false)
    })

    it('the update request has every value but the machine and the wafer type; a blank alignment project is null', async () => {
        const formData: Form.FormData = { ...Form.toFormData(PROJECT), alignmentProjectName: '  ' }

        expect(await Form.formDataToUpdateRequest(formData)).toEqual({
            name: 'Project #3',
            asicFamilyType: 'BABYMOSS',
            orientation: 'South',
            alignmentDie: '-1,1',
            homeDie: '3.3',
            alignmentProjectName: null,
            local2GlobalMap: MAP,
        })
        expect(await Form.formDataToUpdateRequest({ ...formData, alignmentProjectName: ' Align Project B ' }))
            .toMatchObject({ alignmentProjectName: 'Align Project B' })
    })

    it('the create request carries the alignment project, trimmed, or null', async () => {
        const formData: Form.FormData = {
            ...Form.toFormData(PROJECT),
            local2GlobalMap: FileHelpers.stringContentToJsonFile(MAP, 'map.json'),
        }

        expect(await Form.formDataToCreateRequest(formData)).toEqual({
            wpMachineId: 1,
            waferTypeId: 2,
            name: 'Project #3',
            asicFamilyType: 'BABYMOSS',
            orientation: 'South',
            alignmentDie: '-1,1',
            homeDie: '3.3',
            alignmentProjectName: 'Align Project A',
            local2GlobalMap: MAP,
        })
        expect(await Form.formDataToCreateRequest({ ...formData, alignmentProjectName: null }))
            .toMatchObject({ alignmentProjectName: null })
    })

})

describe('EpicWpProjectAdminUpdateDialog.getFormMode', () => {

    it('Create without a project or for a clone, Edit when asked, Details otherwise', () => {
        const formData = Form.toFormData(PROJECT)

        expect(EpicWpProjectAdminUpdateDialog.getFormMode({})).toBe(Form.FormMode.Create)
        expect(EpicWpProjectAdminUpdateDialog.getFormMode({ formData, isClone: true })).toBe(Form.FormMode.Create)
        expect(EpicWpProjectAdminUpdateDialog.getFormMode({ formData, isEdit: true })).toBe(Form.FormMode.Edit)
        expect(EpicWpProjectAdminUpdateDialog.getFormMode({ formData })).toBe(Form.FormMode.Details)
    })

})
