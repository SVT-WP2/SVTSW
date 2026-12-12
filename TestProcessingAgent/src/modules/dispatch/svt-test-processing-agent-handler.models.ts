import { DiscoveryService } from '@nestjs/core'


/**
 * One request for this agent's test setup, as the Kafka layer hands it over (and as a test calls the dispatcher): free of
 * Kafka.
 */
export type SvtTestProcessingAgentRequest = {
    type: string
    /** `data` of the request; it holds `testSetupId`. */
    data: Record<string, unknown>
    /**
     * The header `svt_userId`: its text; `null` when the record has the header without text (an empty value, a list);
     * `undefined` when the record has no such header. The access service tells "no header" apart from "a wrong header".
     */
    userId: string | null | undefined
    /** The header `kafka_correlationId`, or `null`. */
    correlationId: string | null
    /** When the agent took the request. */
    receivedAt: Date
}

/** What a handler knows about a request beyond its `data`: its type (for the texts of a refusal), the user header, the time. */
export type SvtTestProcessingAgentRequestContext = Omit<SvtTestProcessingAgentRequest, 'data'>

/** The header `svt_userId` as it must hold a user id: a positive integer in plain decimal form, up to 2147483647. */
const USER_ID = /^[1-9][0-9]{0,9}$/
const MAX_USER_ID = 2147483647

/**
 * The user id of a header `svt_userId` (`SvtUser.id`, a PostgreSQL `integer`), or `null` when the text is not one. The one
 * rule of the agent and of its log.
 */
export function svtTestProcessingAgentUserIdOf(header: string): number | null {
    return USER_ID.test(header) && Number(header) <= MAX_USER_ID ? Number(header) : null
}

/**
 * One message type that the agent answers: the request `type`, the reply `type`, and the function. Its result is the
 * `data` of a `Success`; a refusal is a thrown `SvtTestProcessingAgentRequestError`.
 */
export type SvtTestProcessingAgentHandlerDefinition<
    TData = Record<string, unknown>,
    TReply extends Record<string, any> = Record<string, any>,
> = {
    type: string
    replyType: string
    handle: (data: TData, context: SvtTestProcessingAgentRequestContext) => Promise<TReply>
}

/** Implemented by every handlers class; the dispatcher collects the definitions at the start. */
export interface SvtTestProcessingAgentMessageHandlers {
    getHandlerDefinitions(): SvtTestProcessingAgentHandlerDefinition<any, any>[]
}

/**
 * Marks a provider as a handlers class. The dispatcher finds every marked provider of the application
 * (`DiscoveryService`), so a new group of messages only adds its module; nothing is wired by hand.
 */
export const SvtTestProcessingAgentHandlers = DiscoveryService.createDecorator()
