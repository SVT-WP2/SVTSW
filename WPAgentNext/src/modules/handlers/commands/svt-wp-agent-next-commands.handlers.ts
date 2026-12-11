import { Injectable } from '@nestjs/common'
import { SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import { SvtWpAgentNextCommandPipeline } from '../../commands/pipeline'
import { SvtWpAgentNextHandlerDefinition, SvtWpAgentNextHandlers, SvtWpAgentNextMessageHandlers } from '../../dispatch'
import { SvtWpAgentNextToolCommands } from '../../tool'


/**
 * `GetCommands`: the commands that `ExecuteCommand` takes, built from the tool's `describe` (`SvtWpAgentNextToolCommands`).
 * While `describe` has never worked, the command of the agent (`RestartTool`) with `toolVersion: null`. No user needed.
 *
 * `ExecuteCommand` (#430): one command of that list, run by `SvtWpAgentNextCommandPipeline`.
 */
@Injectable()
@SvtWpAgentNextHandlers()
export class SvtWpAgentNextCommandsHandlers implements SvtWpAgentNextMessageHandlers {

    constructor(
        private readonly commands: SvtWpAgentNextToolCommands,
        private readonly pipeline: SvtWpAgentNextCommandPipeline,
    ) {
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
        const executeCommand: SvtWpAgentNextHandlerDefinition<
            Record<string, unknown>,
            SvtWpAgentNextKafka.ExecuteCommandReplyMessageData
        > = {
            type: SvtWpAgentNextKafka.MessageType.ExecuteCommand,
            replyType: SvtWpAgentNextKafka.MessageType.ExecuteCommandReply,
            handle: (data, context) => this.pipeline.execute(data, context),
        }
        return [getCommands, executeCommand]
    }

}
