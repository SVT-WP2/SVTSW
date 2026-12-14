import { EpicKafkaReplyMessage } from 'svt-ts-types/kafka'

import { SvtSupervisorRequestClient } from '../kafka'


/** A reply of the DB agent: its envelope as it came (`type`, `status`, `data`, `error`). */
export type SvtSupervisorDbReply = EpicKafkaReplyMessage

export type SvtSupervisorDbRequestOptions = {
    /** Sets the header `svt_userId` of the request: the user that the Supervisor works for. */
    userId?: number
}

/** The text with which a request rejects while the client cannot send yet. It counts as "no reply". */
export const SVT_SUPERVISOR_DB_NOT_READY = 'The DB client is not ready'

/**
 * The client of the DB agent, and its DI token. `request` resolves with the reply envelope of the DB agent, whatever its
 * status, and rejects when there is no reply: the client is not ready (`The DB client is not ready`), or the DB agent did
 * not answer within `SVT_SUPERVISOR_DB_TIMEOUT_MS`.
 *
 * The client gets ready some time after the start, and can stop being ready (a crash of its consumer). A step that needs
 * the DB as soon as it can (the first read of the queue of an active instance) waits for `onReady` when `isReady` is
 * false.
 *
 * The real client is `SvtSupervisorKafkaDbClient`; a fake for tests is in `testing/`.
 */
export abstract class SvtSupervisorDbClient extends SvtSupervisorRequestClient {

    abstract request(
        type: string,
        data: Record<string, unknown>,
        options?: SvtSupervisorDbRequestOptions,
    ): Promise<SvtSupervisorDbReply>

}
