import { Injectable } from '@nestjs/common'
import { EpicTestProcessingReplyStatus, isSvtUserRoleAtLeast, SvtUser, SvtUserRole } from 'svt-ts-types'

import { SvtTestProcessingAgentRequestContext, SvtTestProcessingAgentRequestError, svtTestProcessingAgentUserIdOf } from '../dispatch'
import { SvtTestProcessingAgentUsers } from '../users'

import { SVT_TEST_PROCESSING_AGENT_ACCESS_TEXT as TEXT } from './svt-test-processing-agent-access-texts'


/**
 * Who may send a message (D16 of #469: `StartTest` and `AbortTest` need the role `User` or above). The two checks of a
 * user of WPAgentNext (`checkUser` and `checkRole` of its requirements), in one call for a handler:
 *
 * 1. the header `svt_userId` must be there (401), be a user id (401), and name a user that the DB agent has (401), or
 *    one that was read before while the DB agent does not answer (else 503);
 * 2. the user must be switched on (403), and its role at least `minimumRole` (403; `isSvtUserRoleAtLeast`, the one
 *    order of the roles: `User` < `Expert` < `Developer` < `Admin`).
 *
 * The users are read by `SvtTestProcessingAgentUsers` (by id, kept 30 s). Nothing here is logged: a refusal is the reply.
 */
@Injectable()
export class SvtTestProcessingAgentAccess {

    constructor(private readonly users: SvtTestProcessingAgentUsers) {
    }

    /**
     * The user of the request when it may send it; else throws the refusal (a `SvtTestProcessingAgentRequestError`
     * with its status: 401, 403 or 503). The texts name the type of the request.
     */
    async require(context: SvtTestProcessingAgentRequestContext, minimumRole: SvtUserRole): Promise<SvtUser> {
        const user = await this.checkUser(context)
        if (!user.isActive) {
            throw refusal(EpicTestProcessingReplyStatus.Forbidden, TEXT.switchedOff(user.id))
        }
        if (!isSvtUserRoleAtLeast(user.role, minimumRole)) {
            throw refusal(EpicTestProcessingReplyStatus.Forbidden, TEXT.needsRole(context.type, minimumRole, user.id, String(user.role)))
        }
        return user
    }

    /** The user of the header, as the DB agent has it (or had it, while it does not answer). */
    private async checkUser(context: SvtTestProcessingAgentRequestContext): Promise<SvtUser> {
        const header = context.userId
        if (header === undefined) {
            throw refusal(EpicTestProcessingReplyStatus.Unauthorized, TEXT.needsUser(context.type))
        }
        const id = header === null ? null : svtTestProcessingAgentUserIdOf(header)
        if (id === null) {
            throw refusal(EpicTestProcessingReplyStatus.Unauthorized, TEXT.badHeader)
        }
        const read = await this.users.find(id)
        switch (read.kind) {
            case 'unknown':
                throw refusal(EpicTestProcessingReplyStatus.Unauthorized, TEXT.unknownUser(id))
            case 'failed':
                throw refusal(EpicTestProcessingReplyStatus.Unavailable, TEXT.userNotChecked(id))
            case 'user':
                return read.user
        }
    }

}

function refusal(status: EpicTestProcessingReplyStatus, message: string): SvtTestProcessingAgentRequestError {
    return new SvtTestProcessingAgentRequestError(status, message)
}
