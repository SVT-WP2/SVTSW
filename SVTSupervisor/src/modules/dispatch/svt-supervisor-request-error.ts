import { EpicSupervisorReplyStatus } from 'svt-ts-types'


/**
 * A refusal or a failure that a handler throws on purpose: the dispatcher turns it into a reply with its status, the code
 * of that status and its message. The message says what went wrong and what to do next. Anything else that a handler
 * throws becomes `UnexpectedError`, and its text goes to the log only.
 */
export class SvtSupervisorRequestError extends Error {

    constructor(readonly status: EpicSupervisorReplyStatus, message: string) {
        super(message)
        this.name = 'SvtSupervisorRequestError'
    }

    static badRequest(message: string): SvtSupervisorRequestError {
        return new SvtSupervisorRequestError(EpicSupervisorReplyStatus.BadRequest, message)
    }

    static unavailable(message: string): SvtSupervisorRequestError {
        return new SvtSupervisorRequestError(EpicSupervisorReplyStatus.Unavailable, message)
    }

}
