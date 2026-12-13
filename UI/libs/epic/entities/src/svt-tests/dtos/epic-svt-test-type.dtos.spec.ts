// @vitest-environment node
import { instanceToPlain, plainToInstance } from 'class-transformer'
import { validateSync } from 'class-validator'
import { EpicSvtTestTypeCreateRequest } from 'svt-ts-types'

import { EpicSvtTestTypeCreateDto } from './epic-svt-test-type-create.dto'
import { EpicSvtTestTypeUpdateDto } from './epic-svt-test-type-update.dto'


const CREATE: EpicSvtTestTypeCreateRequest = {
    name: 'Dummy voltage sweep',
    dutTypes: ['MOSAIX'],
    testTypeConfig: { name: 'Sweep 10 to 100 V', configBody: '{}', note: null },
}

/** The DTO as the global `ValidationPipe` of the BFF builds it (`transform`, `enableImplicitConversion`). */
function toDto<T extends object>(dto: new () => T, body: object): T {
    return plainToInstance(dto, body, { enableImplicitConversion: true })
}

/** The texts of the violations, as the `ValidationPipe` answers them (`whitelist: true`). */
function violations<T extends object>(dto: new () => T, body: object): string[] {
    const errors = validateSync(toDto(dto, body), { whitelist: true })
    return errors.flatMap((error) => [
        ...Object.values(error.constraints ?? {}),
        ...(error.children ?? []).flatMap((child) => Object.values(child.constraints ?? {})),
    ])
}

/** What the route passes on to the DB agent: the JSON of the DTO. */
function passedOn<T extends object>(dto: new () => T, body: object): object {
    return JSON.parse(JSON.stringify(instanceToPlain(toDto(dto, body))))
}

describe('EpicSvtTestTypeCreateDto', () => {

    it('takes a test type without a family, with two nulls and with two texts', () => {
        expect(violations(EpicSvtTestTypeCreateDto, CREATE)).toEqual([])
        expect(violations(EpicSvtTestTypeCreateDto, { ...CREATE, family: null, familyTestType: null })).toEqual([])
        expect(violations(EpicSvtTestTypeCreateDto, { ...CREATE, family: 'Dummy', familyTestType: 'VoltageSweep' })).toEqual([])
    })

    it('passes the two texts on as they came, and leaves them out when they did not come', () => {
        expect(passedOn(EpicSvtTestTypeCreateDto, { ...CREATE, family: 'Dummy', familyTestType: 'VoltageSweep' }))
            .toMatchObject({ family: 'Dummy', familyTestType: 'VoltageSweep' })
        expect(Object.keys(passedOn(EpicSvtTestTypeCreateDto, CREATE))).toEqual(['name', 'dutTypes', 'testTypeConfig'])
    })

    it('takes 1 to 100 characters, and no other type: a number stays a number', () => {
        expect(violations(EpicSvtTestTypeCreateDto, { ...CREATE, family: 'x'.repeat(100), familyTestType: 'y' })).toEqual([])
        expect(violations(EpicSvtTestTypeCreateDto, { ...CREATE, family: 'x'.repeat(101), familyTestType: '' })).toEqual([
            'family must be 1 to 100 characters long',
            'familyTestType must be 1 to 100 characters long',
        ])
        expect(violations(EpicSvtTestTypeCreateDto, { ...CREATE, family: 5, familyTestType: 'VoltageSweep' }))
            .toContain('family must be a string')
    })

    it('leaves the check that the two come together to the DB agent', () => {
        expect(violations(EpicSvtTestTypeCreateDto, { ...CREATE, family: 'Dummy' })).toEqual([])
    })

})

describe('EpicSvtTestTypeUpdateDto', () => {

    it('takes the old form, the family alone, both, and two nulls', () => {
        expect(violations(EpicSvtTestTypeUpdateDto, { dutTypes: ['MOSAIX'] })).toEqual([])
        expect(violations(EpicSvtTestTypeUpdateDto, { family: 'Dummy', familyTestType: 'SelfCheck' })).toEqual([])
        expect(violations(EpicSvtTestTypeUpdateDto, { dutTypes: [], family: 'Dummy', familyTestType: 'SelfCheck' })).toEqual([])
        expect(violations(EpicSvtTestTypeUpdateDto, { family: null, familyTestType: null })).toEqual([])
    })

    it('passes on what it got: the two nulls, and no key it did not get', () => {
        expect(passedOn(EpicSvtTestTypeUpdateDto, { family: null, familyTestType: null })).toEqual({ family: null, familyTestType: null })
        expect(passedOn(EpicSvtTestTypeUpdateDto, { family: 'Dummy', familyTestType: 'SelfCheck' }))
            .toEqual({ family: 'Dummy', familyTestType: 'SelfCheck' })
        expect(passedOn(EpicSvtTestTypeUpdateDto, { dutTypes: ['MOSAIX'] })).toEqual({ dutTypes: ['MOSAIX'] })
    })

    it('checks the types and the length', () => {
        expect(violations(EpicSvtTestTypeUpdateDto, { dutTypes: 'MOSAIX' })).toEqual(['dutTypes must be an array'])
        expect(violations(EpicSvtTestTypeUpdateDto, { family: '', familyTestType: 'z'.repeat(101) })).toEqual([
            'family must be 1 to 100 characters long',
            'familyTestType must be 1 to 100 characters long',
        ])
        expect(violations(EpicSvtTestTypeUpdateDto, { family: true, familyTestType: 'SelfCheck' })).toContain('family must be a string')
    })

})
