import {
    EPIC_TEST_PROCESSING_REPLY_CODE,
    EpicDateTimeString,
    EpicTestProcessingPhase,
    EpicTestProcessingReplyStatus,
    EpicTestProcessingState,
} from 'svt-ts-types'

import { EpicKafkaMessageClass } from '../../common'


/**
 * The Kafka contract of the agent of a test setup (TestProcessingAgent): one agent per test setup, named by the id of
 * the setup (`SvtTestSetup.id`). `Documentation/Kafka/svt.test-processing-agent.kafka.yaml` is the authority; this is
 * its TypeScript mirror. The shapes that the UI shows (the state document, the phase, the nine statuses) are in
 * `svt-ts-types` (`test-processing/`).
 *
 * Every request carries `data.testSetupId`. Only the agent of that setup answers; a request for a setup with no running
 * agent gets no reply, so a sender always uses a timeout. A request runs at most once: a sender never uses a
 * correlation id twice.
 */
export namespace SvtTestProcessingAgentKafka {

    export enum TopicName {
        /** The requests to every agent. One partition; the broker's time stamps (`LogAppendTime`). */
        Request = 'svt.test-processing-agent.request',
        /** The reply topic that a NestJS client names (`<request topic>.reply`). The agent replies to `kafka_replyTopic`. */
        RequestReply = 'svt.test-processing-agent.request.reply',
        /** The state events of every agent; the key of a record is the setup id as a text. */
        State = 'svt.test-processing-agent.state',
    }

    /** A setting of a topic, as the admin API of Kafka takes it. */
    export type TopicConfigEntry = {
        name: string
        value: string
    }

    /** How the agent creates each topic when the broker has not got it. */
    export type TopicSettings = {
        numPartitions: number
        configEntries: TopicConfigEntry[]
    }

    /** The age of a request is measured with the broker's clock: the request topic keeps the broker's time stamps. */
    export const REQUEST_TOPIC_TIMESTAMP_TYPE = 'LogAppendTime'

    /** One hour of state events, deleted in segments of ten minutes (Kafka deletes only closed segments). */
    export const STATE_TOPIC_RETENTION_MS = 3_600_000
    export const STATE_TOPIC_SEGMENT_MS = 600_000

    export const TOPIC_SETTINGS: Readonly<Record<TopicName, TopicSettings>> = {
        [TopicName.Request]: {
            numPartitions: 1,
            configEntries: [{ name: 'message.timestamp.type', value: REQUEST_TOPIC_TIMESTAMP_TYPE }],
        },
        [TopicName.RequestReply]: {
            numPartitions: 1,
            configEntries: [],
        },
        [TopicName.State]: {
            numPartitions: 1,
            configEntries: [
                { name: 'retention.ms', value: String(STATE_TOPIC_RETENTION_MS) },
                { name: 'segment.ms', value: String(STATE_TOPIC_SEGMENT_MS) },
            ],
        },
    }

    /** The headers of the request-reply convention that the agent reads and writes. `svt_userId` is `SvtKafkaHeader.UserId`. */
    export enum Header {
        CorrelationId = 'kafka_correlationId',
        ReplyTopic = 'kafka_replyTopic',
        ReplyPartition = 'kafka_replyPartition',
        /** On every reply: one zero byte. A NestJS `ClientKafka` then ends its wait after this one reply. */
        NestIsDisposed = 'kafka_nest-is-disposed',
    }

    /** A request older than this by the broker's clock, or as much in the future, is answered `Unavailable` and not run. */
    export const MAX_REQUEST_AGE_MS = 30_000

    /** The largest id of a test setup or a test: a PostgreSQL `integer`. */
    export const MAX_ID = 2147483647

    export enum MessageType {
        GetState = 'GetState',
        GetStateReply = 'GetStateReply',
        /** Runs a test of the setup: the reply comes when the test is accepted and its start recorded (D4). */
        StartTest = 'StartTest',
        StartTestReply = 'StartTestReply',
        /** Aborts the test that runs on the setup: the reply comes when the abort is sent, the outcome in the state. */
        AbortTest = 'AbortTest',
        AbortTestReply = 'AbortTestReply',
    }

    /** The event type of a record on the state topic. */
    export enum EventType {
        TestSetupState = 'TestSetupState',
    }

    /** The three request types, in the order of the contract. */
    export const REQUEST_TYPES: readonly MessageType[] = [
        MessageType.GetState,
        MessageType.StartTest,
        MessageType.AbortTest,
    ]

    // THE ENVELOPE

    /** What every request carries in `data`. */
    export type SetupRequestData = {
        /** The test setup (`SvtTestSetup.id`): an integer from 1 to 2147483647. Only its agent answers. */
        testSetupId: number
    }

