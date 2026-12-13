// @vitest-environment node
import { headerText, readRequestRecord, replyAddressOf } from './svt-supervisor-request-record'


describe('headerText', () => {

    it('reads a Buffer as UTF-8 and a text as it is', () => {
        expect(headerText({ h: Buffer.from('Grüße') }, 'h')).toBe('Grüße')
        expect(headerText({ h: '42' }, 'h')).toBe('42')
    })

    it('gives null for a header without text: empty, no value, or there twice (a list)', () => {
        expect(headerText({ h: Buffer.alloc(0) }, 'h')).toBeNull()
        expect(headerText({ h: '' }, 'h')).toBeNull()
        expect(headerText({ h: null }, 'h')).toBeNull()
        expect(headerText({ h: [Buffer.from('1'), Buffer.from('2')] }, 'h')).toBeNull()
    })

    it('gives undefined when the record has no such header', () => {
        expect(headerText({}, 'h')).toBeUndefined()
        expect(headerText(undefined, 'h')).toBeUndefined()
        expect(headerText({ h: undefined }, 'h')).toBeUndefined()
        expect(headerText(Object.create({ h: '1' }) as Record<string, string>, 'h')).toBeUndefined()
    })

})

describe('replyAddressOf', () => {

    it('reads the reply topic, the partition as a number, and the correlation id', () => {
        expect(replyAddressOf({ kafka_replyTopic: 't', kafka_replyPartition: Buffer.from('2'), kafka_correlationId: 'c' }))
            .toEqual({ replyTopic: 't', replyPartition: 2, correlationId: 'c' })
    })

    it('gives no partition for a value that is no partition number', () => {
        for (const value of ['-1', '1.5', 'x', '', '12345678901']) {
            expect(replyAddressOf({ kafka_replyTopic: 't', kafka_replyPartition: value }).replyPartition, value).toBeNull()
        }
    })

})

describe('readRequestRecord', () => {

    it('reads the type, the data, the user and the time stamp', () => {
        const result = readRequestRecord({
            value: Buffer.from(JSON.stringify({ type: 'GetState', data: {} })),
            headers: { svt_userId: Buffer.from('12'), kafka_replyTopic: 't' },
            timestamp: '1700000000000',
        })

        expect(result).toEqual({
            request: {
                type: 'GetState',
                data: {},
                userId: '12',
                timestampMs: 1700000000000,
                replyTopic: 't',
                replyPartition: null,
                correlationId: null,
            },
        })
    })

    it('reads a request that has no data.testSetupId: a request names no setup', () => {
        const read = (value: unknown) => readRequestRecord({ value: Buffer.from(JSON.stringify(value)), timestamp: '0' })

        expect(read({ type: 'GetState', data: {} })).toMatchObject({ request: { type: 'GetState', data: {} } })
        expect(read({ type: 'RunTests', data: { testIds: [1, 2] } })).toMatchObject({ request: { data: { testIds: [1, 2] } } })
        expect(read({ type: 'GetState', data: { testSetupId: 7 } })).toMatchObject({ request: { data: { testSetupId: 7 } } })
    })

    it('takes data as it is, also when it is no object or missing: the dispatcher refuses it', () => {
        const read = (value: unknown) => readRequestRecord({ value: Buffer.from(JSON.stringify(value)), timestamp: '0' })

        expect(read({ type: 'GetState' })).toMatchObject({ request: { type: 'GetState', data: undefined } })
        expect(read({ type: 'GetState', data: [] })).toMatchObject({ request: { data: [] } })
        expect(read({ type: 'GetState', data: 'x' })).toMatchObject({ request: { data: 'x' } })
        expect(read({ type: 'GetState', data: null })).toMatchObject({ request: { data: null } })
    })

    it('says why a record is no request, without its value, and keeps its correlation id for the log', () => {
        const read = (value: unknown) => readRequestRecord({
            value: Buffer.from(JSON.stringify(value)),
            headers: { kafka_correlationId: 'c-1' },
            timestamp: '0',
        })
        expect(read([1])).toEqual({ unreadable: 'the value has no text "type"', correlationId: 'c-1' })
        expect(read('GetState')).toEqual({ unreadable: 'the value has no text "type"', correlationId: 'c-1' })
        expect(read({ type: '', data: {} })).toMatchObject({ unreadable: 'the value has no text "type"' })
        expect(read({ type: 7, data: {} })).toMatchObject({ unreadable: 'the value has no text "type"' })
        expect(read({ data: {} })).toMatchObject({ unreadable: 'the value has no text "type"' })
        expect(readRequestRecord({ value: null, timestamp: '0' })).toEqual({ unreadable: 'the record has no value', correlationId: null })
        expect(readRequestRecord({ value: Buffer.from('{'), timestamp: '0' }))
            .toEqual({ unreadable: 'the value is not JSON', correlationId: null })
    })

    it('gives no time stamp for one that is not a number', () => {
        const read = readRequestRecord({ value: Buffer.from('{"type":"GetState","data":{}}'), timestamp: 'x' })
        expect(read).toMatchObject({ request: { timestampMs: null } })
    })

})
