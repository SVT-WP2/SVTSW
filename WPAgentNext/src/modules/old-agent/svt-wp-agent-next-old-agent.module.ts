import { Module } from '@nestjs/common'

import { SvtWpAgentNextCommandPipelineModule } from '../commands/pipeline'
import { SvtWpAgentNextKafkaModule } from '../kafka'
import { SvtWpAgentNextStateModule } from '../state'

import { SvtWpAgentNextHeartbeatConsumer } from './svt-wp-agent-next-heartbeat-consumer.service'
import { SvtWpAgentNextOldAgentGuard } from './svt-wp-agent-next-old-agent-guard.service'


/**
 * The guard against the old WPAgent (#431): the consumer of its heartbeats, `oldAgent` of the state and the check
 * `noOldAgent`. The mock agent does not use it: its `_Mock oldAgent` plays an old listener.
 */
@Module({
    imports: [SvtWpAgentNextKafkaModule, SvtWpAgentNextStateModule, SvtWpAgentNextCommandPipelineModule],
    providers: [SvtWpAgentNextHeartbeatConsumer, SvtWpAgentNextOldAgentGuard],
    exports: [SvtWpAgentNextHeartbeatConsumer, SvtWpAgentNextOldAgentGuard],
})
export class SvtWpAgentNextOldAgentModule {
}
