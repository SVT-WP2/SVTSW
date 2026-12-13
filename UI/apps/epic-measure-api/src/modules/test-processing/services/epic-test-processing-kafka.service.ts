import { Inject, Injectable, OnModuleInit, ServiceUnavailableException } from '@nestjs/common'
import { ClientKafka } from '@nestjs/microservices'
import { mapEpicKafkaMessageData } from 'epic/entities'
import { map, Observable, take, throwError, timeout } from 'rxjs'
import { EpicKafkaMessage, EpicKafkaReplyMessage, SvtDbAgentKafka, SvtTestProcessingAgentKafka } from 'svt-ts-types/kafka'

import { sendEpicDbAgentRequest, sendEpicKafkaRequest } from '../../../common'
import { epicTestProcessingReplyData, EpicTestProcessingNoReplyError, EpicTestProcessingSvc } from '../models'


/**
 * The requests of the BFF to the agents of the test setups, on `svt.test-processing-agent.request`
 * (`Documentation/Kafka/svt.test-processing-agent.kafka.yaml`), and its reads of the DB agent (the setup of a test),
 * through the one `ClientKafka` of the module. Only the agent of the setup that a request names answers it, and a setup
 * with no running agent gets no reply at all: every request has a wait.
 */
@Injectable()
export class EpicTestProcessingKafkaService implements OnModuleInit {

    constructor(
        @Inject(EpicTestProcessingSvc.SERVICE_NAME) private readonly kafkaClient: ClientKafka,
    ) {
    }

    /** The replies of the agents, and those of the DB agent: NestJS refuses to send to a topic whose replies it does not read. */
    onModuleInit(): void {
        this.kafkaClient.subscribeToResponseOf(SvtTestProcessingAgentKafka.TopicName.Request)
        this.kafkaClient.subscribeToResponseOf(SvtDbAgentKafka.TopicName.Request)
    }

    /**
     * Sends `message` to the agent of `message.data.testSetupId` with the user of the request (`sendEpicKafkaRequest`),
     * and gives the `data` of a `Success`. A reply with another status is its HTTP error (`epicTestProcessingReplyData`).
     * No reply within `waitMs` is an `EpicTestProcessingNoReplyError`: the rxjs `timeout` unsubscribes, which removes the
     * pending request from the `ClientKafka`, and a late reply is dropped.
     */
    request<TData extends Record<string, any>>(message: SvtTestProcessingAgentKafka.AnyRequestMessage, waitMs: number): Observable<TData> {
        const testSetupId = message.data.testSetupId
        const topic = SvtTestProcessingAgentKafka.TopicName.Request
        return sendEpicKafkaRequest<SvtTestProcessingAgentKafka.ReplyMessage<TData>>(this.kafkaClient, topic, message)
            .pipe(
                timeout({
                    first: waitMs,
                    with: () => throwError(() => new EpicTestProcessingNoReplyError(testSetupId, waitMs)),
                }),
                take(1),
                map((reply) => epicTestProcessingReplyData<TData>(reply, testSetupId)),
            )
    }

    /**
     * Sends `message` to the DB agent with the user of the request (`sendEpicDbAgentRequest`), and gives the `data` of a
     * `Success` (the caller checks it); a reply with another status is thrown as it came (for `processKafkaReplyError`).
     * No reply within `waitMs` is a `503` with `noReplyMessage`.
     */
    readDb<TData extends Record<string, any>>(message: EpicKafkaMessage, waitMs: number, noReplyMessage: string): Observable<TData> {
        return sendEpicDbAgentRequest<EpicKafkaReplyMessage<TData>>(this.kafkaClient, message)
            .pipe(
                timeout({
                    first: waitMs,
                    with: () => throwError(() => new ServiceUnavailableException(noReplyMessage)),
                }),
                take(1),
                mapEpicKafkaMessageData<EpicKafkaReplyMessage<TData>>(),
            )
    }

}
