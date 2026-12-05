import { Module } from '@nestjs/common'

import { SvtWpAgentNextKafkaModule } from '../kafka'

import { SvtWpAgentNextStatePublisher } from './svt-wp-agent-next-state-publisher.service'
import { SvtWpAgentNextStateService } from './svt-wp-agent-next-state.service'


/** The state document and its publisher. */
@Module({
    imports: [SvtWpAgentNextKafkaModule],
    providers: [SvtWpAgentNextStateService, SvtWpAgentNextStatePublisher],
    exports: [SvtWpAgentNextStateService, SvtWpAgentNextStatePublisher],
})
export class SvtWpAgentNextStateModule {
}
