// @vitest-environment node
import { EPIC_TEST_PROCESSING_REPLY_CODE, EpicTestProcessingReplyStatus } from 'svt-ts-types'

import { failureReply, successReply, SvtTestProcessingAgentReply } from '../dispatch'

import { buildReplyRecord, serializeReply } from './svt-test-processing-agent-reply-writer'


describe('buildReplyRecord', () => {

    const address = { replyTopic: 'svt.test-processing-agent.request.reply', replyPartition: 3, correlationId: 'c-1' }

    it('writes one record to the reply topic and partition, with the correlation id and the disposed header', () => {
        const record = buildReplyRecord(address, successReply('GetStateReply', { state: { seq: 1 } }))

        expect(record).toEqual({
            topic: 'svt.test-processing-agent.request.reply',
            messages: [{
                partition: 3,
                headers: { kafka_correlationId: 'c-1', 'kafka_nest-is-disposed': Buffer.alloc(1) },
                value: '{"type":"GetStateReply","status":"Success","data":{"state":{"seq":1}},"error":{"code":0,"message":""}}',
            }],
        })
    })

    it('leaves the partition to the producer when the request named none, and copies no correlation id it has not got', () => {
        const record = buildReplyRecord({ ...address, replyPartition: null, correlationId: null }, successReply('GetStateReply', {}))

        expect(record?.messages[0]).not.toHaveProperty('partition')
        expect(record?.messages[0].headers).toEqual({ 'kafka_nest-is-disposed': Buffer.alloc(1) })
    })

    it('writes nothing for a request without kafka_replyTopic', () => {
        expect(buildReplyRecord({ ...address, replyTopic: null }, successReply('GetStateReply', {}))).toBeNull()
    })

})

describe('serializeReply', () => {

    it('writes the four keys in the order type, status, data, error, whatever the order of the object', () => {
        const scrambled = { error: { message: 'm', code: 409 }, data: null, status: 'Conflict', type: 'XReply' }

        expect(serializeReply(scrambled as unknown as SvtTestProcessingAgentReply))
            .toBe('{"type":"XReply","status":"Conflict","data":null,"error":{"code":409,"message":"m"}}')
    })

    it('gives each status its code, and data null for every failure', () => {
        const codes = Object.values(EpicTestProcessingReplyStatus).map((status) => {
            const reply = status === EpicTestProcessingReplyStatus.Success
                ? successReply('XReply', {})
                : failureReply('XReply', status, 'why')
            const parsed = JSON.parse(serializeReply(reply)) as SvtTestProcessingAgentReply
            return [status, parsed.error.code, parsed.data === null]
        })

        expect(codes).toEqual([
            ['Success', 0, false],
            ['BadRequest', 400, true],
            ['Unauthorized', 401, true],
            ['Forbidden', 403, true],
            ['NotFound', 404, true],
            ['Conflict', 409, true],
            ['Locked', 423, true],
            ['UnexpectedError', 500, true],
            ['Unavailable', 503, true],
        ])
        expect(Object.keys(EPIC_TEST_PROCESSING_REPLY_CODE)).toHaveLength(9)
    })

})
