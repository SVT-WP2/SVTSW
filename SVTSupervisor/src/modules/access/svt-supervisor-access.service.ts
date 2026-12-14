import { Injectable } from '@nestjs/common'
import { EpicSupervisorReplyStatus, isSvtUserRoleAtLeast, SvtUser, SvtUserRole } from 'svt-ts-types'

import { SvtSupervisorRequestContext, SvtSupervisorRequestError, svtSupervisorUserIdOf } from '../dispatch'
import { SvtSupervisorUsers } from '../users'

import { SVT_SUPERVISOR_ACCESS_TEXT as TEXT } from './svt-supervisor-access-texts'


/**
 * Who may send a message (D11 of #471: `RunTests` and `CancelTests` need the role `User` or above). The two
 * checks of a user of WPAgentNext (`checkUser` and `checkRole` of its requirements), as in the agent of a test setup, in
 * one call for a handler:
 *
 * 1. the header `svt_userId` must be there (401), be a user id (401), and name a user that the DB agent has (401), or
 *    one that was read before while the DB agent does not answer (else 503);
 * 2. the user must be switched on (403), and its role at least `minimumRole` (403; `isSvtUserRoleAtLeast`, the one
 *    order of the roles: `User` < `Expert` < `Developer` < `Admin`).
 *
 * The users are read by `SvtSupervisorUsers` (by id, kept 30 s). Nothing here is logged: a refusal is the reply.
 */
@Injectable()
export class SvtSupervisorAccess {

    constructor(private readonly users: SvtSupervisorUsers) {
    }

    /**
     * The user of the request when it may send it; else throws the refusal (a `SvtSupervisorRequestError` with its
     * status: 401, 403 or 503). The texts name the type of the request.
     */
    async require(context: SvtSupervisorRequestContext, minimumRole: SvtUserRole): Promise<SvtUser> {
        const user = await this.checkUser(context)
        if (!user.isActive) {
            throw refusal(EpicSupervisorReplyStatus.Forbidden, TEXT.switchedOff(user.id))
        }
        if (!isSvtUserRoleAtLeast(user.role, minimumRole)) {
            throw refusal(EpicSupervisorReplyStatus.Forbidden, TEXT.needsRole(context.type, minimumRole, user.id, String(user.role)))
        }
        return user
    }

    /** The user of the header, as the DB agent has it (or had it, while it does not answer). */
    private async checkUser(context: SvtSupervisorRequestContext): Promise<SvtUser> {
        const header = context.userId
        if (header === undefined) {
            throw refusal(EpicSupervisorReplyStatus.Unauthorized, TEXT.needsUser(context.type))
        }
        const id = header === null ? null : svtSupervisorUserIdOf(header)
        if (id === null) {
            throw refusal(EpicSupervisorReplyStatus.Unauthorized, TEXT.badHeader)
        }
        const read = await this.users.find(id)
        switch (read.kind) {
            case 'unknown':
                throw refusal(EpicSupervisorReplyStatus.Unauthorized, TEXT.unknownUser(id))
            case 'failed':
                throw refusal(EpicSupervisorReplyStatus.Unavailable, TEXT.userNotChecked(id))
            case 'user':
                return read.user
        }
    }

}

function refusal(status: EpicSupervisorReplyStatus, message: string): SvtSupervisorRequestError {
    return new SvtSupervisorRequestError(status, message)
}
