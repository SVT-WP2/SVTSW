import { Injectable } from '@nestjs/common'
import { SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import { SvtWpAgentNextHandlerDefinition, SvtWpAgentNextHandlers, SvtWpAgentNextMessageHandlers } from '../../dispatch'
import { SvtWpAgentNextStateService } from '../../state'


/** `GetState`: the state document of this moment. It reads nothing from the machine and makes no event. */
@Injectable()
@SvtWpAgentNextHandlers()
export class SvtWpAgentNextStateHandlers implements SvtWpAgentNextMessageHandlers {

    constructor(private readonly state: SvtWpAgentNextStateService) {
    }

    getHandlerDefinitions(): SvtWpAgentNextHandlerDefinition<any, any>[] {
        const getState: SvtWpAgentNextHandlerDefinition<
            SvtWpAgentNextKafka.GetStateMessageData,
            SvtWpAgentNextKafka.GetStateReplyMessageData
        > = {
            type: SvtWpAgentNextKafka.MessageType.GetState,
            replyType: SvtWpAgentNextKafka.MessageType.GetStateReply,
            handle: () => Promise.resolve({ state: this.state.snapshot() }),
        }
        return [getState]
    }

}
