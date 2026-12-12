import { EpicWpProjectCreateRequest, EpicWpProjectUpdateRequest } from 'svt-ts-types'

import { SvtDbAgentNextRequestError, validateRequestData } from '../../dispatch'

import { SvtDbAgentNextWpProjectCreateDto, SvtDbAgentNextWpProjectUpdateDto } from './svt-db-agent-next-wp-projects.dtos'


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
    alignmentDie: '2,2',
    homeDie: '5,2',
    alignmentProjectName: 'Align_Project_A',
    local2GlobalMap: '[]',
}

/** The text of the `BadRequest`, or `undefined` when the value passes. */
function refusal(run: () => unknown): string | undefined {
    try {
        run()
        return undefined
    }
    catch (error) {
        expect(error).toBeInstanceOf(SvtDbAgentNextRequestError)
        return (error as Error).message
    }
}

describe('SvtDbAgentNextWpProjectCreateDto', () => {

    const validate = (create: Record<string, unknown>) => validateRequestData(SvtDbAgentNextWpProjectCreateDto, create, 'data.create')

    it('takes alignmentProjectName absent, null, empty or blank as not set (null after the transform)', () => {
        expect(validate(CREATE).alignmentProjectName ?? null).toBeNull()
        for (const value of [null, '', '   ']) {
            expect(validate({ ...CREATE, alignmentProjectName: value }).alignmentProjectName, JSON.stringify(value)).toBeNull()
        }
    })

    it('trims alignmentProjectName and takes 1 to 100 characters', () => {
        expect(validate({ ...CREATE, alignmentProjectName: '  Align_A  ' }).alignmentProjectName).toBe('Align_A')
        expect(validate({ ...CREATE, alignmentProjectName: 'x'.repeat(100) }).alignmentProjectName).toHaveLength(100)
        expect(refusal(() => validate({ ...CREATE, alignmentProjectName: 'x'.repeat(101) })))
            .toBe('data.create: alignmentProjectName must be 1 to 100 characters long')
        expect(refusal(() => validate({ ...CREATE, alignmentProjectName: 7 }))).toContain('alignmentProjectName must be a string')
    })

    it('leaves the die to the handler: the DTO checks that it is a text', () => {
        expect(validate({ ...CREATE, alignmentDie: '1.1' }).alignmentDie).toBe('1.1')
        expect(refusal(() => validate({ ...CREATE, alignmentDie: 1 }))).toContain('alignmentDie must be a string')
    })

})

describe('SvtDbAgentNextWpProjectUpdateDto', () => {

    const validate = (update: Record<string, unknown>) => validateRequestData(SvtDbAgentNextWpProjectUpdateDto, update, 'data.update')

    it('takes the seven keys, alignmentProjectName trimmed or null', () => {
        expect({ ...validate(UPDATE) }).toEqual(UPDATE)
        expect(validate({ ...UPDATE, alignmentProjectName: ' Align_B ' }).alignmentProjectName).toBe('Align_B')
        expect(validate({ ...UPDATE, alignmentProjectName: null }).alignmentProjectName).toBeNull()
    })

    it('requires every key, alignmentProjectName too (null is a value, an absent key is not)', () => {
        for (const key of Object.keys(UPDATE)) {
            const update: Record<string, unknown> = { ...UPDATE }
            delete update[key]
            expect(refusal(() => validate(update)), key).toContain(`${key} must be`)
        }
    })

    it('refuses an empty, a blank or a too long alignmentProjectName', () => {
        for (const value of ['', '   ', 'x'.repeat(101)]) {
            expect(refusal(() => validate({ ...UPDATE, alignmentProjectName: value })), JSON.stringify(value))
                .toBe('data.update: alignmentProjectName must be 1 to 100 characters long')
        }
    })

    it('refuses any other key: the machine and the wafer type cannot change', () => {
        expect(refusal(() => validate({ ...UPDATE, wpMachineId: 2 }))).toBe('data.update: property wpMachineId should not exist')
        expect(refusal(() => validate({ ...UPDATE, waferTypeId: 2 }))).toBe('data.update: property waferTypeId should not exist')
    })

})
