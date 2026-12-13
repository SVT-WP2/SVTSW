import { Injectable } from '@nestjs/common'
import { SvtTestProcessingAgentKafka } from 'svt-ts-types/kafka'

import {
    SvtTestProcessingAgentHandlerDefinition,
    SvtTestProcessingAgentHandlers,
    SvtTestProcessingAgentMessageHandlers,
} from '../../dispatch'
import { SvtTestProcessingAgentStateService } from '../../state'


/**
 * `GetState`: the state document of this moment, with the `seq` of the last event (0 before the first). It reads nothing
 * and makes no event. No user needed.
 */
@Injectable()
@SvtTestProcessingAgentHandlers()
export class SvtTestProcessingAgentStateHandlers implements SvtTestProcessingAgentMessageHandlers {

    constructor(private readonly state: SvtTestProcessingAgentStateService) {
    }

    getHandlerDefinitions(): SvtTestProcessingAgentHandlerDefinition<any, any>[] {
        const getState: SvtTestProcessingAgentHandlerDefinition<
            SvtTestProcessingAgentKafka.GetStateMessageData,
            SvtTestProcessingAgentKafka.GetStateReplyMessageData
        > = {
            type: SvtTestProcessingAgentKafka.MessageType.GetState,
            replyType: SvtTestProcessingAgentKafka.MessageType.GetStateReply,
            handle: () => Promise.resolve({ state: this.state.snapshot() }),
        }
        return [getState]
    }

}
