import {
    EPIC_SUPERVISOR_REPLY_CODE,
    EpicSupervisorReplyStatus,
    EpicSupervisorState,
    EpicSupervisorTestResult,
} from 'svt-ts-types'

import { EpicKafkaMessageClass } from '../../common'


/**
 * The Kafka contract of the Supervisor (SVTSupervisor): the one service that decides when each test runs (#471). One
 * instance serves an installation; a second one waits (standby). `Documentation/Kafka/svt.supervisor.kafka.yaml` is the
 * authority; this is its TypeScript mirror. The shapes that the UI shows (the state document, the phase of a setup, the
 * outcome of a test, the nine statuses) are in `svt-ts-types` (`supervisor/`).
 *
 * The envelope, the headers and the statuses are those of the agent of a test setup (`SvtTestProcessingAgentKafka`), but
 * a request names no setup: `{ type, data }`. A request runs at most once: a sender never uses a correlation id twice,
 * and always uses a timeout (no Supervisor may run).
 */
export namespace SvtSupervisorKafka {

    export enum TopicName {
        /** The requests to the Supervisor. One partition; the broker's time stamps (`LogAppendTime`). */
        Request = 'svt.supervisor.request',
        /** The reply topic that a NestJS client names (`<request topic>.reply`). The Supervisor replies to `kafka_replyTopic`. */
        RequestReply = 'svt.supervisor.request.reply',
        /** The state events of the Supervisor; the key of a record is {@link STATE_KEY}. */
        State = 'svt.supervisor.state',
    }

    /** A setting of a topic, as the admin API of Kafka takes it. */
    export type TopicConfigEntry = {
        name: string
        value: string
    }

    /** How the Supervisor creates each topic when the broker has not got it. */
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

    /** The key of every record on the state topic. */
    export const STATE_KEY = 'supervisor'

    /**
     * The headers of the request-reply convention that the Supervisor reads and writes. `svt_userId` is
     * `SvtKafkaHeader.UserId`.
     */
    export enum Header {
        CorrelationId = 'kafka_correlationId',
        ReplyTopic = 'kafka_replyTopic',
        ReplyPartition = 'kafka_replyPartition',
        /** On every reply: one zero byte. A NestJS `ClientKafka` then ends its wait after this one reply. */
        NestIsDisposed = 'kafka_nest-is-disposed',
    }

    /** A request older than this by the broker's clock, or as much in the future, is answered `Unavailable` and not run. */
    export const MAX_REQUEST_AGE_MS = 30_000

    /** The largest id of a test or a test setup: a PostgreSQL `integer`. */
    export const MAX_ID = 2147483647

    /** The most test ids of one `RunTests` or `CancelTests`. */
    export const MAX_TEST_IDS = 100

    export enum MessageType {
        GetState = 'GetState',
        GetStateReply = 'GetStateReply',
        /** Puts tests into the queues of their setups (answered since #486). */
        RunTests = 'RunTests',
        RunTestsReply = 'RunTestsReply',
        /** Ends waiting tests as `CANCELLED`, and aborts running ones (answered since #486). */
        CancelTests = 'CancelTests',
        CancelTestsReply = 'CancelTestsReply',
    }

    /** The event type of a record on the state topic. */
    export enum EventType {
        SupervisorState = 'SupervisorState',
    }

    /** The three request types, in the order of the contract. */
    export const REQUEST_TYPES: readonly MessageType[] = [
        MessageType.GetState,
        MessageType.RunTests,
        MessageType.CancelTests,
    ]

    // THE ENVELOPE

    export type ReplyError = {
        /** `EPIC_SUPERVISOR_REPLY_CODE[status]`: 0 for `Success`. */
        code: number
        /** Empty for `Success`; else the reason, and what to do next. */
        message: string
    }

