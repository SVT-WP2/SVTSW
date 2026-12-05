import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    HttpException,
    HttpStatus,
    InternalServerErrorException,
    NotFoundException,
    ServiceUnavailableException,
} from '@nestjs/common'
import { EpicWpAgentReplyStatus } from 'svt-ts-types'
import { SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import { EpicWpAgentSvc } from './epic-wp-agent-svc.models'


/**
 * The HTTP error of a reply of the WP agent that is not a `Success`, with the agent's `error.message` as its message
 * (the usual error body of the BFF: `{ message, error, statusCode }`). Each status is the HTTP status of its code,
 * except `Unauthorized`: it means "the user of the header is not known to the agent", while the browser's user is
 * logged in, and the UI sends every `401` to the log-in page; so it is `403`. `UnexpectedError` and a status that the
 * contract does not have are `500`.
 */
export function epicWpAgentReplyError(status: unknown, message: string): HttpException {
    switch (status) {
        case EpicWpAgentReplyStatus.BadRequest:
            return new BadRequestException(message)
        case EpicWpAgentReplyStatus.Unauthorized:
        case EpicWpAgentReplyStatus.Forbidden:
            return new ForbiddenException(message)
        case EpicWpAgentReplyStatus.NotFound:
            return new NotFoundException(message)
        case EpicWpAgentReplyStatus.Conflict:
            return new ConflictException(message)
        case EpicWpAgentReplyStatus.Locked:
            return new HttpException(HttpException.createBody(message, 'Locked', HttpStatus.LOCKED), HttpStatus.LOCKED)
        case EpicWpAgentReplyStatus.Unavailable:
            return new ServiceUnavailableException(message)
        default:
            return new InternalServerErrorException(message)
    }
}

/**
 * The `data` of a reply of the WP agent: the data of a `Success`, else the HTTP error of its status
 * (`epicWpAgentReplyError`). A reply that is no reply envelope, or a `Success` without data, is a `500`.
 */
export function epicWpAgentReplyData<TData extends Record<string, any>>(
    reply: SvtWpAgentNextKafka.ReplyMessage<TData> | null | undefined,
    wpMachineName: string,
): TData {
    if (reply === null || typeof reply !== 'object' || typeof reply.status !== 'string') {
        throw new InternalServerErrorException(EpicWpAgentSvc.unreadableReplyMessage(wpMachineName))
    }
    if (reply.status === EpicWpAgentReplyStatus.Success) {
        if (reply.data === null || typeof reply.data !== 'object') {
            throw new InternalServerErrorException(EpicWpAgentSvc.unreadableReplyMessage(wpMachineName))
        }
        return reply.data
    }
    const message = typeof reply.error?.message === 'string' && reply.error.message.length
        ? reply.error.message
        : `The WP agent of ${wpMachineName} answered ${reply.status}`
    throw epicWpAgentReplyError(reply.status, message)
}

/** The wait for a reply of the WP agent ended without one: no agent of the machine runs, or it is busy elsewhere. */
export class EpicWpAgentNoReplyError extends Error {

    constructor(readonly wpMachineName: string, readonly waitedMs: number) {
        super(EpicWpAgentSvc.noReplyMessage(wpMachineName))
        this.name = 'EpicWpAgentNoReplyError'
    }

}