    export type ReplyError = {
        /** `EPIC_TEST_PROCESSING_REPLY_CODE[status]`: 0 for `Success`. */
        code: number
        /** Empty for `Success`; else the reason, and what to do next. */
        message: string
    }

    /** A reply on the wire: the four keys, always present, in this order. Any status but `Success` has `data: null`. */
    export type ReplyMessage<TData extends Record<string, any> = Record<string, any>, TType extends string = string> = {
        type: TType
        status: EpicTestProcessingReplyStatus
        data: TData | null
        error: ReplyError
    }

    /**
     * A reply as a class: the constructor writes the four keys in the order of the wire. Without `status` it is a
     * `Success`; without `error` its code is that of the status and its message empty.
     */
    export abstract class ReplyMessageClass<TData extends Record<string, any> = Record<string, any>, TType extends string = string>
    implements ReplyMessage<TData, TType> {

        readonly type: TType
        readonly status: EpicTestProcessingReplyStatus
        readonly data: TData | null
        readonly error: ReplyError

        protected constructor(type: TType, data: TData | null, status = EpicTestProcessingReplyStatus.Success, error?: ReplyError) {
            this.type = type
            this.status = status
            this.data = status === EpicTestProcessingReplyStatus.Success ? data : null
            this.error = error ?? { code: EPIC_TEST_PROCESSING_REPLY_CODE[status], message: '' }
        }

    }

    // GET STATE

    export type GetStateMessageData = SetupRequestData

    export class GetStateMessage extends EpicKafkaMessageClass<GetStateMessageData> {

        readonly type = MessageType.GetState

    }

    export type GetStateReplyMessageData = {
        state: EpicTestProcessingState
    }

    export class GetStateReplyMessage extends ReplyMessageClass<GetStateReplyMessageData, MessageType.GetStateReply> {

        constructor(data: GetStateReplyMessageData | null, status?: EpicTestProcessingReplyStatus, error?: ReplyError) {
            super(MessageType.GetStateReply, data, status, error)
        }

    }

    // START TEST (answered from #475)

    export type StartTestMessageData = SetupRequestData & {
        /** The test to run (`SvtTestList.id`): an integer from 1 to 2147483647. */
        testId: number
    }

    export class StartTestMessage extends EpicKafkaMessageClass<StartTestMessageData> {

        readonly type = MessageType.StartTest

    }

    /** Sent when the test is accepted and its start is recorded, not when it ends: the rest is in the state events. */
    export type StartTestReplyMessageData = {
        testId: number
        /** When the agent accepted the test: `current.acceptedAt` of the state. */
        acceptedAt: EpicDateTimeString
    }

    export class StartTestReplyMessage extends ReplyMessageClass<StartTestReplyMessageData, MessageType.StartTestReply> {

        constructor(data: StartTestReplyMessageData | null, status?: EpicTestProcessingReplyStatus, error?: ReplyError) {
            super(MessageType.StartTestReply, data, status, error)
        }

    }

    // ABORT TEST (answered from #475)

    export type AbortTestMessageData = SetupRequestData & {
        /** The test that runs on this setup: an integer from 1 to 2147483647. */
        testId: number
    }

    export class AbortTestMessage extends EpicKafkaMessageClass<AbortTestMessageData> {

        readonly type = MessageType.AbortTest

    }

    export type AbortTestReplyMessageData = {
        testId: number
        /** The phase of the test as the reply leaves: `current.phase` of the state. */
        phase: EpicTestProcessingPhase
    }

    export class AbortTestReplyMessage extends ReplyMessageClass<AbortTestReplyMessageData, MessageType.AbortTestReply> {

        constructor(data: AbortTestReplyMessageData | null, status?: EpicTestProcessingReplyStatus, error?: ReplyError) {
            super(MessageType.AbortTestReply, data, status, error)
        }

    }

    // THE STATE EVENT

    export type TestSetupStateEventData = {
        state: EpicTestProcessingState
    }

    /** The value of a record on `svt.test-processing-agent.state`; the key of the record is the setup id as a text. */
    export class TestSetupStateEvent {

        readonly type: EventType.TestSetupState
        readonly data: TestSetupStateEventData

        constructor(data: TestSetupStateEventData) {
            this.type = EventType.TestSetupState
            this.data = data
        }

    }

    export type AnyRequestMessage =
        | GetStateMessage
        | StartTestMessage
        | AbortTestMessage

    export type AnyReplyMessage =
        | GetStateReplyMessage
        | StartTestReplyMessage
        | AbortTestReplyMessage

}
