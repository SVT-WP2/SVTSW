// @vitest-environment node
import { plainToInstance } from 'class-transformer'
import { validateSync } from 'class-validator'

import { EpicSvtTestQueueGetAllParamsDto } from './epic-svt-test-queue-get-all-params.dto'


/** The query as the global `ValidationPipe` of the BFF builds it (`transform`, `enableImplicitConversion`). */
function toDto(query: Record<string, unknown>): EpicSvtTestQueueGetAllParamsDto {
    return plainToInstance(EpicSvtTestQueueGetAllParamsDto, query, { enableImplicitConversion: true })
}

/** The texts of the violations, as the `ValidationPipe` answers them (`whitelist: true`). */
function violations(query: Record<string, unknown>): string[] {
    return validateSync(toDto(query), { whitelist: true }).flatMap((error) => Object.values(error.constraints ?? {}))
}

describe('EpicSvtTestQueueGetAllParamsDto (the query of GET /api/svt-tests/queue)', () => {

    it('takes nothing: every setup, the first 40 waiting tests', () => {
        expect(violations({})).toEqual([])
        expect({ ...toDto({}) }).toEqual({ limit: 40, offset: 0 })
    })

    it('reads testSetupIds as the UI sends them: one, repeated, comma-separated', () => {
        expect(toDto({ testSetupIds: '2' }).testSetupIds).toEqual([2])
        expect(toDto({ testSetupIds: ['1', '2'] }).testSetupIds).toEqual([1, 2])
        expect(toDto({ testSetupIds: '1,2' }).testSetupIds).toEqual([1, 2])
        expect(violations({ testSetupIds: ['1', '2'] })).toEqual([])
    })

    it('refuses a setup id that is no integer, below 1 or above the largest id of the database', () => {
        expect(violations({ testSetupIds: 'one' })).toContain('each value in testSetupIds must be an integer number')
        expect(violations({ testSetupIds: '1.5' })).toContain('each value in testSetupIds must be an integer number')
        expect(violations({ testSetupIds: '0' })).toContain('each value in testSetupIds must not be less than 1')
        expect(violations({ testSetupIds: '2147483648' }))
            .toContain('each value in testSetupIds must not be greater than 2147483647')
        expect(violations({ testSetupIds: '2147483647' })).toEqual([])
    })

    it('takes limit and offset as the list of the tests does: numbers, a limit up to 10 000', () => {
        // the implicit conversion of the BFF turns '50' into 50 (the metadata of the types, which Vitest does not emit)
        expect({ ...toDto({ limit: 50, offset: 50 }) }).toEqual({ limit: 50, offset: 50 })
        expect(violations({ limit: 10000, offset: 0 })).toEqual([])
        expect(violations({ limit: 10001 })).toEqual(['limit must not be greater than 10000'])
        expect(violations({ limit: Number('many') })).toContain('limit must be a number conforming to the specified constraints')
        expect(violations({ offset: Number('first') })).toContain('offset must be a number conforming to the specified constraints')
    })

})
