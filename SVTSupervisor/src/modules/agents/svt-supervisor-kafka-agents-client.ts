import { Inject, Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { ClientKafka } from '@nestjs/microservices'
import { logLevel, Partitioners } from 'kafkajs'
import { SvtTestProcessingAgentKafka } from 'svt-ts-types/kafka'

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
    SVT_SUPERVISOR_AGENTS_NOT_READY,
    SvtSupervisorAgentReply,
    SvtSupervisorAgentRequestOptions,
    SvtSupervisorAgentsClient,
} from './svt-supervisor-agents-client'
import { SVT_SUPERVISOR_AGENTS_MAX_WAIT_MS } from './svt-supervisor-agents.models'


/** The start of the consumer group of the client of the agents: `svt-supervisor.agents.<instance id>` (NestJS adds `-client`). */
export const SVT_SUPERVISOR_AGENTS_CLIENT_GROUP_PREFIX = `${SVT_SUPERVISOR_ID}.agents.`

/**
 * The options of the `ClientKafka` of the agents. The client id is `svt-supervisor-agents` and NestJS appends `-client`.
 * The group is one per run of the instance (`svt-supervisor.agents.<instance id>-client`), for the reason of the client
 * of the DB agent: the reply topic has one partition, and a client can send only while its consumer holds it. One
 * consumer reads every reply of `svt.test-processing-agent.request.reply` (the BFF's too) for all requests; a fetch waits
 * at most 1 s, so that the stop does not wait long for it. It never commits an offset.
 */
export function buildSvtSupervisorAgentsClientOptions(instanceId: string, brokers: string[]): SvtSupervisorKafkaClientOptions {
    return {
        client: {
            clientId: `${SVT_SUPERVISOR_ID}-agents`,
            brokers,
            logLevel: logLevel.WARN,
        },
        producer: {
            createPartitioner: Partitioners.DefaultPartitioner,
        },
        consumer: {
            groupId: `${SVT_SUPERVISOR_AGENTS_CLIENT_GROUP_PREFIX}${instanceId}`,
            maxWaitTimeInMs: SVT_SUPERVISOR_AGENTS_MAX_WAIT_MS,
        },
        run: {
            autoCommit: false,
        },
    }
}

/**
 * The client of the agents of the test setups over Kafka: a NestJS `ClientKafka` on `svt.test-processing-agent.request`,
 * built like the client of the DB agent (`SvtSupervisorKafkaLink`: it connects in the background, tries again every 5 s,
 * is ready once its consumer holds the partition of `svt.test-processing-agent.request.reply`, and replaces a client whose
 * consumer died). One consumer of the reply topic for all requests; never a new group per request. A request before it
 * is ready rejects with `The client of the agents is not ready`; a request waits for its reply as long as the caller
 * says (`waitMs`).
 */
@Injectable()
export class SvtSupervisorKafkaAgentsClient extends SvtSupervisorAgentsClient {

    private readonly link: SvtSupervisorKafkaLink

    constructor(
        configService: ConfigService<SvtSupervisorConfig, true>,
        /** Names the consumer group of this run of the instance. */
        @Inject(SVT_SUPERVISOR_INSTANCE_ID) instanceId: string,
    ) {
        super()
        const brokers = configService.get('kafka', { infer: true }).brokers
        this.link = new SvtSupervisorKafkaLink({
            peer: 'the agents',
            requestTopic: SvtTestProcessingAgentKafka.TopicName.Request,
            notReadyText: SVT_SUPERVISOR_AGENTS_NOT_READY,
            options: () => buildSvtSupervisorAgentsClientOptions(instanceId, brokers),
            createClient: (options, events) => this.createClient(options, events),
            ready: () => this.notifyReady(),
        }, new Logger(SvtSupervisorKafkaAgentsClient.name))
    }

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
        type: SvtTestProcessingAgentKafka.MessageType,
        data: SvtTestProcessingAgentKafka.SetupRequestData & Record<string, unknown>,
        options: SvtSupervisorAgentRequestOptions,
    ): Promise<SvtSupervisorAgentReply> {
        return this.link.request<SvtSupervisorAgentReply>(
            { type, data },
            options.userId,
            options.waitMs,
            `The agent of test setup ${data.testSetupId} did not answer within ${options.waitMs} ms`,
        )
    }

    /** Builds one `ClientKafka`; a test gives a fake. */
    protected createClient(options: SvtSupervisorKafkaClientOptions, events: SvtSupervisorKafkaConsumerEvents): ClientKafka {
        return new SvtSupervisorObservedClientKafka(options, events)
    }

}
