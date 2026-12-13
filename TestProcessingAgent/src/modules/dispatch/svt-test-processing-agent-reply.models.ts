import { EPIC_TEST_PROCESSING_REPLY_CODE, EpicTestProcessingReplyStatus } from 'svt-ts-types'
import { SvtTestProcessingAgentKafka } from 'svt-ts-types/kafka'


/** A reply envelope as it goes on the wire: `type`, `status`, `data`, `error`, always in this order. */
export type SvtTestProcessingAgentReply<TData extends Record<string, any> = Record<string, any>> =
    SvtTestProcessingAgentKafka.ReplyMessage<TData>

/** A `Success` with its data: `error` is `{ code: 0, message: '' }`. */
export function successReply<TData extends Record<string, any>>(type: string, data: TData): SvtTestProcessingAgentReply<TData> {
    return {
        type,
        status: EpicTestProcessingReplyStatus.Success,
        data,
        error: { code: EPIC_TEST_PROCESSING_REPLY_CODE[EpicTestProcessingReplyStatus.Success], message: '' },
    }
}

/** Any other status: `data` is `null`, `error.code` is the code of the status. */
export function failureReply(type: string, status: EpicTestProcessingReplyStatus, message: string): SvtTestProcessingAgentReply {
    return {
        type,
        status,
        data: null,
        error: { code: EPIC_TEST_PROCESSING_REPLY_CODE[status], message },
    }
}

/** The reply type of a request type: `<type>Reply`. */
export function replyTypeOf(type: string): string {
    return `${type}Reply`
}
