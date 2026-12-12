import { Injectable, Logger } from '@nestjs/common'
import { Partitioners, Producer, ProducerRecord } from 'kafkajs'

import { SvtTestProcessingAgentKafkaFactory } from './svt-test-processing-agent-kafka.factory'
import { SVT_TEST_PROCESSING_AGENT_RETRY_MS } from './svt-test-processing-agent-kafka.models'
import { errorText, keepTrying, SvtTestProcessingAgentPause } from './svt-test-processing-agent-retry'


/**
 * The one producer of the agent: the replies and the state events. kafkajs reconnects it by itself while the agent runs;
 * a record that cannot be sent is the caller's to log, never a reason to stop.
 */
@Injectable()
export class SvtTestProcessingAgentKafkaProducer {

    private readonly logger = new Logger(SvtTestProcessingAgentKafkaProducer.name)
    private readonly pause = new SvtTestProcessingAgentPause()
    private producer?: Producer
    private stopped = false

    constructor(private readonly kafkaFactory: SvtTestProcessingAgentKafkaFactory) {
    }

    get isConnected(): boolean {
        return this.producer !== undefined
    }

    /** Connects; while the broker does not answer, tries again every 5 s. Resolves once connected, or when stopped. */
    async connect(): Promise<void> {
        this.stopped = false
        await keepTrying('Connecting the producer', async () => {
            const producer = this.kafkaFactory.create().producer({ createPartitioner: Partitioners.DefaultPartitioner })
            try {
                await producer.connect()
            }
            catch (error) {
                await producer.disconnect().catch(() => undefined)
                throw error
            }
            this.producer = producer
        }, { logger: this.logger, everyMs: SVT_TEST_PROCESSING_AGENT_RETRY_MS, isStopped: () => this.stopped, pause: this.pause })
    }

    /** Sends one record. Rejects when the producer is not connected or the broker does not take it. */
    async send(record: ProducerRecord): Promise<void> {
        if (!this.producer) {
            throw new Error('The producer is not connected')
        }
        await this.producer.send(record)
    }

    async disconnect(): Promise<void> {
        this.stopped = true
        this.pause.cancel()
        const producer = this.producer
        this.producer = undefined
        await producer?.disconnect()
            .catch((error: unknown) => this.logger.debug(`The producer did not disconnect cleanly: ${errorText(error)}`))
    }

}
