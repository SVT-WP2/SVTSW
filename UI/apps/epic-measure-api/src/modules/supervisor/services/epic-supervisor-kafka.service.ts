import { Inject, Injectable, OnModuleInit } from '@nestjs/common'
import { ClientKafka } from '@nestjs/microservices'
import { map, Observable, take, throwError, timeout } from 'rxjs'
import { SvtSupervisorKafka } from 'svt-ts-types/kafka'

import { sendEpicKafkaRequest } from '../../../common'
import { epicSupervisorReplyData, EpicSupervisorNoReplyError, EpicSupervisorSvc } from '../models'


/**
 * The requests of the BFF to the Supervisor, on `svt.supervisor.request` (`Documentation/Kafka/svt.supervisor.kafka.yaml`),
 * through the one `ClientKafka` of the module. No Supervisor may run, and then nobody replies: every request has a wait.
 */
@Injectable()
export class EpicSupervisorKafkaService implements OnModuleInit {

    constructor(
        @Inject(EpicSupervisorSvc.SERVICE_NAME) private readonly kafkaClient: ClientKafka,
    ) {
    }

    /** The replies of the Supervisor (`svt.supervisor.request.reply`): NestJS refuses to send to a topic whose replies it does not read. */
    onModuleInit(): void {
        this.kafkaClient.subscribeToResponseOf(SvtSupervisorKafka.TopicName.Request)
    }

    /**
     * Sends `message` to the Supervisor with the user of the request (`sendEpicKafkaRequest`: the header `svt_userId`),
     * and gives the `data` of a `Success`. A reply with another status is its HTTP error (`epicSupervisorReplyData`).
     * No reply within `waitMs` is an `EpicSupervisorNoReplyError`: the rxjs `timeout` unsubscribes, which removes the
     * pending request from the `ClientKafka`, and a late reply is dropped.
     */
    request<TData extends Record<string, any>>(message: SvtSupervisorKafka.AnyRequestMessage, waitMs: number): Observable<TData> {
        const topic = SvtSupervisorKafka.TopicName.Request
        return sendEpicKafkaRequest<SvtSupervisorKafka.ReplyMessage<TData>>(this.kafkaClient, topic, message)
            .pipe(
                timeout({
                    first: waitMs,
                    with: () => throwError(() => new EpicSupervisorNoReplyError(waitMs)),
                }),
                take(1),
                map((reply) => epicSupervisorReplyData<TData>(reply)),
            )
    }

}
