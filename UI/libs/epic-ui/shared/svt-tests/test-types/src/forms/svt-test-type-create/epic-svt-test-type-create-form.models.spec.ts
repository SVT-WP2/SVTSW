import { EpicSvtTestType } from 'svt-ts-types'

import { EpicSvtTestTypeCreateForm } from './epic-svt-test-type-create-form.models'

import Form = EpicSvtTestTypeCreateForm


const CONFIG_BODY = '{ "sweep": { "startVoltage": 10 } }'

/** A filled form without a family. */
function formData(): Form.FormData {
    return {
        name: 'Dummy voltage sweep',
        dutTypes: ['MOSAIX'],
        configName: 'Sweep 10 to 100 V',
        configBody: new File([CONFIG_BODY], 'sweep.json', { type: 'application/json' }),
        configNote: null,
        family: null,
        familyTestType: null,
    }
}

describe('EpicSvtTestTypeCreateForm: the family (#478)', () => {

    it('has the two optional fields: the form is valid without them', () => {
        const formGroup = Form.createFromGroup(formData())

        expect(formGroup.controls.family.value).toBeNull()
        expect(formGroup.controls.familyTestType.value).toBeNull()
        expect(formGroup.valid).toBe(true)
    })

    it('takes both or none: one without the other is a form error', () => {
        const formGroup = Form.createFromGroup(formData())

        formGroup.controls.family.setValue('Dummy')
        expect(formGroup.valid).toBe(false)
        expect(formGroup.hasError('familyPair')).toBe(true)
        formGroup.controls.familyTestType.setValue('VoltageSweep')
        expect(formGroup.valid).toBe(true)
        formGroup.controls.family.setValue('')
        expect(formGroup.hasError('familyPair')).toBe(true)
    })

    it('takes at most 100 characters in each field', () => {
        const formGroup = Form.createFromGroup({ ...formData(), family: 'D'.repeat(100), familyTestType: 'V' })

        expect(formGroup.valid).toBe(true)
        formGroup.controls.family.setValue('D'.repeat(101))
        expect(formGroup.controls.family.hasError('maxlength')).toBe(true)
        expect(formGroup.valid).toBe(false)
    })

    it('sends the two fields, trimmed, when they are filled', async () => {
        const request = await Form.formDataToCreateRequest({ ...formData(), family: ' Dummy', familyTestType: 'VoltageSweep ' })

        expect(request).toEqual({
            name: 'Dummy voltage sweep',
            dutTypes: ['MOSAIX'],
            testTypeConfig: { name: 'Sweep 10 to 100 V', note: null, configBody: CONFIG_BODY },
            family: 'Dummy',
            familyTestType: 'VoltageSweep',
        })
    })

    it('sends neither key when the two fields are empty', async () => {
        const request = await Form.formDataToCreateRequest({ ...formData(), family: '  ', familyTestType: null })

        expect(Object.keys(request)).toEqual(['name', 'dutTypes', 'testTypeConfig'])
    })

    it('shows the family of a test type in its details, read only', () => {
        const testType: EpicSvtTestType = { id: 1, name: 'Sweep', dutTypes: ['MOSAIX'], family: 'Dummy', familyTestType: 'VoltageSweep' }

        expect(Form.toFormData(testType)).toMatchObject({ family: 'Dummy', familyTestType: 'VoltageSweep' })
        expect(Object.values(Form.FormField)).toEqual(expect.arrayContaining(['family', 'familyTestType']))
    })

})
