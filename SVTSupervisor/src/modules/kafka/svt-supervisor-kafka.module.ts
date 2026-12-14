import { Module } from '@nestjs/common'
import { TerminusModule } from '@nestjs/terminus'

import { SvtSupervisorDispatchModule } from '../dispatch'

import { SvtSupervisorInstanceService } from './svt-supervisor-instance.service'
import { SvtSupervisorKafkaProducer } from './svt-supervisor-kafka-producer.service'
import { SvtSupervisorKafkaTopics } from './svt-supervisor-kafka-topics.service'
import { SvtSupervisorKafkaFactory } from './svt-supervisor-kafka.factory'
import { SvtSupervisorKafkaHealthIndicator } from './svt-supervisor-kafka.health-indicator'
import { newSvtSupervisorInstanceId, SVT_SUPERVISOR_INSTANCE_ID } from './svt-supervisor-kafka.models'
import { SvtSupervisorRequestConsumer } from './svt-supervisor-request-consumer.service'


const PROVIDERS = [
    { provide: SVT_SUPERVISOR_INSTANCE_ID, useFactory: newSvtSupervisorInstanceId },
    SvtSupervisorKafkaFactory,
    SvtSupervisorKafkaTopics,
    SvtSupervisorKafkaProducer,
    SvtSupervisorInstanceService,
    SvtSupervisorRequestConsumer,
    SvtSupervisorKafkaHealthIndicator,
]

/**
 * The Kafka layer: the topics, the producer, the consumer of requests with its replies, active and standby, the health
 * indicator of the broker, and the id of this run of the instance (`SVT_SUPERVISOR_INSTANCE_ID`). Nothing connects when
 * the module is made: the start (`SvtSupervisorLifecycle`) calls each step in its order.
 */
@Module({
    imports: [SvtSupervisorDispatchModule, TerminusModule],
    providers: PROVIDERS,
    exports: PROVIDERS,
})
export class SvtSupervisorKafkaModule {
}
