import { Injectable } from '@nestjs/common'
import { SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import { SvtWpAgentNextHandlerDefinition, SvtWpAgentNextHandlers, SvtWpAgentNextMessageHandlers } from '../../dispatch'
import { SvtWpAgentNextSetup } from '../../setup'


import Kafka = SvtWpAgentNextKafka

/** `SetLoadedWafer` and `SetInstalledProbeCard` (#433): the setup of the machine record, by `SvtWpAgentNextSetup`. */
@Injectable()
@SvtWpAgentNextHandlers()
export class SvtWpAgentNextSetupHandlers implements SvtWpAgentNextMessageHandlers {

    constructor(private readonly setup: SvtWpAgentNextSetup) {
    }

    getHandlerDefinitions(): SvtWpAgentNextHandlerDefinition<any, any>[] {
        const setLoadedWafer: SvtWpAgentNextHandlerDefinition<Record<string, unknown>, Kafka.SetLoadedWaferReplyMessageData> = {
            type: Kafka.MessageType.SetLoadedWafer,
            replyType: Kafka.MessageType.SetLoadedWaferReply,
            handle: (data, context) => this.setup.setLoadedWafer(data, context),
        }
        type ProbeCardReply = Kafka.SetInstalledProbeCardReplyMessageData
        const setInstalledProbeCard: SvtWpAgentNextHandlerDefinition<Record<string, unknown>, ProbeCardReply> = {
            type: Kafka.MessageType.SetInstalledProbeCard,
            replyType: Kafka.MessageType.SetInstalledProbeCardReply,
            handle: (data, context) => this.setup.setInstalledProbeCard(data, context),
        }
        return [setLoadedWafer, setInstalledProbeCard]
    }

}
