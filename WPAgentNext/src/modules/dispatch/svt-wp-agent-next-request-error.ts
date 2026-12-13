import { EpicWpAgentReplyStatus } from 'svt-ts-types'


/**
 * A refusal or a failure that a handler throws on purpose: the dispatcher turns it into a reply with its status, the code
 * of that status and its message. The message says what went wrong and what to do next. Anything else that a handler
 * throws becomes `UnexpectedError`, and its text goes to the log only.
 */
export class SvtWpAgentNextRequestError extends Error {

    constructor(readonly status: EpicWpAgentReplyStatus, message: string) {
        super(message)
        this.name = 'SvtWpAgentNextRequestError'
    }

    static badRequest(message: string): SvtWpAgentNextRequestError {
        return new SvtWpAgentNextRequestError(EpicWpAgentReplyStatus.BadRequest, message)
    }

    static unavailable(message: string): SvtWpAgentNextRequestError {
        return new SvtWpAgentNextRequestError(EpicWpAgentReplyStatus.Unavailable, message)
    }

}
