import { Module } from '@nestjs/common'

import { SvtWpAgentNextKafkaModule } from '../kafka'
import { SvtWpAgentNextStateModule } from '../state'

import { SvtWpAgentNextDbClient } from './svt-wp-agent-next-db-client'
import { SvtWpAgentNextDbReader } from './svt-wp-agent-next-db-reader.service'
import { SvtWpAgentNextKafkaDbClient } from './svt-wp-agent-next-kafka-db-client'


/** The client of the DB agent (the DI token `SvtWpAgentNextDbClient`) and the periodic read of the machine's data. */
@Module({
    imports: [SvtWpAgentNextKafkaModule, SvtWpAgentNextStateModule],
    providers: [
        { provide: SvtWpAgentNextDbClient, useClass: SvtWpAgentNextKafkaDbClient },
        SvtWpAgentNextDbReader,
    ],
    exports: [SvtWpAgentNextDbClient, SvtWpAgentNextDbReader],
})
export class SvtWpAgentNextDbModule {
}
