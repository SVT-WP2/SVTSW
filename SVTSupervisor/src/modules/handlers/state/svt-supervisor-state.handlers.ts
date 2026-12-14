import { Injectable } from '@nestjs/common'
import { SvtSupervisorKafka } from 'svt-ts-types/kafka'

import { SvtSupervisorHandlerDefinition, SvtSupervisorHandlers, SvtSupervisorMessageHandlers } from '../../dispatch'
import { SvtSupervisorStateService } from '../../state'


/**
 * `GetState`: the state document of this moment, with the `seq` of the last event (0 before the first). It reads nothing
 * and makes no event. No user needed. A standby instance gets no request (it does not hold the partition), so the answer
 * is always the one of the active Supervisor.
 */
@Injectable()
@SvtSupervisorHandlers()
export class SvtSupervisorStateHandlers implements SvtSupervisorMessageHandlers {

    constructor(private readonly state: SvtSupervisorStateService) {
    }

    getHandlerDefinitions(): SvtSupervisorHandlerDefinition<any, any>[] {
        const getState: SvtSupervisorHandlerDefinition<
            SvtSupervisorKafka.GetStateMessageData,
            SvtSupervisorKafka.GetStateReplyMessageData
        > = {
            type: SvtSupervisorKafka.MessageType.GetState,
            replyType: SvtSupervisorKafka.MessageType.GetStateReply,
            handle: () => Promise.resolve({ state: this.state.snapshot() }),
        }
        return [getState]
    }

}
