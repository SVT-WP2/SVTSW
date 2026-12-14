import { SvtTestProcessingAgentKafka } from 'svt-ts-types/kafka'

import { SvtSupervisorRequestClient } from '../kafka'


/** A reply of the agent of a test setup: its envelope as it came (`type`, `status`, `data`, `error`). */
export type SvtSupervisorAgentReply = SvtTestProcessingAgentKafka.ReplyMessage

export type SvtSupervisorAgentRequestOptions = {
    /** Sets the header `svt_userId` of the request: the user that the Supervisor works for. Without it: no header. */
    userId?: number
    /** How long the request waits for its reply. */
    waitMs: number
}

/** The text with which a request rejects while the client cannot send yet. It counts as "no reply". */
export const SVT_SUPERVISOR_AGENTS_NOT_READY = 'The client of the agents is not ready'

/**
 * The client of the agents of the test setups (`StartTest`, `AbortTest` on `svt.test-processing-agent.request`), and its
 * DI token. `request` resolves with the reply envelope of the agent, whatever its status, and rejects when there is no
 * reply: the client is not ready (`The client of the agents is not ready`), or no reply came within `waitMs` (a setup
 * without an agent never answers).
 *
 * The real client is `SvtSupervisorKafkaAgentsClient`; a fake for tests is in `testing/`.
 */
export abstract class SvtSupervisorAgentsClient extends SvtSupervisorRequestClient {

    abstract request(
        type: SvtTestProcessingAgentKafka.MessageType,
        data: SvtTestProcessingAgentKafka.SetupRequestData & Record<string, unknown>,
        options: SvtSupervisorAgentRequestOptions,
    ): Promise<SvtSupervisorAgentReply>

}
