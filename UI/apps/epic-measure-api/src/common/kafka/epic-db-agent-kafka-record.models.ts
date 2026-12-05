import { ClientKafka } from '@nestjs/microservices'
import { Observable } from 'rxjs'
import { EpicKafkaMessage, SvtDbAgentKafka } from 'svt-ts-types/kafka'

import { EpicKafkaRecord, sendEpicKafkaRequest, toEpicKafkaRecord } from './epic-kafka-request.models'


/** A Kafka record of a request to the DB agent: see `EpicKafkaRecord`. */
export type EpicDbAgentKafkaRecord = EpicKafkaRecord

/**
 * The record of a request to the DB agent: the message as JSON, and the header `svt_userId` with the user of the
 * request context in which it is called (ticket 392, D9). Without a user (the log-in, a request at boot) the record
 * has no header at all: the DB agent refuses a header without a valid value. Services send through
 * `sendEpicDbAgentRequest`, which calls it.
 */
export function toEpicDbAgentKafkaRecord(message: EpicKafkaMessage): EpicDbAgentKafkaRecord {
    return toEpicKafkaRecord(message)
}

/**
 * Sends a request to the DB agent (`svt.db-agent.request`) and returns its reply: `sendEpicKafkaRequest` with the
 * topic of the DB agent. Every service of the BFF that talks to the DB agent sends through it.
 *
 * - The record (with `svt_userId`) is made when this function is called, in the context of the caller.
 * - The reply is delivered in that same context. A request sent while reacting to the reply (a `switchMap` on the
 *   returned Observable) therefore carries the user of the HTTP request that started the chain, and no header when
 *   that request had no user, whatever request the Kafka client served first.
 */
export function sendEpicDbAgentRequest<TReply>(client: ClientKafka, message: EpicKafkaMessage): Observable<TReply> {
    return sendEpicKafkaRequest<TReply>(client, SvtDbAgentKafka.TopicName.Request, message)
}
