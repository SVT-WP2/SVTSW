import { EpicSvtTestType } from 'svt-ts-types'

import { EpicSvtTestTypeFamilyUpdateForm } from './epic-svt-test-type-family-update-form.models'

import Form = EpicSvtTestTypeFamilyUpdateForm


const SWEEP: EpicSvtTestType = { id: 1, name: 'Dummy voltage sweep', dutTypes: ['MOSAIX'], family: 'Dummy', familyTestType: 'VoltageSweep' }

describe('EpicSvtTestTypeFamilyUpdateForm', () => {

    it('is filled with the current family of the test type', () => {
        const formGroup = Form.createFromGroup(Form.toFormData(SWEEP))

        expect(formGroup.getRawValue()).toEqual({ family: 'Dummy', familyTestType: 'VoltageSweep' })
        expect(formGroup.valid).toBe(true)
    })

    it('is empty for a test type without a family', () => {
        const formGroup = Form.createFromGroup(Form.toFormData({ ...SWEEP, family: null, familyTestType: null }))

        expect(formGroup.getRawValue()).toEqual({ family: null, familyTestType: null })
        expect(formGroup.valid).toBe(true)
    })

    it('changes the family: two texts, trimmed, and nothing else (no DUT types)', () => {
        expect(Form.formDataToUpdateRequest({ family: 'Dummy ', familyTestType: ' SelfCheck' }))
            .toEqual({ family: 'Dummy', familyTestType: 'SelfCheck' })
    })

    it('clears the family when both fields are empty: two nulls', () => {
        expect(Form.formDataToUpdateRequest({ family: '', familyTestType: '  ' })).toEqual({ family: null, familyTestType: null })
        expect(Form.formDataToUpdateRequest({ family: null, familyTestType: null })).toEqual({ family: null, familyTestType: null })
    })

    it('cannot be saved with one field: both or none, at most 100 characters', () => {
        const formGroup = Form.createFromGroup(Form.toFormData(SWEEP))

        formGroup.controls.familyTestType.setValue('')
        expect(formGroup.hasError('familyPair')).toBe(true)
        formGroup.controls.family.setValue('')
        expect(formGroup.valid).toBe(true)
        formGroup.setValue({ family: 'Dummy', familyTestType: 'S'.repeat(101) })
        expect(formGroup.valid).toBe(false)
    })

})
