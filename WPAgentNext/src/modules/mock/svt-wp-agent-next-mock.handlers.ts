import { Injectable } from '@nestjs/common'
import { SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import { SvtWpAgentNextHandlerDefinition, SvtWpAgentNextHandlers, SvtWpAgentNextMessageHandlers } from '../dispatch'

import { SvtWpAgentNextMockAgent } from './svt-wp-agent-next-mock-agent.service'


import MessageType = SvtWpAgentNextKafka.MessageType

/**
 * The seven messages of the contract besides `GetState` (which the mock answers with the handler of #428), answered by
 * the mock agent. The real agent's tickets add their own handlers (#429 to #433); the mock never runs next to them.
 */
@Injectable()
@SvtWpAgentNextHandlers()
export class SvtWpAgentNextMockHandlers implements SvtWpAgentNextMessageHandlers {

    constructor(private readonly agent: SvtWpAgentNextMockAgent) {
    }

    getHandlerDefinitions(): SvtWpAgentNextHandlerDefinition<any, any>[] {
        const definitions: SvtWpAgentNextHandlerDefinition[] = [
            {
                type: MessageType.GetCommands,
                replyType: MessageType.GetCommandsReply,
                handle: () => Promise.resolve(this.agent.getCommands()),
            },
            {
                type: MessageType.ExecuteCommand,
                replyType: MessageType.ExecuteCommandReply,
                handle: (data, context) => this.agent.executeCommand(data, context),
            },
            {
                type: MessageType.OpenSession,
                replyType: MessageType.OpenSessionReply,
                handle: (data, context) => Promise.resolve().then(() => this.agent.openSession(data, context)),
            },
            {
                type: MessageType.CloseSession,
                replyType: MessageType.CloseSessionReply,
                handle: (data, context) => Promise.resolve().then(() => this.agent.closeSession(data, context)),
            },
            {
                type: MessageType.TakeOverSession,
                replyType: MessageType.TakeOverSessionReply,
                handle: (data, context) => Promise.resolve().then(() => this.agent.takeOverSession(data, context)),
            },
            {
                type: MessageType.SetLoadedWafer,
                replyType: MessageType.SetLoadedWaferReply,
                handle: (data, context) => Promise.resolve().then(() => this.agent.setLoadedWafer(data, context)),
            },
            {
                type: MessageType.SetInstalledProbeCard,
                replyType: MessageType.SetInstalledProbeCardReply,
                handle: (data, context) => Promise.resolve().then(() => this.agent.setInstalledProbeCard(data, context)),
            },
        ]
        return definitions
    }

}
