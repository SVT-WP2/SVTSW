import { randomUUID } from 'node:crypto'

import { Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { ClientKafka, KafkaOptions } from '@nestjs/microservices'
import { logLevel, Partitioners } from 'kafkajs'
import { firstValueFrom, throwError, timeout } from 'rxjs'
import { SvtDbAgentKafka, SvtKafkaHeader } from 'svt-ts-types/kafka'

import { SvtWpAgentNextConfig } from '../../config'
import { errorText, SVT_WP_AGENT_NEXT_RETRY_MS, svtWpAgentNextClientId, svtWpAgentNextGroupId, SvtWpAgentNextPause } from '../kafka'

import {
    SVT_WP_AGENT_NEXT_DB_NOT_READY,
    SvtWpAgentNextDbClient,
    SvtWpAgentNextDbReply,
    SvtWpAgentNextDbRequestOptions,
} from './svt-wp-agent-next-db-client'


/**
 * The options of the `ClientKafka` of the DB agent. The size limits are those of the BFF's clients of the DB agent
 * (`epic-asics.module.ts`): every client reads every reply of the shared reply topic, also the large lists that other
 * services asked for.
 *
 * The client id is `svt-wp-agent-next.<machine>` and NestJS appends `-client`. The group id adds the instance id
 * (`svt-wp-agent-next.<machine>.<instance>-client`): the reply topic has one partition, and a client can send only while
 * its consumer holds it. With one group for both instances of one machine (active and standby), one of the two clients
 * would never get the partition, and an instance that becomes active could be left without a client. The consumer never
 * commits an offset, so the broker forgets the group of an instance that stopped, and a new client starts at the end of
 * the reply topic.
 */
export function buildSvtWpAgentNextDbClientOptions(
    machineName: string,
    instanceId: string,
    brokers: string[],
): NonNullable<KafkaOptions['options']> {
    return {
        client: {
            clientId: svtWpAgentNextClientId(machineName),
            brokers,
            logLevel: logLevel.WARN,
        },
        producer: {
            createPartitioner: Partitioners.DefaultPartitioner,
        },
        consumer: {
            groupId: `${svtWpAgentNextGroupId(machineName)}.${instanceId}`,
            maxBytes: 20971520,
            maxBytesPerPartition: 20971520,
        },
        run: {
            autoCommit: false,
        },
    }
}

/**
 * The client of the DB agent over Kafka: a NestJS `ClientKafka` on `svt.db-agent.request`. A `ClientKafka` cannot send
 * until its consumer holds a partition of its reply topic, so the client connects in the background, tries again every
 * 5 s, and never delays the start of the agent. A request before it is ready rejects with `The DB client is not ready`.
 *
 * A `ClientKafka` whose `connect()` failed keeps the failed promise (it answers every later `connect()` with it), so each
 * attempt builds a new client.
 */
@Injectable()
export class SvtWpAgentNextKafkaDbClient extends SvtWpAgentNextDbClient {

    private readonly logger = new Logger(SvtWpAgentNextKafkaDbClient.name)
    private readonly pause = new SvtWpAgentNextPause()
    private readonly machineName: string
    private readonly brokers: string[]
    private readonly timeoutMs: number
    /** Names the consumer group of this run of the agent. */
    private readonly instanceId = randomUUID().slice(0, 8)
    private client?: ClientKafka
    private stopped = true

    constructor(configService: ConfigService<SvtWpAgentNextConfig, true>) {
        super()
        this.machineName = configService.get('machineName', { infer: true })
        this.brokers = configService.get('kafka', { infer: true }).brokers
        this.timeoutMs = configService.get('dbTimeoutMs', { infer: true })
    }

    /** The client is connected and its consumer holds its partition of the reply topic. */
    get isReady(): boolean {
        return this.client?.getConsumerAssignments()[SvtDbAgentKafka.TopicName.RequestReply] !== undefined
    }

    override start(): void {
        if (!this.stopped) {
            return
        }
        this.stopped = false
        void this.connect()
    }

    override async stop(): Promise<void> {
        this.stopped = true
        this.pause.cancel()
        await this.drop()
    }

    async request(
        type: string,
        data: Record<string, unknown>,
        options: SvtWpAgentNextDbRequestOptions = {},
    ): Promise<SvtWpAgentNextDbReply> {
        const client = this.client
        if (!client || !this.isReady) {
            throw new Error(SVT_WP_AGENT_NEXT_DB_NOT_READY)
        }
        const message = { type, data }
        const record = options.userId === undefined
            ? message
            : { value: message, headers: { [SvtKafkaHeader.UserId]: String(options.userId) } }
        return firstValueFrom(client.send<SvtWpAgentNextDbReply>(SvtDbAgentKafka.TopicName.Request, record).pipe(
            timeout({
                first: this.timeoutMs,
                with: () => throwError(() => new Error(`The DB agent did not answer within ${this.timeoutMs} ms`)),
            }),
        ))
    }

    private async connect(): Promise<void> {
        for (;;) {
            if (this.stopped) {
                return
            }
            const client = new ClientKafka(buildSvtWpAgentNextDbClientOptions(this.machineName, this.instanceId, this.brokers))
            client.subscribeToResponseOf(SvtDbAgentKafka.TopicName.Request)
            this.client = client
            try {
                await client.connect()
                this.logger.log(
                    `The client of the DB agent is connected; it can send once it holds ${SvtDbAgentKafka.TopicName.RequestReply}`,
                )
                return
            }
            catch (error) {
                this.logger.warn(`The client of the DB agent could not connect (${errorText(error)}): trying again in 5 s`)
                await this.drop()
            }
            await this.pause.wait(SVT_WP_AGENT_NEXT_RETRY_MS)
        }
    }

    private async drop(): Promise<void> {
        const client = this.client
        this.client = undefined
        await client?.close()
            .catch((error: unknown) => this.logger.debug(`The client of the DB agent did not close cleanly: ${errorText(error)}`))
    }

}
