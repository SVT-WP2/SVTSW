// @vitest-environment node
import { headerText, namesMachine, readRequestRecord, replyAddressOf } from './svt-wp-agent-next-request-record'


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

    it('reads the type, the data, the machine name, the user and the time stamp', () => {
        const result = readRequestRecord({
            value: Buffer.from(JSON.stringify({ type: 'GetState', data: { wpMachineName: 'WPSIM' } })),
            headers: { svt_userId: Buffer.from('12'), kafka_replyTopic: 't' },
            timestamp: '1700000000000',
        })

        expect(result).toEqual({
            request: {
                type: 'GetState',
                data: { wpMachineName: 'WPSIM' },
                wpMachineName: 'WPSIM',
                userId: '12',
                timestampMs: 1700000000000,
                replyTopic: 't',
                replyPartition: null,
                correlationId: null,
            },
        })
    })

    it('says why a record is no request, without its value', () => {
        const read = (value: unknown) => readRequestRecord({ value: Buffer.from(JSON.stringify(value)), timestamp: '0' })
        expect(read([1])).toEqual({ unreadable: 'the value has no text "type"', correlationId: null })
        expect(read({ type: '', data: { wpMachineName: 'x' } })).toMatchObject({ unreadable: 'the value has no text "type"' })
        expect(read({ type: 'GetState', data: [] })).toMatchObject({ unreadable: 'the value has no text "data.wpMachineName"' })
    })

})

describe('namesMachine', () => {

    it('compares trimmed and without case', () => {
        expect(namesMachine(' wpsim ', 'WPSIM')).toBe(true)
        expect(namesMachine('WPSIM2', 'WPSIM')).toBe(false)
        expect(namesMachine('', 'WPSIM')).toBe(false)
    })

})
