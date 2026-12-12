import { ProducerRecord } from 'kafkajs'
import { SvtTestProcessingAgentKafka } from 'svt-ts-types/kafka'

import { SvtTestProcessingAgentReply } from '../dispatch'

import { SvtTestProcessingAgentReplyAddress } from './svt-test-processing-agent-request-record'


/**
 * The reply record of a request, written by hand so that a NestJS `ClientKafka` takes it:
 *
 * - to the topic of `kafka_replyTopic`, to the partition of `kafka_replyPartition` when the request has it (a client
 *   sends the partition that it reads);
 * - with `kafka_correlationId` copied: the client pairs the reply with its request by it;
 * - with `kafka_nest-is-disposed` (one zero byte): the client gives the value to its caller and completes, instead of
 *   waiting for more values;
 * - the value is the envelope as JSON text, its four keys in the order `type`, `status`, `data`, `error`.
 *
 * `null` for a request without `kafka_replyTopic`: it gets no reply.
 */
export function buildReplyRecord(address: SvtTestProcessingAgentReplyAddress, reply: SvtTestProcessingAgentReply): ProducerRecord | null {
    if (!address.replyTopic) {
        return null
    }
    const headers: Record<string, Buffer | string> = {}
    if (address.correlationId !== null) {
        headers[SvtTestProcessingAgentKafka.Header.CorrelationId] = address.correlationId
    }
    headers[SvtTestProcessingAgentKafka.Header.NestIsDisposed] = Buffer.alloc(1)
    return {
        topic: address.replyTopic,
        messages: [{
            ...(address.replyPartition === null ? {} : { partition: address.replyPartition }),
            headers,
            value: serializeReply(reply),
        }],
    }
}

/** The envelope as JSON text, with its keys in the order of the contract whatever the order of the object. */
export function serializeReply(reply: SvtTestProcessingAgentReply): string {
    return JSON.stringify({
        type: reply.type,
        status: reply.status,
        data: reply.data,
        error: { code: reply.error.code, message: reply.error.message },
    })
}