    /** A reply on the wire: the four keys, always present, in this order. Any status but `Success` has `data: null`. */
    export type ReplyMessage<TData extends Record<string, any> = Record<string, any>, TType extends string = string> = {
        type: TType
        status: EpicSupervisorReplyStatus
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
        readonly status: EpicSupervisorReplyStatus
        readonly data: TData | null
        readonly error: ReplyError

        protected constructor(type: TType, data: TData | null, status = EpicSupervisorReplyStatus.Success, error?: ReplyError) {
            this.type = type
            this.status = status
            this.data = status === EpicSupervisorReplyStatus.Success ? data : null
            this.error = error ?? { code: EPIC_SUPERVISOR_REPLY_CODE[status], message: '' }
        }

    }

    // GET STATE

    /** `GetState` takes no data: `{}`. */
    export type GetStateMessageData = Record<string, never>

    export class GetStateMessage extends EpicKafkaMessageClass<GetStateMessageData> {

        readonly type = MessageType.GetState

        constructor(data: GetStateMessageData = {}) {
            super(data)
        }

    }

    export type GetStateReplyMessageData = {
        state: EpicSupervisorState
    }

    export class GetStateReplyMessage extends ReplyMessageClass<GetStateReplyMessageData, MessageType.GetStateReply> {

        constructor(data: GetStateReplyMessageData | null, status?: EpicSupervisorReplyStatus, error?: ReplyError) {
            super(MessageType.GetStateReply, data, status, error)
        }

    }

    // RUN TESTS (answered since #486)

    /** The tests of a `RunTests` or a `CancelTests`. */
    export type TestIdsMessageData = {
        /** 1 to {@link MAX_TEST_IDS} different test ids (`SvtTestList.id`), each an integer from 1 to 2147483647. */
        testIds: number[]
    }

    export type RunTestsMessageData = TestIdsMessageData

    export class RunTestsMessage extends EpicKafkaMessageClass<RunTestsMessageData> {

        readonly type = MessageType.RunTests

    }

    /** One item per test id of the request, in its order: `queued`, or `refused` with a message (D12). */
    export type TestResultsReplyMessageData = {
        items: EpicSupervisorTestResult[]
    }

    export type RunTestsReplyMessageData = TestResultsReplyMessageData

    export class RunTestsReplyMessage extends ReplyMessageClass<RunTestsReplyMessageData, MessageType.RunTestsReply> {

        constructor(data: RunTestsReplyMessageData | null, status?: EpicSupervisorReplyStatus, error?: ReplyError) {
            super(MessageType.RunTestsReply, data, status, error)
        }

    }

    // CANCEL TESTS (answered since #486)

    export type CancelTestsMessageData = TestIdsMessageData

    export class CancelTestsMessage extends EpicKafkaMessageClass<CancelTestsMessageData> {

        readonly type = MessageType.CancelTests

    }

    /** One item per test id of the request, in its order: `cancelled`, `aborting`, or `refused` with a message (D12). */
    export type CancelTestsReplyMessageData = TestResultsReplyMessageData

    export class CancelTestsReplyMessage extends ReplyMessageClass<CancelTestsReplyMessageData, MessageType.CancelTestsReply> {

        constructor(data: CancelTestsReplyMessageData | null, status?: EpicSupervisorReplyStatus, error?: ReplyError) {
            super(MessageType.CancelTestsReply, data, status, error)
        }

    }

    // THE STATE EVENT

    export type SupervisorStateEventData = {
        state: EpicSupervisorState
    }

    /** The value of a record on `svt.supervisor.state`; the key of the record is {@link STATE_KEY}. */
    export class SupervisorStateEvent {

        readonly type: EventType.SupervisorState
        readonly data: SupervisorStateEventData

        constructor(data: SupervisorStateEventData) {
            this.type = EventType.SupervisorState
            this.data = data
        }

    }

    export type AnyRequestMessage =
        | GetStateMessage
        | RunTestsMessage
        | CancelTestsMessage

    export type AnyReplyMessage =
        | GetStateReplyMessage
        | RunTestsReplyMessage
        | CancelTestsReplyMessage

}
