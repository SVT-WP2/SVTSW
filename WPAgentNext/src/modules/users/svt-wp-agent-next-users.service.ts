import { Injectable, Logger } from '@nestjs/common'
import { EpicUser } from 'svt-ts-types'
import { EpicKafkaReplyStatus, SvtDbAgentKafkaUsers } from 'svt-ts-types/kafka'

import { SvtWpAgentNextDbClient, SvtWpAgentNextDbReply } from '../db'
import { errorText } from '../kafka'


/** How long a user that the DB agent gave is kept, before it is read again (A9). */
export const SVT_WP_AGENT_NEXT_USER_KEEP_MS = 30_000

/** What a read of one user gave: the user, no such user, or why it could not be read. */
export type SvtWpAgentNextUserRead =
    | { kind: 'user'; user: EpicUser }
    | { kind: 'unknown' }
    | { kind: 'failed'; reason: string }

/**
 * The users of the requests (A9): one user by its id, read through the DB agent (`GetAllUsers` with the filter `ids`)
 * and kept for 30 s. While the DB agent does not answer, a user that was read before keeps counting as it was; one that
 * was never read cannot be checked. A user that the DB agent does not have is not kept, so that a new user counts at
 * once.
 *
 * The request goes without the header `svt_userId`: the DB agent refuses a request whose header names a user that it
 * does not have, and the agent wants the answer "no such user". The checks `user` and `role` use it (#430, #432:
 * `isActive` and `role` of the user), and the sessions the name of the owner ({@link nameOf}). It never logs a name or a
 * login: the id is enough.
 */
@Injectable()
export class SvtWpAgentNextUsers {

    private readonly logger = new Logger(SvtWpAgentNextUsers.name)
    private readonly known = new Map<number, { user: EpicUser; readAt: number }>()

    constructor(private readonly db: SvtWpAgentNextDbClient) {
    }

    async find(id: number): Promise<SvtWpAgentNextUserRead> {
        const kept = this.known.get(id)
        if (kept && Date.now() - kept.readAt < SVT_WP_AGENT_NEXT_USER_KEEP_MS) {
            return { kind: 'user', user: kept.user }
        }
        let reply: SvtWpAgentNextDbReply
        try {
            reply = await this.db.request(SvtDbAgentKafkaUsers.MessageType.GetAllUsers, { filter: { ids: [id] } })
        }
        catch (error) {
            return this.notRead(id, errorText(error))
        }
        if (reply.status !== EpicKafkaReplyStatus.Success) {
            const message = reply.error?.message ? `: ${reply.error.message}` : ''
            return this.notRead(id, `The DB agent answered ${String(reply.status)}${message}`)
        }
        const items = (reply.data as Partial<SvtDbAgentKafkaUsers.GetAllUsersReplyMessageData> | null | undefined)?.items
        if (!Array.isArray(items)) {
            return this.notRead(id, 'The DB agent sent data that the agent cannot read')
        }
        const user = items.find((item) => typeof item === 'object' && item !== null && item.id === id)
        if (!user) {
            this.known.delete(id)
            return { kind: 'unknown' }
        }
        this.known.set(id, { user, readAt: Date.now() })
        return { kind: 'user', user }
    }

    /**
     * The name of a user that was read before, however long ago (the session in the state shows it, #432); `null` for a
     * user that was never read, or that the DB agent did not have at the last read.
     */
    nameOf(id: number): string | null {
        return this.known.get(id)?.user.name ?? null
    }

    /** The read failed: a user that was read before keeps counting as it was. */
    private notRead(id: number, reason: string): SvtWpAgentNextUserRead {
        const kept = this.known.get(id)
        if (kept) {
            const readAt = new Date(kept.readAt).toISOString()
            this.logger.warn(`User ${id} was not read again (${reason}): it counts as it was read at ${readAt}`)
            return { kind: 'user', user: kept.user }
        }
        this.logger.warn(`User ${id} could not be read: ${reason}`)
        return { kind: 'failed', reason }
    }

}
