import { Logger } from '@nestjs/common'
import { EpicKafkaReplyMessage } from 'svt-ts-types/kafka'


/** A reply of the DB agent: its envelope as it came (`type`, `status`, `data`, `error`). */
export type SvtTestProcessingAgentDbReply = EpicKafkaReplyMessage

export type SvtTestProcessingAgentDbRequestOptions = {
    /** Sets the header `svt_userId` of the request: the user that the agent works for. */
    userId?: number
}

/** The text with which a request rejects while the client cannot send yet. It counts as "no reply". */
export const SVT_TEST_PROCESSING_AGENT_DB_NOT_READY = 'The DB client is not ready'

/**
 * The client of the DB agent, and its DI token. `request` resolves with the reply envelope of the DB agent, whatever its
 * status, and rejects when there is no reply: the client is not ready (`The DB client is not ready`), or the DB agent did
 * not answer within `SVT_TEST_PROCESSING_AGENT_DB_TIMEOUT_MS`.
 *
 * The client gets ready some time after the start, and can stop being ready (a crash of its consumer). A step that needs
 * the DB as soon as it can (the first read of the setup of an active agent) waits for
 * {@link onReady} when {@link isReady} is false.
 *
 * `start` and `stop` belong to the start and the stop of the agent; a client that needs no connection keeps the empty
 * ones. The real client is `SvtTestProcessingAgentKafkaDbClient`; a fake for tests is in `testing/`.
 */
export abstract class SvtTestProcessingAgentDbClient {

    private readonly readyLogger = new Logger(SvtTestProcessingAgentDbClient.name)
    private readonly readyListeners = new Set<() => void>()

    /** The client can send a request now. */
    abstract get isReady(): boolean

    /** Starts to connect in the background; it never delays the start of the agent. */
    start(): void {
    }

    stop(): Promise<void> {
        return Promise.resolve()
    }

    /** Called each time the client becomes ready to send. Returns the function that removes the listener. */
    onReady(listener: () => void): () => void {
        this.readyListeners.add(listener)
        return () => this.readyListeners.delete(listener)
    }

    /** Tells the listeners of {@link onReady}; one that throws is logged and does not stop the others. */
    protected notifyReady(): void {
        for (const listener of [...this.readyListeners]) {
            try {
                listener()
            }
            catch (error) {
                this.readyLogger.error('A listener of the DB client failed', error instanceof Error ? error.stack : String(error))
            }
        }
    }

    abstract request(
        type: string,
        data: Record<string, unknown>,
        options?: SvtTestProcessingAgentDbRequestOptions,
    ): Promise<SvtTestProcessingAgentDbReply>

}
