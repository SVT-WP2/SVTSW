import { SvtKafkaHeader, SvtWpAgentNextKafka } from 'svt-ts-types/kafka'


/** A header value as kafkajs gives it: a `Buffer`, a text, a list when the record has the header twice, or nothing. */
export type SvtWpAgentNextRawHeader = Buffer | string | (Buffer | string)[] | null | undefined

/** The headers of a record as kafkajs gives them. */
export type SvtWpAgentNextRawHeaders = Record<string, SvtWpAgentNextRawHeader> | undefined

/** The part of a kafkajs record that the agent reads. */
export type SvtWpAgentNextRawRecord = {
    value: Buffer | null
    headers?: SvtWpAgentNextRawHeaders
    /** Milliseconds since the epoch, as a text: with `LogAppendTime`, the broker's time of writing. */
    timestamp: string
}

/** What the agent needs to answer a request: where the reply goes. */
export type SvtWpAgentNextReplyAddress = {
    /** `kafka_replyTopic`; `null`: the request gets no reply. */
    replyTopic: string | null
    /** `kafka_replyPartition` as a number, or `null` when it is not there or not a partition number. */
    replyPartition: number | null
    /** `kafka_correlationId`, or `null`. */
    correlationId: string | null
}

/** A record that names a machine: its type, its data, the user header and where its reply goes. */
export type SvtWpAgentNextRequestRecord = SvtWpAgentNextReplyAddress & {
    type: string
    data: Record<string, unknown>
    /** `data.wpMachineName` as it came. */
    wpMachineName: string
    /** The header `svt_userId`: its text, `null` (there without text) or `undefined` (not there). */
    userId: string | null | undefined
    /** The time stamp of the record in milliseconds, or `null` when it cannot be read. */
    timestampMs: number | null
}

/** The result of reading a record: a request, or the reason why it cannot be read. */
export type SvtWpAgentNextReadResult =
    | { request: SvtWpAgentNextRequestRecord }
    | { unreadable: string; correlationId: string | null }

/**
 * The text of one header: the UTF-8 text of a `Buffer`, a text as it is. `null` for a header that is there without text
 * (an empty value, no value, or a list because the record has the header twice); `undefined` when the record has no
 * such header. It never throws.
 */
export function headerText(headers: SvtWpAgentNextRawHeaders, name: string): string | null | undefined {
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
export function replyAddressOf(headers: SvtWpAgentNextRawHeaders): SvtWpAgentNextReplyAddress {
    const partition = headerText(headers, SvtWpAgentNextKafka.Header.ReplyPartition)
    return {
        replyTopic: headerText(headers, SvtWpAgentNextKafka.Header.ReplyTopic) ?? null,
        replyPartition: partition && /^[0-9]{1,9}$/.test(partition) ? Number(partition) : null,
        correlationId: headerText(headers, SvtWpAgentNextKafka.Header.CorrelationId) ?? null,
    }
}

/**
 * Reads a record of the request topic. It is a request when its value is JSON with a text `type` and a text
 * `data.wpMachineName`; anything else cannot be read, and the reason says why (without the value). It never throws.
 */
export function readRequestRecord(record: SvtWpAgentNextRawRecord): SvtWpAgentNextReadResult {
    const address = replyAddressOf(record.headers)
    const unreadable = (reason: string): SvtWpAgentNextReadResult => ({ unreadable: reason, correlationId: address.correlationId })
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
    if (!isRecord(data) || typeof data['wpMachineName'] !== 'string') {
        return unreadable('the value has no text "data.wpMachineName"')
    }
    const timestampMs = Number(record.timestamp)
    return {
        request: {
            ...address,
            type: body['type'],
            data,
            wpMachineName: data['wpMachineName'],
            userId: headerText(record.headers, SvtKafkaHeader.UserId),
            timestampMs: Number.isFinite(timestampMs) ? timestampMs : null,
        },
    }
}

/** True when `wpMachineName` names the machine `machineName`: trimmed, compared without case. */
export function namesMachine(wpMachineName: string, machineName: string): boolean {
    return wpMachineName.trim().toLowerCase() === machineName.trim().toLowerCase()
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}
