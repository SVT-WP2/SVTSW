import { Injectable } from '@nestjs/common'
import { SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import { SvtWpAgentNextHandlerDefinition, SvtWpAgentNextHandlers, SvtWpAgentNextMessageHandlers } from '../../dispatch'
import { SvtWpAgentNextSessions } from '../../sessions'


import Kafka = SvtWpAgentNextKafka

/** `OpenSession`, `CloseSession` and `TakeOverSession` (#432): the session that holds the machine, by `SvtWpAgentNextSessions`. */
@Injectable()
@SvtWpAgentNextHandlers()
export class SvtWpAgentNextSessionsHandlers implements SvtWpAgentNextMessageHandlers {

    constructor(private readonly sessions: SvtWpAgentNextSessions) {
    }

    getHandlerDefinitions(): SvtWpAgentNextHandlerDefinition<any, any>[] {
        const openSession: SvtWpAgentNextHandlerDefinition<Record<string, unknown>, Kafka.OpenSessionReplyMessageData> = {
            type: Kafka.MessageType.OpenSession,
            replyType: Kafka.MessageType.OpenSessionReply,
            handle: (data, context) => this.sessions.open(data, context),
        }
        const closeSession: SvtWpAgentNextHandlerDefinition<Record<string, unknown>, Kafka.CloseSessionReplyMessageData> = {
            type: Kafka.MessageType.CloseSession,
            replyType: Kafka.MessageType.CloseSessionReply,
            handle: (data, context) => this.sessions.close(data, context),
        }
        const takeOverSession: SvtWpAgentNextHandlerDefinition<Record<string, unknown>, Kafka.TakeOverSessionReplyMessageData> = {
            type: Kafka.MessageType.TakeOverSession,
            replyType: Kafka.MessageType.TakeOverSessionReply,
            handle: (data, context) => this.sessions.takeOver(data, context),
        }
        return [openSession, closeSession, takeOverSession]
    }

}
