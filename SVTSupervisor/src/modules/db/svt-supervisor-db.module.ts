import { Module } from '@nestjs/common'

import { SvtSupervisorKafkaModule } from '../kafka'

import { SvtSupervisorDbClient } from './svt-supervisor-db-client'
import { SvtSupervisorKafkaDbClient } from './svt-supervisor-kafka-db-client'


/**
 * The client of the DB agent (the DI token `SvtSupervisorDbClient`). Nothing of this ticket reads the DB by itself: the
 * users service reads a user for a request. #486 adds the queue.
 */
@Module({
    // The id of the run of the instance (SVT_SUPERVISOR_INSTANCE_ID) names the group of the client.
    imports: [SvtSupervisorKafkaModule],
    providers: [{ provide: SvtSupervisorDbClient, useClass: SvtSupervisorKafkaDbClient }],
    exports: [SvtSupervisorDbClient],
})
export class SvtSupervisorDbModule {
}
