import { FormGroup } from '@angular/forms'
import { ColDef, ValueGetterParams } from 'ag-grid-community'
import { EpicSvtTestType } from 'svt-ts-types'

import { EpicSvtTestTypeFamily } from './epic-svt-test-type-family.models'
import { EpicSvtTestTypesGrid } from './epic-svt-test-types-grid.models'

import Family = EpicSvtTestTypeFamily


const SWEEP: EpicSvtTestType = { id: 1, name: 'Dummy voltage sweep', dutTypes: ['MOSAIX'], family: 'Dummy', familyTestType: 'VoltageSweep' }
const NO_TOOL: EpicSvtTestType = { id: 2, name: 'Impedance Test', dutTypes: ['MOSAIX'], family: null, familyTestType: null }

function groupOf(family: string | null, familyTestType: string | null): FormGroup<Family.Controls> {
    return new FormGroup(Family.createControls({ family, familyTestType }), { validators: Family.pairValidator })
}

describe('EpicSvtTestTypeFamily', () => {

    it('takes both fields or none: one without the other is the error familyPair', () => {
        expect(groupOf(null, null).valid).toBe(true)
        expect(groupOf('Dummy', 'VoltageSweep').valid).toBe(true)
        expect(groupOf('Dummy', null).hasError(Family.PAIR_ERROR)).toBe(true)
        expect(groupOf(null, 'VoltageSweep').hasError(Family.PAIR_ERROR)).toBe(true)
        expect(groupOf('Dummy', '   ').hasError(Family.PAIR_ERROR)).toBe(true)
        expect(groupOf('  ', '').valid).toBe(true)
    })

    it('takes at most 100 characters in each field', () => {
        const group = groupOf('x'.repeat(Family.MAX_LENGTH), 'y')

        expect(group.valid).toBe(true)
        group.controls.familyTestType.setValue('y'.repeat(Family.MAX_LENGTH + 1))
        expect(group.controls.familyTestType.hasError('maxlength')).toBe(true)
        expect(group.valid).toBe(false)
    })

    it('counts the length as the DB agent does: the trimmed text, in characters', () => {
        const group = groupOf(`${'x'.repeat(Family.MAX_LENGTH)} `, ` ${'y'.repeat(Family.MAX_LENGTH)}`)

        expect(group.valid).toBe(true)
        group.controls.family.setValue('🧪'.repeat(Family.MAX_LENGTH))
        expect(group.controls.family.valid).toBe(true)
        expect(Family.lengthOf('🧪'.repeat(Family.MAX_LENGTH))).toBe(Family.MAX_LENGTH)
        group.controls.family.setValue(` ${'x'.repeat(Family.MAX_LENGTH + 1)} `)
        expect(group.controls.family.errors)
            .toEqual({ maxlength: { requiredLength: Family.MAX_LENGTH, actualLength: Family.MAX_LENGTH + 1 } })
    })

    it('gives the two texts trimmed, or null for two empty fields', () => {
        expect(Family.toPair({ family: ' Dummy ', familyTestType: 'VoltageSweep  ' }))
            .toEqual({ family: 'Dummy', familyTestType: 'VoltageSweep' })
        expect(Family.toPair({ family: '', familyTestType: ' ' })).toBeNull()
        expect(Family.toPair({ family: null, familyTestType: null })).toBeNull()
    })

    it('shows a family as "<family> / <familyTestType>", and nothing for a test type that names no tool', () => {
        expect(Family.format(SWEEP)).toBe('Dummy / VoltageSweep')
        expect(Family.format(NO_TOOL)).toBe('')
        expect(Family.format(undefined)).toBe('')
        expect(Family.hasFamily(SWEEP)).toBe(true)
        expect(Family.hasFamily(NO_TOOL)).toBe(false)
    })

    it('has the texts of the ticket', () => {
        expect(Family.Texts.familyLabel).toBe('Family')
        expect(Family.Texts.familyTestTypeLabel).toBe('Test type in the tool')
        expect(Family.Texts.hint).toContain('for example Dummy and VoltageSweep')
    })

    it('names the empty field of a half-filled pair once the person has worked on the form, and not before', () => {
        const group = groupOf('Dummy', null)

        expect(Family.isPairGap(group.controls.familyTestType)).toBe(false)
        group.controls.family.markAsDirty()
        expect(Family.isPairGap(group.controls.familyTestType)).toBe(true)
        expect(Family.isPairGap(group.controls.family)).toBe(false)
        group.controls.familyTestType.setValue('VoltageSweep')
        expect(Family.isPairGap(group.controls.familyTestType)).toBe(false)
    })

})

describe('EpicSvtTestTypesGrid: the column Family', () => {

    const family = (): ColDef => EpicSvtTestTypesGrid.getColDefs().find((colDef) => colDef.colId === EpicSvtTestTypesGrid.ColId.family)!
    const valueOf = (data: EpicSvtTestType | undefined) => (family().valueGetter as (params: ValueGetterParams) => string)(
        { data } as ValueGetterParams,
    )

    it('comes after the DUT types', () => {
        const headers = EpicSvtTestTypesGrid.getColDefs().map((colDef) => colDef.headerName)

        expect(headers.slice(0, 4)).toEqual(['ID', 'Name', 'DUT Types', 'Family'])
    })

    it('shows "<family> / <familyTestType>", empty when not set, and survives a row without data', () => {
        expect(valueOf(SWEEP)).toBe('Dummy / VoltageSweep')
        expect(valueOf(NO_TOOL)).toBe('')
        expect(valueOf(undefined)).toBe('')
    })

})
