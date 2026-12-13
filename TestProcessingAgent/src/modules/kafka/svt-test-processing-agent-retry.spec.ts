// @vitest-environment node
import { errorText } from './svt-test-processing-agent-retry'


describe('errorText', () => {

    it('is the message of an Error', () => {
        expect(errorText(new Error('The DB client is not ready'))).toBe('The DB client is not ready')
    })

    it('is the message of the error of a reply that the NestJS client of the DB agent rejects with, not [object Object]', () => {
        expect(errorText({ status: 'error', message: 'Internal server error' })).toBe('Internal server error')
    })

    it('writes another object as JSON, and anything else as text', () => {
        expect(errorText({ status: 'error' })).toBe('{"status":"error"}')
        expect(errorText({ message: '  ' })).toBe('{"message":"  "}')
        const cycle: Record<string, unknown> = {}
        cycle['self'] = cycle
        expect(errorText(cycle)).toBe('[object Object]')
        expect(errorText('There is no matching message handler defined in the remote service.'))
            .toBe('There is no matching message handler defined in the remote service.')
        expect(errorText(null)).toBe('null')
        expect(errorText(undefined)).toBe('undefined')
    })

})
