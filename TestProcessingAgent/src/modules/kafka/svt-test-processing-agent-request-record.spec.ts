// @vitest-environment node
import { headerText, readRequestRecord, replyAddressOf } from './svt-test-processing-agent-request-record'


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

    it('reads the type, the data, the setup id, the user and the time stamp', () => {
        const result = readRequestRecord({
            value: Buffer.from(JSON.stringify({ type: 'GetState', data: { testSetupId: 7 } })),
            headers: { svt_userId: Buffer.from('12'), kafka_replyTopic: 't' },
            timestamp: '1700000000000',
        })

        expect(result).toEqual({
            request: {
                type: 'GetState',
                data: { testSetupId: 7 },
                testSetupId: 7,
                userId: '12',
                timestampMs: 1700000000000,
                replyTopic: 't',
                replyPartition: null,
                correlationId: null,
            },
        })
    })

    it('takes the setup ids 1 and 2147483647, and a number written as 7.0 (JSON has one kind of number)', () => {
        const read = (text: string) => readRequestRecord({ value: Buffer.from(text), timestamp: '0' })
        expect(read('{"type":"GetState","data":{"testSetupId":1}}')).toMatchObject({ request: { testSetupId: 1 } })
        expect(read('{"type":"GetState","data":{"testSetupId":2147483647}}')).toMatchObject({ request: { testSetupId: 2147483647 } })
        expect(read('{"type":"GetState","data":{"testSetupId":7.0}}')).toMatchObject({ request: { testSetupId: 7 } })
    })

    it('says why a record is no request, without its value, and keeps its correlation id for the log', () => {
        const read = (value: unknown) => readRequestRecord({
            value: Buffer.from(JSON.stringify(value)),
            headers: { kafka_correlationId: 'c-1' },
            timestamp: '0',
        })
        const noSetup = { unreadable: 'the value has no "data.testSetupId" that is an integer from 1 to 2147483647', correlationId: 'c-1' }
        expect(read([1])).toEqual({ unreadable: 'the value has no text "type"', correlationId: 'c-1' })
        expect(read({ type: '', data: { testSetupId: 7 } })).toMatchObject({ unreadable: 'the value has no text "type"' })
        expect(read({ type: 7, data: { testSetupId: 7 } })).toMatchObject({ unreadable: 'the value has no text "type"' })
        expect(read({ type: 'GetState', data: [] })).toEqual(noSetup)
        expect(read({ type: 'GetState' })).toEqual(noSetup)
        for (const testSetupId of ['7', 0, -1, 1.5, 2147483648, null, true, [7], { id: 7 }]) {
            expect(read({ type: 'GetState', data: { testSetupId } }), JSON.stringify(testSetupId)).toEqual(noSetup)
        }
        expect(read({ type: 'GetState', data: { wpMachineName: 'WPSIM' } })).toEqual(noSetup)
        expect(readRequestRecord({ value: null, timestamp: '0' })).toEqual({ unreadable: 'the record has no value', correlationId: null })
        expect(readRequestRecord({ value: Buffer.from('{'), timestamp: '0' }))
            .toEqual({ unreadable: 'the value is not JSON', correlationId: null })
    })

    it('gives no time stamp for one that is not a number', () => {
        const read = readRequestRecord({ value: Buffer.from('{"type":"GetState","data":{"testSetupId":7}}'), timestamp: 'x' })
        expect(read).toMatchObject({ request: { timestampMs: null } })
    })

})
