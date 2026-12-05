import { Module } from '@nestjs/common'
import { TerminusModule } from '@nestjs/terminus'

import { SvtWpAgentNextDispatchModule } from '../dispatch'

import { SvtWpAgentNextInstanceService } from './svt-wp-agent-next-instance.service'
import { SvtWpAgentNextKafkaProducer } from './svt-wp-agent-next-kafka-producer.service'
import { SvtWpAgentNextKafkaTopics } from './svt-wp-agent-next-kafka-topics.service'
import { SvtWpAgentNextKafkaFactory } from './svt-wp-agent-next-kafka.factory'
import { SvtWpAgentNextKafkaHealthIndicator } from './svt-wp-agent-next-kafka.health-indicator'
import { SvtWpAgentNextRequestConsumer } from './svt-wp-agent-next-request-consumer.service'


const PROVIDERS = [
    SvtWpAgentNextKafkaFactory,
    SvtWpAgentNextKafkaTopics,
    SvtWpAgentNextKafkaProducer,
    SvtWpAgentNextInstanceService,
    SvtWpAgentNextRequestConsumer,
    SvtWpAgentNextKafkaHealthIndicator,
]

/**
 * The Kafka layer: the topics, the producer, the consumer of requests with its replies, active and standby, and the
 * health indicator of the broker. Nothing connects when the module is made: the start (`SvtWpAgentNextLifecycle`)
 * calls each step in its order.
 */
@Module({
    imports: [SvtWpAgentNextDispatchModule, TerminusModule],
    providers: PROVIDERS,
    exports: PROVIDERS,
})
export class SvtWpAgentNextKafkaModule {
}
