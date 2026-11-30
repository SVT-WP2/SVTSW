import { EpicKafkaReplyMessage } from 'svt-ts-types/kafka'


/** A reply of the DB agent: its envelope as it came (`type`, `status`, `data`, `error`). */
export type SvtWpAgentNextDbReply = EpicKafkaReplyMessage

export type SvtWpAgentNextDbRequestOptions = {
    /** Sets the header `svt_userId` of the request: the user that the agent works for. */
    userId?: number
}

/** The text with which a request rejects while the client cannot send yet. It counts as "no reply". */
export const SVT_WP_AGENT_NEXT_DB_NOT_READY = 'The DB client is not ready'

/**
 * The client of the DB agent, and its DI token. `request` resolves with the reply envelope of the DB agent, whatever its
 * status, and rejects when there is no reply: the client is not ready (`The DB client is not ready`), or the DB agent did
 * not answer within `SVT_WP_AGENT_NEXT_DB_TIMEOUT_MS`.
 *
 * `start` and `stop` belong to the start and the stop of the agent; a client that needs no connection keeps the empty
 * ones. The real client is `SvtWpAgentNextKafkaDbClient`; a fake for tests is in `testing/`.
 */
export abstract class SvtWpAgentNextDbClient {

    /** Starts to connect in the background; it never delays the start of the agent. */
    start(): void {
    }

    stop(): Promise<void> {
        return Promise.resolve()
    }

    abstract request(type: string, data: Record<string, unknown>, options?: SvtWpAgentNextDbRequestOptions): Promise<SvtWpAgentNextDbReply>

}
