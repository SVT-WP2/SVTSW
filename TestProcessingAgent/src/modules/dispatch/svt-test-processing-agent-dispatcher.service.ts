import { Injectable, Logger, OnModuleInit } from '@nestjs/common'
import { DiscoveryService } from '@nestjs/core'
import { EpicTestProcessingReplyStatus } from 'svt-ts-types'

import {
    SvtTestProcessingAgentHandlerDefinition,
    SvtTestProcessingAgentHandlers,
    SvtTestProcessingAgentMessageHandlers,
    SvtTestProcessingAgentRequest,
} from './svt-test-processing-agent-handler.models'
import { failureReply, replyTypeOf, successReply, SvtTestProcessingAgentReply } from './svt-test-processing-agent-reply.models'
import { SvtTestProcessingAgentRequestError } from './svt-test-processing-agent-request-error'


/**
 * Routes a request of this agent's test setup to its handler and always answers with a reply envelope, whatever happens.
 * It knows nothing of Kafka: the request consumer hands it what it read from a record, and a test calls it directly.
 *
 * - an unknown `type`: `BadRequest`, `Unknown request type: <type>`, reply type `<type>Reply`;
 * - `data` that is not an object: `BadRequest`;
 * - a `SvtTestProcessingAgentRequestError` of the handler: its status and message;
 * - any other error: `UnexpectedError`, `Unexpected error while processing <type>`; the error goes to the log only.
 */
@Injectable()
export class SvtTestProcessingAgentDispatcher implements OnModuleInit {

    private readonly logger = new Logger(SvtTestProcessingAgentDispatcher.name)
    private readonly handlers = new Map<string, SvtTestProcessingAgentHandlerDefinition>()

    constructor(private readonly discovery: DiscoveryService) {
    }

    get registeredTypes(): string[] {
        return [...this.handlers.keys()].sort()
    }

    onModuleInit(): void {
        for (const wrapper of this.discovery.getProviders({ metadataKey: SvtTestProcessingAgentHandlers.KEY })) {
            const instance = wrapper.instance as Partial<SvtTestProcessingAgentMessageHandlers> | undefined
            if (typeof instance?.getHandlerDefinitions !== 'function') {
                continue
            }
            for (const definition of instance.getHandlerDefinitions()) {
                this.register(definition)
            }
        }
        this.logger.log(`${this.handlers.size} message handler(s) registered: ${this.registeredTypes.join(', ')}`)
    }

    /** Adds one handler; two for one type are a mistake of the code and end the start. */
    register(definition: SvtTestProcessingAgentHandlerDefinition<any, any>): void {
        if (this.handlers.has(definition.type)) {
            throw new Error(`Two handlers registered for message type ${definition.type}`)
        }
        this.handlers.set(definition.type, definition as SvtTestProcessingAgentHandlerDefinition)
    }

    async handle(request: SvtTestProcessingAgentRequest): Promise<SvtTestProcessingAgentReply> {
        const definition = this.handlers.get(request.type)
        if (!definition) {
            const message = `Unknown request type: ${request.type}`
            return failureReply(replyTypeOf(request.type), EpicTestProcessingReplyStatus.BadRequest, message)
        }
        if (typeof request.data !== 'object' || request.data === null || Array.isArray(request.data)) {
            return failureReply(definition.replyType, EpicTestProcessingReplyStatus.BadRequest, 'data must be an object')
        }
        try {
            const data = await definition.handle(request.data, {
                type: request.type,
                userId: request.userId,
                correlationId: request.correlationId,
                receivedAt: request.receivedAt,
            })
            return successReply(definition.replyType, data)
        }
        catch (error) {
            if (error instanceof SvtTestProcessingAgentRequestError) {
                return failureReply(definition.replyType, error.status, error.message)
            }
            this.logger.error(`${request.type} failed`, error instanceof Error ? error.stack : String(error))
            const message = `Unexpected error while processing ${request.type}`
            return failureReply(definition.replyType, EpicTestProcessingReplyStatus.UnexpectedError, message)
        }
    }

}
