// @vitest-environment node
import { plainToInstance } from 'class-transformer'
import { validateSync } from 'class-validator'
import { EpicWpProjectCreateRequest, EpicWpProjectUpdateRequest } from 'svt-ts-types'

import { EpicWpProjectCreateDto } from './epic-wp-project-create.dto'
import { EpicWpProjectUpdateDto } from './epic-wp-project-update.dto'


const CREATE: EpicWpProjectCreateRequest = {
    wpMachineId: 1,
    waferTypeId: 1,
    name: 'NKF7_Test_E',
    asicFamilyType: 'NKF7',
    orientation: 'East',
    alignmentDie: '2,2',
    homeDie: '5,2',
    local2GlobalMap: '[]',
}

const UPDATE: EpicWpProjectUpdateRequest = {
    name: 'NKF7_Test_E',
    asicFamilyType: 'NKF7',
    orientation: 'East',
    alignmentDie: '-1,1',
    homeDie: '5,2',
    alignmentProjectName: 'Align_Project_A',
    local2GlobalMap: '[]',
}

const DIE_TEXT = 'alignmentDie must be two integers "col,row", for example "-1,1"'

/** The texts of the violations, as the `ValidationPipe` of the BFF (`whitelist: true`) answers them. */
function violations<T extends object>(dto: new () => T, body: object): string[] {
    const errors = validateSync(plainToInstance(dto, body), { whitelist: true })
    return errors.flatMap((error) => Object.values(error.constraints ?? {}))
}

describe('EpicWpProjectCreateDto', () => {

    it('takes a project without alignmentProjectName, with null and with a text', () => {
        expect(violations(EpicWpProjectCreateDto, CREATE)).toEqual([])
        expect(violations(EpicWpProjectCreateDto, { ...CREATE, alignmentProjectName: null })).toEqual([])
        expect(violations(EpicWpProjectCreateDto, { ...CREATE, alignmentProjectName: 'Align_Project_A' })).toEqual([])
        expect(violations(EpicWpProjectCreateDto, { ...CREATE, alignmentProjectName: 7 }))
            .toEqual(['alignmentProjectName must be a string'])
    })

    it('checks alignmentDie with the pattern of svt-ts-types', () => {
        for (const alignmentDie of ['-1,1', '12, -3', ' 0,0 ']) {
            expect(violations(EpicWpProjectCreateDto, { ...CREATE, alignmentDie }), alignmentDie).toEqual([])
        }
        for (const alignmentDie of ['1.1', '1;1', '1,', 'a,b', '']) {
            expect(violations(EpicWpProjectCreateDto, { ...CREATE, alignmentDie }), alignmentDie).toEqual([DIE_TEXT])
        }
    })

})

describe('EpicWpProjectUpdateDto', () => {

    it('takes the seven members, alignmentProjectName as a text or null', () => {
        expect(violations(EpicWpProjectUpdateDto, UPDATE)).toEqual([])
        expect(violations(EpicWpProjectUpdateDto, { ...UPDATE, alignmentProjectName: null })).toEqual([])
    })

    it('requires every member, alignmentProjectName too', () => {
        for (const key of Object.keys(UPDATE)) {
            const body: Record<string, unknown> = { ...UPDATE }
            delete body[key]
            expect(violations(EpicWpProjectUpdateDto, body).join('; '), key).toContain(`${key} must be`)
        }
    })

    it('checks alignmentDie with the pattern of svt-ts-types', () => {
        expect(violations(EpicWpProjectUpdateDto, { ...UPDATE, alignmentDie: '1.1' })).toEqual([DIE_TEXT])
        expect(violations(EpicWpProjectUpdateDto, { ...UPDATE, alignmentDie: '12, -3' })).toEqual([])
    })

    it('drops wpMachineId and waferTypeId: the machine and the wafer type cannot change', () => {
        const dto = plainToInstance(EpicWpProjectUpdateDto, { ...UPDATE, wpMachineId: 2, waferTypeId: 2 })

        expect(validateSync(dto, { whitelist: true })).toEqual([])
        expect(dto).not.toHaveProperty('wpMachineId')
        expect(dto).not.toHaveProperty('waferTypeId')
    })

})
