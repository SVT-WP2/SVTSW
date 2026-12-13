import { ClientKafka } from '@nestjs/microservices'
import { Observable } from 'rxjs'
import { EpicKafkaMessage, SvtKafkaHeader } from 'svt-ts-types/kafka'

import { EpicRequestContext } from '../request-context'


/**
 * A Kafka record as `ClientKafka.send` takes it. NestJS treats an object with a `value` key as a record and sends its
 * `headers` (`KafkaRequestSerializer`), next to the headers of the request-reply convention that it adds itself.
 */
export type EpicKafkaRecord = {
    value: string
    headers?: Record<string, string>
}

/**
 * The record of a request to a Kafka service of the BFF (the DB agent, the WP agent): the message as JSON, and the
 * header `svt_userId` with the user of the request context in which it is called (ticket 392, D9). Without a user (the
 * log-in, a request at boot) the record has no header at all: the agents refuse a header without a valid value.
 * NestJS would send a class instance as `[object Object]` (its serializer encodes plain objects only), so the value is
 * the JSON here.
 */
export function toEpicKafkaRecord(message: EpicKafkaMessage): EpicKafkaRecord {
    const value = JSON.stringify(message)
    const userId = EpicRequestContext.getUserId()
    if (userId === undefined) {
        return { value }
    }
    return { value, headers: { [SvtKafkaHeader.UserId]: String(userId) } }
}

/**
 * Sends a request to the request topic `topic` and returns its reply. Every Kafka request of the BFF goes through it,
 * never through a bare `ClientKafka.send`; the DB agent's through `sendEpicDbAgentRequest`. The client must have
 * subscribed to the replies of `topic` (`subscribeToResponseOf`).
 *
 * - The record (with `svt_userId`) is made when this function is called, in the context of the caller.
 * - The reply is delivered in that same context. A request sent while reacting to the reply (a `switchMap` on the
 *   returned Observable) therefore carries the user of the HTTP request that started the chain, and no header when
 *   that request had no user, whatever request the Kafka client served first.
 * - It waits for ever. A caller that may get no reply ends the wait with the rxjs `timeout`: unsubscribing removes the
 *   pending request from the `ClientKafka`, and a late reply is dropped.
 */
export function sendEpicKafkaRequest<TReply>(client: ClientKafka, topic: string, message: EpicKafkaMessage): Observable<TReply> {
    const record = toEpicKafkaRecord(message)
    const context = EpicRequestContext.capture()
    return client.send<TReply>(topic, record)
        .pipe(
            EpicRequestContext.deliverIn(context),
        )
}
