import { EPIC_SUPERVISOR_REPLY_CODE, EpicSupervisorReplyStatus } from 'svt-ts-types'
import { SvtSupervisorKafka } from 'svt-ts-types/kafka'


/** A reply envelope as it goes on the wire: `type`, `status`, `data`, `error`, always in this order. */
export type SvtSupervisorReply<TData extends Record<string, any> = Record<string, any>> =
    SvtSupervisorKafka.ReplyMessage<TData>

/** A `Success` with its data: `error` is `{ code: 0, message: '' }`. */
export function successReply<TData extends Record<string, any>>(type: string, data: TData): SvtSupervisorReply<TData> {
    return {
        type,
        status: EpicSupervisorReplyStatus.Success,
        data,
        error: { code: EPIC_SUPERVISOR_REPLY_CODE[EpicSupervisorReplyStatus.Success], message: '' },
    }
}

/** Any other status: `data` is `null`, `error.code` is the code of the status. */
export function failureReply(type: string, status: EpicSupervisorReplyStatus, message: string): SvtSupervisorReply {
    return {
        type,
        status,
        data: null,
        error: { code: EPIC_SUPERVISOR_REPLY_CODE[status], message },
    }
}

/** The reply type of a request type: `<type>Reply`. */
export function replyTypeOf(type: string): string {
    return `${type}Reply`
}
