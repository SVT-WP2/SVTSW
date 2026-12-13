import { SvtKafkaHeader, SvtTestProcessingAgentKafka } from 'svt-ts-types/kafka'


/** A header value as kafkajs gives it: a `Buffer`, a text, a list when the record has the header twice, or nothing. */
export type SvtTestProcessingAgentRawHeader = Buffer | string | (Buffer | string)[] | null | undefined

/** The headers of a record as kafkajs gives them. */
export type SvtTestProcessingAgentRawHeaders = Record<string, SvtTestProcessingAgentRawHeader> | undefined

/** The part of a kafkajs record that the agent reads. */
export type SvtTestProcessingAgentRawRecord = {
    value: Buffer | null
    headers?: SvtTestProcessingAgentRawHeaders
    /** Milliseconds since the epoch, as a text: with `LogAppendTime`, the broker's time of writing. */
    timestamp: string
}

/** What the agent needs to answer a request: where the reply goes. */
export type SvtTestProcessingAgentReplyAddress = {
    /** `kafka_replyTopic`; `null`: the request gets no reply. */
    replyTopic: string | null
    /** `kafka_replyPartition` as a number, or `null` when it is not there or not a partition number. */
    replyPartition: number | null
    /** `kafka_correlationId`, or `null`. */
    correlationId: string | null
}

/** A record that names a test setup: its type, its data, the user header and where its reply goes. */
export type SvtTestProcessingAgentRequestRecord = SvtTestProcessingAgentReplyAddress & {
    type: string
    data: Record<string, unknown>
    /** `data.testSetupId`: an integer from 1 to 2147483647. */
    testSetupId: number
    /** The header `svt_userId`: its text, `null` (there without text) or `undefined` (not there). */
    userId: string | null | undefined
    /** The time stamp of the record in milliseconds, or `null` when it cannot be read. */
    timestampMs: number | null
}

/** The result of reading a record: a request, or the reason why it cannot be read. */
export type SvtTestProcessingAgentReadResult =
    | { request: SvtTestProcessingAgentRequestRecord }
    | { unreadable: string; correlationId: string | null }

/**
 * The text of one header: the UTF-8 text of a `Buffer`, a text as it is. `null` for a header that is there without text
 * (an empty value, no value, or a list because the record has the header twice); `undefined` when the record has no
 * such header. It never throws.
 */
export function headerText(headers: SvtTestProcessingAgentRawHeaders, name: string): string | null | undefined {
    if (!headers || !Object.prototype.hasOwnProperty.call(headers, name)) {
        return undefined
    }
    const raw = headers[name]
    if (raw === undefined) {
        return undefined
    }
    let text: string | null = null
    if (typeof raw === 'string') {
        text = raw
    }
    else if (Buffer.isBuffer(raw)) {
        text = raw.toString('utf8')
    }
    return text === '' ? null : text
}

/** The reply address of a record: never throws, whatever its headers hold. */
export function replyAddressOf(headers: SvtTestProcessingAgentRawHeaders): SvtTestProcessingAgentReplyAddress {
    const partition = headerText(headers, SvtTestProcessingAgentKafka.Header.ReplyPartition)
    return {
        replyTopic: headerText(headers, SvtTestProcessingAgentKafka.Header.ReplyTopic) ?? null,
        replyPartition: partition && /^[0-9]{1,9}$/.test(partition) ? Number(partition) : null,
        correlationId: headerText(headers, SvtTestProcessingAgentKafka.Header.CorrelationId) ?? null,
    }
}

/**
 * Reads a record of the request topic. It is a request when its value is JSON with a text `type` and a
 * `data.testSetupId` that is the id of a test setup: a JSON number that is an integer from 1 to 2147483647. Anything else
 * cannot be read (also a text, a zero, a negative number or a fraction), and the reason says why (without the value). It
 * never throws.
 */
export function readRequestRecord(record: SvtTestProcessingAgentRawRecord): SvtTestProcessingAgentReadResult {
    const address = replyAddressOf(record.headers)
    const unreadable = (reason: string): SvtTestProcessingAgentReadResult => ({ unreadable: reason, correlationId: address.correlationId })
    if (!record.value) {
        return unreadable('the record has no value')
    }
    let body: unknown
    try {
        body = JSON.parse(record.value.toString('utf8'))
    }
    catch {
        return unreadable('the value is not JSON')
    }
    if (!isRecord(body) || typeof body['type'] !== 'string' || body['type'] === '') {
        return unreadable('the value has no text "type"')
    }
    const data = body['data']
    if (!isRecord(data) || !isSetupId(data['testSetupId'])) {
        return unreadable('the value has no "data.testSetupId" that is an integer from 1 to 2147483647')
    }
    const timestampMs = Number(record.timestamp)
    return {
        request: {
            ...address,
            type: body['type'],
            data,
            testSetupId: data['testSetupId'],
            userId: headerText(record.headers, SvtKafkaHeader.UserId),
            timestampMs: Number.isFinite(timestampMs) ? timestampMs : null,
        },
    }
}

/** The id of a test setup on the wire: a JSON number that is an integer from 1 to 2147483647. */
function isSetupId(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= SvtTestProcessingAgentKafka.MAX_ID
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}
