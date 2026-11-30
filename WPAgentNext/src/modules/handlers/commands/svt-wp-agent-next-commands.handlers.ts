import { Injectable } from '@nestjs/common'
import { SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import { SvtWpAgentNextHandlerDefinition, SvtWpAgentNextHandlers, SvtWpAgentNextMessageHandlers } from '../../dispatch'
import { SvtWpAgentNextToolCommands } from '../../tool'


/**
 * `GetCommands`: the commands that `ExecuteCommand` takes, built from the tool's `describe` (`SvtWpAgentNextToolCommands`).
 * While `describe` has never worked, the three commands of the agent with `toolVersion: null`. No user needed.
 */
@Injectable()
@SvtWpAgentNextHandlers()
export class SvtWpAgentNextCommandsHandlers implements SvtWpAgentNextMessageHandlers {

    constructor(private readonly commands: SvtWpAgentNextToolCommands) {
    }

    getHandlerDefinitions(): SvtWpAgentNextHandlerDefinition<any, any>[] {
        const getCommands: SvtWpAgentNextHandlerDefinition<
            SvtWpAgentNextKafka.GetCommandsMessageData,
            SvtWpAgentNextKafka.GetCommandsReplyMessageData
        > = {
            type: SvtWpAgentNextKafka.MessageType.GetCommands,
            replyType: SvtWpAgentNextKafka.MessageType.GetCommandsReply,
            handle: () => Promise.resolve(this.commands.commands()),
        }
        return [getCommands]
    }

}
