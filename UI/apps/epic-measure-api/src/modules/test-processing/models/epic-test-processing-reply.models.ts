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
import { EpicTestProcessingReplyStatus } from 'svt-ts-types'
import { SvtTestProcessingAgentKafka } from 'svt-ts-types/kafka'

import { EpicTestProcessingSvc } from './epic-test-processing-svc.models'


/**
 * The HTTP error of a reply of the agent of a test setup that is not a `Success`, with the agent's `error.message` as
 * its message (the usual error body of the BFF: `{ message, error, statusCode }`), as the WP agent module does it. Each
 * status is the HTTP status of its code, except `Unauthorized`: it means "the user of the header is not known to the
 * agent", while the browser's user is logged in, and the UI sends every `401` to the log-in page; so it is `403`.
 * `UnexpectedError` and a status that the contract does not have are `500`.
 */
export function epicTestProcessingReplyError(status: unknown, message: string): HttpException {
    switch (status) {
        case EpicTestProcessingReplyStatus.BadRequest:
            return new BadRequestException(message)
        case EpicTestProcessingReplyStatus.Unauthorized:
        case EpicTestProcessingReplyStatus.Forbidden:
            return new ForbiddenException(message)
        case EpicTestProcessingReplyStatus.NotFound:
            return new NotFoundException(message)
        case EpicTestProcessingReplyStatus.Conflict:
            return new ConflictException(message)
        case EpicTestProcessingReplyStatus.Locked:
            return new HttpException(HttpException.createBody(message, 'Locked', HttpStatus.LOCKED), HttpStatus.LOCKED)
        case EpicTestProcessingReplyStatus.Unavailable:
            return new ServiceUnavailableException(message)
        default:
            return new InternalServerErrorException(message)
    }
}

/**
 * The `data` of a reply of the agent of a test setup: the data of a `Success`, else the HTTP error of its status
 * (`epicTestProcessingReplyError`). A reply that is no reply envelope, or a `Success` without data, is a `500`.
 */
export function epicTestProcessingReplyData<TData extends Record<string, any>>(
    reply: SvtTestProcessingAgentKafka.ReplyMessage<TData> | null | undefined,
    testSetupId: number,
): TData {
    if (reply === null || typeof reply !== 'object' || typeof reply.status !== 'string') {
        throw new InternalServerErrorException(EpicTestProcessingSvc.unreadableReplyMessage(testSetupId))
    }
    if (reply.status === EpicTestProcessingReplyStatus.Success) {
        if (reply.data === null || typeof reply.data !== 'object') {
            throw new InternalServerErrorException(EpicTestProcessingSvc.unreadableReplyMessage(testSetupId))
        }
        return reply.data
    }
    const message = typeof reply.error?.message === 'string' && reply.error.message.length
        ? reply.error.message
        : `The agent of test setup ${testSetupId} answered ${reply.status}`
    throw epicTestProcessingReplyError(reply.status, message)
}

/** The wait for a reply of the agent of a test setup ended without one: no agent of the setup runs, or it is busy elsewhere. */
export class EpicTestProcessingNoReplyError extends Error {

    constructor(readonly testSetupId: number, readonly waitedMs: number) {
        super(EpicTestProcessingSvc.noReplyMessage(testSetupId))
        this.name = 'EpicTestProcessingNoReplyError'
    }

}
