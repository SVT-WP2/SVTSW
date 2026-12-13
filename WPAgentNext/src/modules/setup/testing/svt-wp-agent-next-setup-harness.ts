import { SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import { SvtWpAgentNextCommandList } from '../../commands'
import { SvtWpAgentNextSessionsHarness, SvtWpAgentNextSessionsHarnessOptions } from '../../sessions/testing'
import { SvtWpAgentNextSetup } from '../svt-wp-agent-next-setup.service'


import Kafka = SvtWpAgentNextKafka

/**
 * The setup messages (#433) in memory, for the unit specs: the sessions harness (the pipeline of `ExecuteCommand`, the
 * sessions, the fake tool and the fake DB client, whose setup and alignments follow the rules of #427), with nothing
 * loaded and no session open, plus `SvtWpAgentNextSetup` and its two messages on the same dispatcher. A spec reads the DB
 * ({@link readDb}) and opens a session first.
 */
export class SvtWpAgentNextSetupHarness extends SvtWpAgentNextSessionsHarness {

    readonly setup: SvtWpAgentNextSetup

    constructor(list: SvtWpAgentNextCommandList, options: SvtWpAgentNextSessionsHarnessOptions = {}) {
        super(list, options)
        this.setup = new SvtWpAgentNextSetup(
            this.configService,
            this.state,
            this.reader,
            this.db,
            this.requirements,
            this.slot,
            this.sessions,
            this.alignments,
            this.instance,
        )
        this.dispatcher.register({
            type: Kafka.MessageType.SetLoadedWafer,
            replyType: Kafka.MessageType.SetLoadedWaferReply,
            handle: (data: Record<string, unknown>, context) => this.setup.setLoadedWafer(data, context),
        })
        this.dispatcher.register({
            type: Kafka.MessageType.SetInstalledProbeCard,
            replyType: Kafka.MessageType.SetInstalledProbeCardReply,
            handle: (data: Record<string, unknown>, context) => this.setup.setInstalledProbeCard(data, context),
        })
    }

}
