// @vitest-environment node
import { plainToInstance } from 'class-transformer'
import { validateSync } from 'class-validator'

import {
    EpicWpAgentAlignLoadedWaferRequestDto,
    EpicWpAgentConnectRequestDto,
    EpicWpAgentFunctionRequestDto,
    EpicWpAgentMoveToDieRequestDto,
} from './epic-wp-agent-function-request.dto'


/** The texts of the violations, as the global `ValidationPipe` of the BFF answers them (`whitelist`, `transform`). */
function violations<T extends object>(dto: new () => T, body: object): string[] {
    const instance = plainToInstance(dto, body, { enableImplicitConversion: true })
    const errors = validateSync(instance, { whitelist: true })
    return errors.flatMap((error) => Object.values(error.constraints ?? {}))
}

/** What the pipe leaves of a body: the members of the DTO that the body has. */
function kept<T extends object>(dto: new () => T, body: object): object {
    const instance = plainToInstance(dto, body, { enableImplicitConversion: true })
    validateSync(instance, { whitelist: true })
    return { ...instance }
}

const REQUEST_ID = 'requestId must be 1 to 64 characters, each one of A-Z, a-z, 0-9, ".", "_" or "-" (a UUID fits)'

describe('the bodies of the routes of the functions (#463)', () => {

    it('every function: an optional requestId by its rule; a sessionId is dropped (the page is a manual client)', () => {
        expect(violations(EpicWpAgentFunctionRequestDto, {})).toEqual([])
        expect(violations(EpicWpAgentFunctionRequestDto, { requestId: 'r-1.a_B' })).toEqual([])
        expect(violations(EpicWpAgentFunctionRequestDto, { requestId: 'a request' })).toEqual([REQUEST_ID])
        expect(violations(EpicWpAgentFunctionRequestDto, { requestId: 5 })).toContain('requestId must be a string')
        expect(kept(EpicWpAgentFunctionRequestDto, { requestId: 'r-1', sessionId: 3 })).toEqual({ requestId: 'r-1' })
    })

    it('Connect: force a boolean when it is there; not null, not a text', () => {
        expect(violations(EpicWpAgentConnectRequestDto, {})).toEqual([])
        expect(violations(EpicWpAgentConnectRequestDto, { force: true })).toEqual([])
        expect(violations(EpicWpAgentConnectRequestDto, { force: null })).toEqual(['force must be a boolean value'])
        expect(violations(EpicWpAgentConnectRequestDto, { force: 'true' })).toEqual(['force must be a boolean value'])
    })

    it('AlignLoadedWafer: wpProjectId an integer, required (the agent checks its value)', () => {
        expect(violations(EpicWpAgentAlignLoadedWaferRequestDto, { wpProjectId: 2 })).toEqual([])
        expect(violations(EpicWpAgentAlignLoadedWaferRequestDto, { wpProjectId: -2 })).toEqual([])
        for (const body of [{}, { wpProjectId: null }, { wpProjectId: '2' }, { wpProjectId: 1.5 }]) {
            expect(violations(EpicWpAgentAlignLoadedWaferRequestDto, body), JSON.stringify(body))
                .toEqual(['wpProjectId must be an integer number'])
        }
    })

    it('MoveToDie: col and row integers, label a text, each when it is there and never null; the agent checks the rest', () => {
        expect(violations(EpicWpAgentMoveToDieRequestDto, { col: -1, row: 1 })).toEqual([])
        expect(violations(EpicWpAgentMoveToDieRequestDto, { label: 'A1' })).toEqual([])
        // Both, or none: the shape is right; the agent answers `MoveToDie takes col and row, or a label`.
        expect(violations(EpicWpAgentMoveToDieRequestDto, { col: 1, row: 1, label: 'A1' })).toEqual([])
        expect(violations(EpicWpAgentMoveToDieRequestDto, {})).toEqual([])
        expect(violations(EpicWpAgentMoveToDieRequestDto, { col: null, row: 1 })).toEqual(['col must be an integer number'])
        expect(violations(EpicWpAgentMoveToDieRequestDto, { col: 1, row: '1' })).toEqual(['row must be an integer number'])
        expect(violations(EpicWpAgentMoveToDieRequestDto, { label: null })).toEqual(['label must be a string'])
        expect(violations(EpicWpAgentMoveToDieRequestDto, { label: 5 })).toEqual(['label must be a string'])
    })

})
