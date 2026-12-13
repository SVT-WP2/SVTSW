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
import { EpicSupervisorReplyStatus, EpicSupervisorTestResult } from 'svt-ts-types'
import { SvtSupervisorKafka } from 'svt-ts-types/kafka'

import { EpicSupervisorSvc } from './epic-supervisor-svc.models'


/**
 * The HTTP error of a reply of the Supervisor that is not a `Success`, with the Supervisor's `error.message` as its
 * message (the usual error body of the BFF: `{ message, error, statusCode }`), as the module `test-processing` does it
 * for the agents. Each status is the HTTP status of its code, except `Unauthorized`: it means "the user of the header is
 * not known to the Supervisor", while the browser's user is logged in, and the UI sends every `401` to the log-in page;
 * so it is `403`. `UnexpectedError` and a status that the contract does not have are `500`.
 */
export function epicSupervisorReplyError(status: unknown, message: string): HttpException {
    switch (status) {
        case EpicSupervisorReplyStatus.BadRequest:
            return new BadRequestException(message)
        case EpicSupervisorReplyStatus.Unauthorized:
        case EpicSupervisorReplyStatus.Forbidden:
            return new ForbiddenException(message)
        case EpicSupervisorReplyStatus.NotFound:
            return new NotFoundException(message)
        case EpicSupervisorReplyStatus.Conflict:
            return new ConflictException(message)
        case EpicSupervisorReplyStatus.Locked:
            return new HttpException(HttpException.createBody(message, 'Locked', HttpStatus.LOCKED), HttpStatus.LOCKED)
        case EpicSupervisorReplyStatus.Unavailable:
            return new ServiceUnavailableException(message)
        default:
            return new InternalServerErrorException(message)
    }
}

/**
 * The `data` of a reply of the Supervisor: the data of a `Success`, else the HTTP error of its status
 * (`epicSupervisorReplyError`) with the message of the Supervisor unchanged. A reply that is no reply envelope, or a
 * `Success` without data, is a `500`.
 */
export function epicSupervisorReplyData<TData extends Record<string, any>>(
    reply: SvtSupervisorKafka.ReplyMessage<TData> | null | undefined,
): TData {
    if (reply === null || typeof reply !== 'object' || typeof reply.status !== 'string') {
        throw new InternalServerErrorException(EpicSupervisorSvc.UNREADABLE_REPLY_MESSAGE)
    }
    if (reply.status === EpicSupervisorReplyStatus.Success) {
        if (reply.data === null || typeof reply.data !== 'object') {
            throw new InternalServerErrorException(EpicSupervisorSvc.UNREADABLE_REPLY_MESSAGE)
        }
        return reply.data
    }
    const message = typeof reply.error?.message === 'string' && reply.error.message.length
        ? reply.error.message
        : EpicSupervisorSvc.answeredMessage(reply.status)
    throw epicSupervisorReplyError(reply.status, message)
}

/**
 * The `items` of the `Success` of `RunTests` or `CancelTests`, as the Supervisor gave them (the same array, each item
 * unchanged), when the BFF can read them: a list whose every item is an object with a number `testId` and a text
 * `outcome`. `null` for anything else. The rest of an item is the Supervisor's.
 */
export function readEpicSupervisorTestResults(data: unknown): EpicSupervisorTestResult[] | null {
    const items = (data as { items?: unknown } | null)?.items
    if (!Array.isArray(items)) {
        return null
    }
    const readable = items.every((item: unknown) => item !== null && typeof item === 'object' && !Array.isArray(item)
        && typeof (item as EpicSupervisorTestResult).testId === 'number' && typeof (item as EpicSupervisorTestResult).outcome === 'string')
    return readable ? items as EpicSupervisorTestResult[] : null
}

/** The wait for a reply of the Supervisor ended without one: no Supervisor runs, or it is busy elsewhere. */
export class EpicSupervisorNoReplyError extends Error {

    constructor(readonly waitedMs: number) {
        super(EpicSupervisorSvc.NO_REPLY_MESSAGE)
        this.name = 'EpicSupervisorNoReplyError'
    }

}
