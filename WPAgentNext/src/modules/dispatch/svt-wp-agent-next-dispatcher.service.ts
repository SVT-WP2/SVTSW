import { Injectable, Logger, OnModuleInit } from '@nestjs/common'
import { DiscoveryService } from '@nestjs/core'
import { EpicWpAgentReplyStatus } from 'svt-ts-types'

import {
    SvtWpAgentNextHandlerDefinition,
    SvtWpAgentNextHandlers,
    SvtWpAgentNextMessageHandlers,
    SvtWpAgentNextRequest,
} from './svt-wp-agent-next-handler.models'
import { failureReply, replyTypeOf, successReply, SvtWpAgentNextReply } from './svt-wp-agent-next-reply.models'
import { SvtWpAgentNextRequestError } from './svt-wp-agent-next-request-error'


/**
 * Routes a request of this agent's machine to its handler and always answers with a reply envelope, whatever happens.
 * It knows nothing of Kafka: the request consumer hands it what it read from a record, and a test calls it directly.
 *
 * - an unknown `type`: `BadRequest`, `Unknown request type: <type>`, reply type `<type>Reply`;
 * - `data` that is not an object: `BadRequest`;
 * - a `SvtWpAgentNextRequestError` of the handler: its status and message;
 * - any other error: `UnexpectedError`, `Unexpected error while processing <type>`; the error goes to the log only.
 */
@Injectable()
export class SvtWpAgentNextDispatcher implements OnModuleInit {

    private readonly logger = new Logger(SvtWpAgentNextDispatcher.name)
    private readonly handlers = new Map<string, SvtWpAgentNextHandlerDefinition>()

    constructor(private readonly discovery: DiscoveryService) {
    }

    get registeredTypes(): string[] {
        return [...this.handlers.keys()].sort()
    }

    onModuleInit(): void {
        for (const wrapper of this.discovery.getProviders({ metadataKey: SvtWpAgentNextHandlers.KEY })) {
            const instance = wrapper.instance as Partial<SvtWpAgentNextMessageHandlers> | undefined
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
    register(definition: SvtWpAgentNextHandlerDefinition<any, any>): void {
        if (this.handlers.has(definition.type)) {
            throw new Error(`Two handlers registered for message type ${definition.type}`)
        }
        this.handlers.set(definition.type, definition as SvtWpAgentNextHandlerDefinition)
    }

    async handle(request: SvtWpAgentNextRequest): Promise<SvtWpAgentNextReply> {
        const definition = this.handlers.get(request.type)
        if (!definition) {
            return failureReply(replyTypeOf(request.type), EpicWpAgentReplyStatus.BadRequest, `Unknown request type: ${request.type}`)
        }
        if (typeof request.data !== 'object' || request.data === null || Array.isArray(request.data)) {
            return failureReply(definition.replyType, EpicWpAgentReplyStatus.BadRequest, 'data must be an object')
        }
        try {
            const data = await definition.handle(request.data, {
                userId: request.userId,
                correlationId: request.correlationId,
                receivedAt: request.receivedAt,
            })
            return successReply(definition.replyType, data)
        }
        catch (error) {
            if (error instanceof SvtWpAgentNextRequestError) {
                return failureReply(definition.replyType, error.status, error.message)
            }
            this.logger.error(`${request.type} failed`, error instanceof Error ? error.stack : String(error))
            const message = `Unexpected error while processing ${request.type}`
            return failureReply(definition.replyType, EpicWpAgentReplyStatus.UnexpectedError, message)
        }
    }

}
