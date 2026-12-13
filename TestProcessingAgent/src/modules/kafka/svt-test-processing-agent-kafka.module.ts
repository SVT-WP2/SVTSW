import { Module } from '@nestjs/common'
import { TerminusModule } from '@nestjs/terminus'

import { SvtTestProcessingAgentDispatchModule } from '../dispatch'

import { SvtTestProcessingAgentInstanceService } from './svt-test-processing-agent-instance.service'
import { SvtTestProcessingAgentKafkaProducer } from './svt-test-processing-agent-kafka-producer.service'
import { SvtTestProcessingAgentKafkaTopics } from './svt-test-processing-agent-kafka-topics.service'
import { SvtTestProcessingAgentKafkaFactory } from './svt-test-processing-agent-kafka.factory'
import { SvtTestProcessingAgentKafkaHealthIndicator } from './svt-test-processing-agent-kafka.health-indicator'
import { SvtTestProcessingAgentRequestConsumer } from './svt-test-processing-agent-request-consumer.service'


const PROVIDERS = [
    SvtTestProcessingAgentKafkaFactory,
    SvtTestProcessingAgentKafkaTopics,
    SvtTestProcessingAgentKafkaProducer,
    SvtTestProcessingAgentInstanceService,
    SvtTestProcessingAgentRequestConsumer,
    SvtTestProcessingAgentKafkaHealthIndicator,
]

/**
 * The Kafka layer: the topics, the producer, the consumer of requests with its replies, active and standby, and the
 * health indicator of the broker. Nothing connects when the module is made: the start (`SvtTestProcessingAgentLifecycle`)
 * calls each step in its order.
 */
@Module({
    imports: [SvtTestProcessingAgentDispatchModule, TerminusModule],
    providers: PROVIDERS,
    exports: PROVIDERS,
})
export class SvtTestProcessingAgentKafkaModule {
}
