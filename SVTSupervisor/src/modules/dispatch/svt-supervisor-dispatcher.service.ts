import { Injectable, Logger, OnModuleInit } from '@nestjs/common'
import { DiscoveryService } from '@nestjs/core'
import { EpicSupervisorReplyStatus } from 'svt-ts-types'

import {
    SvtSupervisorHandlerDefinition,
    SvtSupervisorHandlers,
    SvtSupervisorMessageHandlers,
    SvtSupervisorRequest,
} from './svt-supervisor-handler.models'
import { failureReply, replyTypeOf, successReply, SvtSupervisorReply } from './svt-supervisor-reply.models'
import { SvtSupervisorRequestError } from './svt-supervisor-request-error'


/**
 * Routes a request of the Supervisor to its handler and always answers with a reply envelope, whatever happens.
 * It knows nothing of Kafka: the request consumer hands it what it read from a record, and a test calls it directly.
 *
 * - an unknown `type`: `BadRequest`, `Unknown request type: <type>`, reply type `<type>Reply`;
 * - `data` that is not an object (also no `data`): `BadRequest`, `data must be an object`;
 * - a `SvtSupervisorRequestError` of the handler: its status and message;
 * - any other error: `UnexpectedError`, `Unexpected error while processing <type>`; the error goes to the log only.
 */
@Injectable()
export class SvtSupervisorDispatcher implements OnModuleInit {

    private readonly logger = new Logger(SvtSupervisorDispatcher.name)
    private readonly handlers = new Map<string, SvtSupervisorHandlerDefinition>()

    constructor(private readonly discovery: DiscoveryService) {
    }

    get registeredTypes(): string[] {
        return [...this.handlers.keys()].sort()
    }

    onModuleInit(): void {
        for (const wrapper of this.discovery.getProviders({ metadataKey: SvtSupervisorHandlers.KEY })) {
            const instance = wrapper.instance as Partial<SvtSupervisorMessageHandlers> | undefined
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
    register(definition: SvtSupervisorHandlerDefinition<any, any>): void {
        if (this.handlers.has(definition.type)) {
            throw new Error(`Two handlers registered for message type ${definition.type}`)
        }
        this.handlers.set(definition.type, definition as SvtSupervisorHandlerDefinition)
    }

    async handle(request: SvtSupervisorRequest): Promise<SvtSupervisorReply> {
        const definition = this.handlers.get(request.type)
        if (!definition) {
            const message = `Unknown request type: ${request.type}`
            return failureReply(replyTypeOf(request.type), EpicSupervisorReplyStatus.BadRequest, message)
        }
        if (typeof request.data !== 'object' || request.data === null || Array.isArray(request.data)) {
            return failureReply(definition.replyType, EpicSupervisorReplyStatus.BadRequest, 'data must be an object')
        }
        try {
            const data = await definition.handle(request.data as Record<string, unknown>, {
                type: request.type,
                userId: request.userId,
                correlationId: request.correlationId,
                receivedAt: request.receivedAt,
            })
            return successReply(definition.replyType, data)
        }
        catch (error) {
            if (error instanceof SvtSupervisorRequestError) {
                return failureReply(definition.replyType, error.status, error.message)
            }
            this.logger.error(`${request.type} failed`, error instanceof Error ? error.stack : String(error))
            const message = `Unexpected error while processing ${request.type}`
            return failureReply(definition.replyType, EpicSupervisorReplyStatus.UnexpectedError, message)
        }
    }

}
