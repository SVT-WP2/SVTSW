import { Inject, Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { ClientKafka } from '@nestjs/microservices'
import { logLevel, Partitioners } from 'kafkajs'
import { SvtDbAgentKafka } from 'svt-ts-types/kafka'

import { SvtSupervisorConfig } from '../../config'
import {
    SVT_SUPERVISOR_ID,
    SVT_SUPERVISOR_INSTANCE_ID,
    SvtSupervisorKafkaClientOptions,
    SvtSupervisorKafkaConsumerEvents,
    SvtSupervisorKafkaLink,
    SvtSupervisorObservedClientKafka,
} from '../kafka'

import {
    SVT_SUPERVISOR_DB_NOT_READY,
    SvtSupervisorDbClient,
    SvtSupervisorDbReply,
    SvtSupervisorDbRequestOptions,
} from './svt-supervisor-db-client'


export type SvtSupervisorDbClientOptions = SvtSupervisorKafkaClientOptions

/** What the DB client hears from the consumer of its `ClientKafka`. */
export type SvtSupervisorDbClientConsumerEvents = SvtSupervisorKafkaConsumerEvents

/**
 * The options of the `ClientKafka` of the DB agent. The size limits are those of the BFF's clients of the DB agent
 * (`epic-asics.module.ts`): every client reads every reply of the shared reply topic, also the large lists that other
 * services asked for.
 *
 * The client id is `svt-supervisor` and NestJS appends `-client`. The group id adds the instance id
 * (`svt-supervisor.<instance>-client`): the reply topic has one partition, and a client can send only while its consumer
 * holds it. With one group for both instances of the Supervisor (active and standby), one of the two clients would never
 * get the partition, and an instance that becomes active could be left without a client. The consumer never commits an
 * offset, so the broker forgets the group of an instance that stopped, and a new client starts at the end of the reply
 * topic.
 */
export function buildSvtSupervisorDbClientOptions(instanceId: string, brokers: string[]): SvtSupervisorDbClientOptions {
    return {
        client: {
            clientId: SVT_SUPERVISOR_ID,
            brokers,
            logLevel: logLevel.WARN,
        },
        producer: {
            createPartitioner: Partitioners.DefaultPartitioner,
        },
        consumer: {
            groupId: `${SVT_SUPERVISOR_ID}.${instanceId}`,
            maxBytes: 20971520,
            maxBytesPerPartition: 20971520,
        },
        run: {
            autoCommit: false,
        },
    }
}

/**
 * The client of the DB agent over Kafka: a NestJS `ClientKafka` on `svt.db-agent.request` (`SvtSupervisorKafkaLink`:
 * it connects in the background, tries again every 5 s, is ready once its consumer holds the partition of
 * `svt.db-agent.request.reply`, and replaces a client whose consumer died). A request before it is ready rejects with
 * `The DB client is not ready`; once it is ready it tells the listeners of `onReady`. A request waits at most
 * `SVT_SUPERVISOR_DB_TIMEOUT_MS` for its reply.
 */
@Injectable()
export class SvtSupervisorKafkaDbClient extends SvtSupervisorDbClient {

    private readonly link: SvtSupervisorKafkaLink
    private readonly timeoutMs: number

    constructor(
        configService: ConfigService<SvtSupervisorConfig, true>,
        /** Names the consumer group of this run of the instance. */
        @Inject(SVT_SUPERVISOR_INSTANCE_ID) instanceId: string,
    ) {
        super()
        const brokers = configService.get('kafka', { infer: true }).brokers
        this.timeoutMs = configService.get('dbTimeoutMs', { infer: true })
        this.link = new SvtSupervisorKafkaLink({
            peer: 'the DB agent',
            requestTopic: SvtDbAgentKafka.TopicName.Request,
            notReadyText: SVT_SUPERVISOR_DB_NOT_READY,
            options: () => buildSvtSupervisorDbClientOptions(instanceId, brokers),
            createClient: (options, events) => this.createClient(options, events),
            ready: () => this.notifyReady(),
        }, new Logger(SvtSupervisorKafkaDbClient.name))
    }

    /** The client is connected and its consumer holds its partition of the reply topic. */
    override get isReady(): boolean {
        return this.link.isReady
    }

    override start(): void {
        this.link.start()
    }

    override stop(): Promise<void> {
        return this.link.stop()
    }

    request(
        type: string,
        data: Record<string, unknown>,
        options: SvtSupervisorDbRequestOptions = {},
    ): Promise<SvtSupervisorDbReply> {
        return this.link.request<SvtSupervisorDbReply>(
            { type, data },
            options.userId,
            this.timeoutMs,
            `The DB agent did not answer within ${this.timeoutMs} ms`,
        )
    }

    /** Builds one `ClientKafka`; a test gives a fake. */
    protected createClient(
        options: SvtSupervisorDbClientOptions,
        events: SvtSupervisorDbClientConsumerEvents,
    ): ClientKafka {
        return new SvtSupervisorObservedClientKafka(options, events)
    }

}
