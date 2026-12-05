import { Inject, Injectable, OnModuleInit } from '@nestjs/common'
import { ClientKafka } from '@nestjs/microservices'
import { map, Observable, take, throwError, timeout } from 'rxjs'
import { SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import { sendEpicKafkaRequest } from '../../../common'
import { epicWpAgentReplyData, EpicWpAgentNoReplyError, EpicWpAgentSvc } from '../models'


/**
 * The requests of the BFF to the WP agents, on `svt.wp-agent-next.request` (`Documentation/Kafka/svt.wp-agent-next.kafka.yaml`).
 * Only the agent of the machine that a request names answers it, and a machine with no running agent gets no reply
 * at all: every request has a wait.
 */
@Injectable()
export class EpicWpAgentKafkaService implements OnModuleInit {

    constructor(
        @Inject(EpicWpAgentSvc.SERVICE_NAME) private readonly kafkaClient: ClientKafka,
    ) {
    }

    onModuleInit(): void {
        this.kafkaClient.subscribeToResponseOf(SvtWpAgentNextKafka.TopicName.Request)
    }

    /**
     * Sends `message` with the user of the request (`sendEpicKafkaRequest`), and gives the `data` of a `Success`. A
     * reply with another status is its HTTP error (`epicWpAgentReplyData`). No reply within `waitMs` is an
     * `EpicWpAgentNoReplyError`: the rxjs `timeout` unsubscribes, which removes the pending request from the
     * `ClientKafka`, and a late reply is dropped.
     */
    request<TData extends Record<string, any>>(message: SvtWpAgentNextKafka.AnyRequestMessage, waitMs: number): Observable<TData> {
        const wpMachineName = message.data.wpMachineName
        const topic = SvtWpAgentNextKafka.TopicName.Request
        return sendEpicKafkaRequest<SvtWpAgentNextKafka.ReplyMessage<TData>>(this.kafkaClient, topic, message)
            .pipe(
                timeout({
                    first: waitMs,
                    with: () => throwError(() => new EpicWpAgentNoReplyError(wpMachineName, waitMs)),
                }),
                take(1),
                map((reply) => epicWpAgentReplyData<TData>(reply, wpMachineName)),
            )
    }

}
