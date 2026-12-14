import { Injectable, Logger } from '@nestjs/common'
import { Partitioners, Producer, ProducerRecord } from 'kafkajs'

import { SvtSupervisorKafkaFactory } from './svt-supervisor-kafka.factory'
import { SVT_SUPERVISOR_RETRY_MS } from './svt-supervisor-kafka.models'
import { errorText, keepTrying, SvtSupervisorPause } from './svt-supervisor-retry'


/**
 * The one producer of the Supervisor: the replies and the state events. kafkajs reconnects it by itself while the
 * Supervisor runs; a record that cannot be sent is the caller's to log, never a reason to stop.
 */
@Injectable()
export class SvtSupervisorKafkaProducer {

    private readonly logger = new Logger(SvtSupervisorKafkaProducer.name)
    private readonly pause = new SvtSupervisorPause()
    private producer?: Producer
    private stopped = false

    constructor(private readonly kafkaFactory: SvtSupervisorKafkaFactory) {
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
        }, { logger: this.logger, everyMs: SVT_SUPERVISOR_RETRY_MS, isStopped: () => this.stopped, pause: this.pause })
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
