import {
    EPIC_WP_AGENT_REPLY_CODE,
    EpicWpAgentCommand,
    EpicWpAgentReplyStatus,
    EpicWpAgentState,
    EpicWpAgentStateAlignment,
    EpicWpAgentStateSession,
    EpicWpAgentStateSetup,
} from 'svt-ts-types'

import { EpicKafkaMessageClass } from '../../common'


/**
 * The Kafka contract of the WP agent (WPAgentNext): one agent per wafer probe machine, named by `WaferProbeMachine.name`.
 * `Documentation/Kafka/svt.wp-agent-next.kafka.yaml` is the authority; this is its TypeScript mirror. The shapes that the
 * UI shows (the state document, the command entry, the nine statuses) are in `svt-ts-types` (`wp-agent/`).
 *
 * Every request carries `data.wpMachineName`. Only the agent of that machine answers; a request for a machine with no
 * running agent gets no reply, so a sender always uses a timeout. A request runs at most once: a sender never uses a
 * correlation id twice.
 */
export namespace SvtWpAgentNextKafka {

    export enum TopicName {
        /** The requests to every agent. One partition; the broker's time stamps (`LogAppendTime`). */
        Request = 'svt.wp-agent-next.request',
        /** The reply topic that a NestJS client names (`<request topic>.reply`). The agent replies to `kafka_replyTopic`. */
        RequestReply = 'svt.wp-agent-next.request.reply',
        /** The state events of every agent; the key of a record is the machine name. */
        State = 'svt.wp-agent-next.state',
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

    export enum MessageType {
        GetState = 'GetState',
        GetStateReply = 'GetStateReply',
        GetCommands = 'GetCommands',
        GetCommandsReply = 'GetCommandsReply',
        ExecuteCommand = 'ExecuteCommand',
        ExecuteCommandReply = 'ExecuteCommandReply',
        OpenSession = 'OpenSession',
        OpenSessionReply = 'OpenSessionReply',
        CloseSession = 'CloseSession',
        CloseSessionReply = 'CloseSessionReply',
        TakeOverSession = 'TakeOverSession',
        TakeOverSessionReply = 'TakeOverSessionReply',
        SetLoadedWafer = 'SetLoadedWafer',
        SetLoadedWaferReply = 'SetLoadedWaferReply',
        SetInstalledProbeCard = 'SetInstalledProbeCard',
        SetInstalledProbeCardReply = 'SetInstalledProbeCardReply',
        // The functions (#462): the names of `EpicWpAgentFunction` of `svt-ts-types`.
        Connect = 'Connect',
        ConnectReply = 'ConnectReply',
        Disconnect = 'Disconnect',
        DisconnectReply = 'DisconnectReply',
        MoveChuckToSeparation = 'MoveChuckToSeparation',
        MoveChuckToSeparationReply = 'MoveChuckToSeparationReply',
        MoveChuckToOffAxis = 'MoveChuckToOffAxis',
        MoveChuckToOffAxisReply = 'MoveChuckToOffAxisReply',
        MoveChuckToSafePosition = 'MoveChuckToSafePosition',
        MoveChuckToSafePositionReply = 'MoveChuckToSafePositionReply',
        AlignLoadedWafer = 'AlignLoadedWafer',
        AlignLoadedWaferReply = 'AlignLoadedWaferReply',
        MoveChuckToProbingArea = 'MoveChuckToProbingArea',
        MoveChuckToProbingAreaReply = 'MoveChuckToProbingAreaReply',
        MoveToDie = 'MoveToDie',
        MoveToDieReply = 'MoveToDieReply',
        Contact = 'Contact',
        ContactReply = 'ContactReply',
    }

    /** The event type of a record on the state topic. */
    export enum EventType {
        WpMachineState = 'WpMachineState',
    }

    /** The nine functions (#462), in the order of `EPIC_WP_AGENT_FUNCTIONS` of `svt-ts-types`. */
    export const FUNCTION_TYPES = [
        MessageType.Connect,
        MessageType.Disconnect,
        MessageType.MoveChuckToSeparation,
        MessageType.MoveChuckToOffAxis,
        MessageType.MoveChuckToSafePosition,
        MessageType.AlignLoadedWafer,
        MessageType.MoveChuckToProbingArea,
        MessageType.MoveToDie,
        MessageType.Contact,
    ] as const

    /** The message type of a function. */
    export type FunctionMessageType = typeof FUNCTION_TYPES[number]

    /** The seventeen request types, in the order of the contract: the eight messages, then the nine functions. */
    export const REQUEST_TYPES: readonly MessageType[] = [
        MessageType.GetState,
        MessageType.GetCommands,
        MessageType.ExecuteCommand,
        MessageType.OpenSession,
        MessageType.CloseSession,
        MessageType.TakeOverSession,
        MessageType.SetLoadedWafer,
        MessageType.SetInstalledProbeCard,
        ...FUNCTION_TYPES,
    ]

    /** The `process` of a session when a request does not name one. */
    export const DEFAULT_SESSION_PROCESS = 'Manual'

    // THE ENVELOPE

    /** What every request carries in `data`. */
    export type MachineRequestData = {
        /** The machine; trimmed and compared without case by the agent. */
        wpMachineName: string
    }

    export type ReplyError = {
        /** `EPIC_WP_AGENT_REPLY_CODE[status]`: 0 for `Success`. */
        code: number
        /** Empty for `Success`; else the reason, and what to do next. */
        message: string
    }

    /** A reply on the wire: the four keys, always present, in this order. Any status but `Success` has `data: null`. */
    export type ReplyMessage<TData extends Record<string, any> = Record<string, any>, TType extends string = string> = {
        type: TType
        status: EpicWpAgentReplyStatus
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
        readonly status: EpicWpAgentReplyStatus
        readonly data: TData | null
        readonly error: ReplyError

        protected constructor(type: TType, data: TData | null, status = EpicWpAgentReplyStatus.Success, error?: ReplyError) {
            this.type = type
            this.status = status
            this.data = status === EpicWpAgentReplyStatus.Success ? data : null
            this.error = error ?? { code: EPIC_WP_AGENT_REPLY_CODE[status], message: '' }
        }

    }

    // GET STATE

    export type GetStateMessageData = MachineRequestData

    export class GetStateMessage extends EpicKafkaMessageClass<GetStateMessageData> {

        readonly type = MessageType.GetState

    }

    export type GetStateReplyMessageData = {
        state: EpicWpAgentState
    }

    export class GetStateReplyMessage extends ReplyMessageClass<GetStateReplyMessageData, MessageType.GetStateReply> {

        constructor(data: GetStateReplyMessageData | null, status?: EpicWpAgentReplyStatus, error?: ReplyError) {
            super(MessageType.GetStateReply, data, status, error)
        }

    }

    // GET COMMANDS

    export type GetCommandsMessageData = MachineRequestData

    export class GetCommandsMessage extends EpicKafkaMessageClass<GetCommandsMessageData> {

        readonly type = MessageType.GetCommands

    }

    export type GetCommandsReplyMessageData = {
        /** The version of the tool whose `describe` made the list, or `null` while it has not worked. */
        toolVersion: string | null
        commands: EpicWpAgentCommand[]
    }

    export class GetCommandsReplyMessage extends ReplyMessageClass<GetCommandsReplyMessageData, MessageType.GetCommandsReply> {

        constructor(data: GetCommandsReplyMessageData | null, status?: EpicWpAgentReplyStatus, error?: ReplyError) {
            super(MessageType.GetCommandsReply, data, status, error)
        }

    }

    // EXECUTE COMMAND

    export type ExecuteCommandMessageData = MachineRequestData & {
        /**
         * The name of a command of `GetCommands`: a raw command of the tool (the role `Expert` or higher, #464), or the
         * agent's `RestartTool`. `Initialize` and `Disconnect` are unknown commands (404): send `Connect` and `Disconnect`.
         */
        command: string
        /** The parameters of the command; absent or `{}` for none. */
        params?: Record<string, unknown>
        /** 1 to 64 characters of `A-Z a-z 0-9 . _ -` (a UUID fits); never used twice. Without it the agent makes one. */
        requestId?: string
        /**
         * The session that the request is for (#459): the `id` of the session that `OpenSession` or `TakeOverSession` gave, an
         * integer from 1 to 2147483647. Absent or `null`: a manual request, which passes only in the sender's own `Manual`
         * session; a request for an exclusive session (any other process) carries its id. Not a secret: the state shows it.
         */
        sessionId?: number | null
    }

    export class ExecuteCommandMessage extends EpicKafkaMessageClass<ExecuteCommandMessageData> {

        readonly type = MessageType.ExecuteCommand

    }

    export type ExecuteCommandReplyMessageData = {
        requestId: string
        command: string
        /** The `data` of the tool's reply, or the agent's own for its command `RestartTool`. */
        result: Record<string, unknown>
        /** Empty when there are none. */
        warnings: string[]
    }

    export class ExecuteCommandReplyMessage extends ReplyMessageClass<ExecuteCommandReplyMessageData, MessageType.ExecuteCommandReply> {

        constructor(data: ExecuteCommandReplyMessageData | null, status?: EpicWpAgentReplyStatus, error?: ReplyError) {
            super(MessageType.ExecuteCommandReply, data, status, error)
        }

    }

    // SESSIONS

    export type OpenSessionMessageData = MachineRequestData & {
        /** 1 to 50 characters; `Manual` when absent. */
        process?: string
    }

    export class OpenSessionMessage extends EpicKafkaMessageClass<OpenSessionMessageData> {

        readonly type = MessageType.OpenSession

    }

    export type SessionReplyMessageData = {
        session: EpicWpAgentStateSession
    }

    export type OpenSessionReplyMessageData = SessionReplyMessageData

    export class OpenSessionReplyMessage extends ReplyMessageClass<OpenSessionReplyMessageData, MessageType.OpenSessionReply> {

        constructor(data: OpenSessionReplyMessageData | null, status?: EpicWpAgentReplyStatus, error?: ReplyError) {
            super(MessageType.OpenSessionReply, data, status, error)
        }

    }

    export type CloseSessionMessageData = MachineRequestData & {
        /**
         * The session that the request is for (#459): the `id` of the session that `OpenSession` or `TakeOverSession` gave, an
         * integer from 1 to 2147483647. Absent or `null`: a manual request, which passes only in the sender's own `Manual`
         * session; a request for an exclusive session (any other process) carries its id. Not a secret: the state shows it.
         */
        sessionId?: number | null
    }

    export class CloseSessionMessage extends EpicKafkaMessageClass<CloseSessionMessageData> {

        readonly type = MessageType.CloseSession

    }

    /** The session as it was closed. */
    export type CloseSessionReplyMessageData = SessionReplyMessageData

    export class CloseSessionReplyMessage extends ReplyMessageClass<CloseSessionReplyMessageData, MessageType.CloseSessionReply> {

        constructor(data: CloseSessionReplyMessageData | null, status?: EpicWpAgentReplyStatus, error?: ReplyError) {
            super(MessageType.CloseSessionReply, data, status, error)
        }

    }

    export type TakeOverSessionMessageData = MachineRequestData & {
        /** 1 to 50 characters; `Manual` when absent. */
        process?: string
    }

    export class TakeOverSessionMessage extends EpicKafkaMessageClass<TakeOverSessionMessageData> {

        readonly type = MessageType.TakeOverSession

    }

    export type TakeOverSessionReplyMessageData = SessionReplyMessageData

    export class TakeOverSessionReplyMessage extends ReplyMessageClass<TakeOverSessionReplyMessageData, MessageType.TakeOverSessionReply> {

        constructor(data: TakeOverSessionReplyMessageData | null, status?: EpicWpAgentReplyStatus, error?: ReplyError) {
            super(MessageType.TakeOverSessionReply, data, status, error)
        }

    }

    // SETUP

    export type SetLoadedWaferMessageData = MachineRequestData & {
        /** The wafer that is loaded now; `null` unloads. */
        waferId: number | null
        /** Enum value of `waferMapOrientation`; required with a wafer, `null` without one. */
        orientation: string | null
        /**
         * The session that the request is for (#459): the `id` of the session that `OpenSession` or `TakeOverSession` gave, an
         * integer from 1 to 2147483647. Absent or `null`: a manual request, which passes only in the sender's own `Manual`
         * session; a request for an exclusive session (any other process) carries its id. Not a secret: the state shows it.
         */
        sessionId?: number | null
    }

    export class SetLoadedWaferMessage extends EpicKafkaMessageClass<SetLoadedWaferMessageData> {

        readonly type = MessageType.SetLoadedWafer

    }

    export type SetLoadedWaferReplyMessageData = {
        setup: EpicWpAgentStateSetup
        /** A new load leaves the alignment behind: `null`. */
        alignment: EpicWpAgentStateAlignment | null
    }

    export class SetLoadedWaferReplyMessage extends ReplyMessageClass<SetLoadedWaferReplyMessageData, MessageType.SetLoadedWaferReply> {

        constructor(data: SetLoadedWaferReplyMessageData | null, status?: EpicWpAgentReplyStatus, error?: ReplyError) {
            super(MessageType.SetLoadedWaferReply, data, status, error)
        }

    }

    export type SetInstalledProbeCardMessageData = MachineRequestData & {
        /** The probe card that is installed now; `null` removes it. */
        probeCardId: number | null
        /** Enum value of `waferMapOrientation`, or `null`. */
        orientation: string | null
        /**
         * The session that the request is for (#459): the `id` of the session that `OpenSession` or `TakeOverSession` gave, an
         * integer from 1 to 2147483647. Absent or `null`: a manual request, which passes only in the sender's own `Manual`
         * session; a request for an exclusive session (any other process) carries its id. Not a secret: the state shows it.
         */
        sessionId?: number | null
    }

    export class SetInstalledProbeCardMessage extends EpicKafkaMessageClass<SetInstalledProbeCardMessageData> {

        readonly type = MessageType.SetInstalledProbeCard

    }

    export type SetInstalledProbeCardReplyMessageData = {
        setup: EpicWpAgentStateSetup
    }

    export class SetInstalledProbeCardReplyMessage
        extends ReplyMessageClass<SetInstalledProbeCardReplyMessageData, MessageType.SetInstalledProbeCardReply> {

        constructor(data: SetInstalledProbeCardReplyMessageData | null, status?: EpicWpAgentReplyStatus, error?: ReplyError) {
            super(MessageType.SetInstalledProbeCardReply, data, status, error)
        }

    }

    // FUNCTIONS (#462)

    /**
     * What every function takes besides its own keys: `requestId` (as in `ExecuteCommand`: 1 to 64 characters of
     * `A-Z a-z 0-9 . _ -`, never used twice; without it the agent makes one) and `sessionId` (#459). Any other key is
     * `BadRequest`, `Unknown parameter '<name>' for <Function>`.
     */
    export type FunctionRequestData = MachineRequestData & {
        requestId?: string
        /**
         * The session that the request is for (#459): the `id` of the session that `OpenSession` or `TakeOverSession` gave, an
         * integer from 1 to 2147483647. Absent or `null`: a manual request, which passes only in the sender's own `Manual`
         * session; a request for an exclusive session (any other process) carries its id. Not a secret: the state shows it.
         */
        sessionId?: number | null
    }

    /** The reply of every function. */
    export type FunctionReplyMessageData = {
        requestId: string
        /** The `data` of the tool's reply (with its `facts`). */
        result: Record<string, unknown>
        /** Empty when there are none. The same as `warnings` of `lastResult`. */
        warnings: string[]
    }

    export type ConnectMessageData = FunctionRequestData & {
        /** Connect again also when connected (a restarted machine); `false` when absent. Sent as `force` of the tool's `Initialize`. */
        force?: boolean
    }

    export class ConnectMessage extends EpicKafkaMessageClass<ConnectMessageData> {

        readonly type = MessageType.Connect

    }

    export type ConnectReplyMessageData = FunctionReplyMessageData

    export class ConnectReplyMessage extends ReplyMessageClass<ConnectReplyMessageData, MessageType.ConnectReply> {

        constructor(data: ConnectReplyMessageData | null, status?: EpicWpAgentReplyStatus, error?: ReplyError) {
            super(MessageType.ConnectReply, data, status, error)
        }

    }

    export type DisconnectMessageData = FunctionRequestData

    export class DisconnectMessage extends EpicKafkaMessageClass<DisconnectMessageData> {

        readonly type = MessageType.Disconnect

    }

    export type DisconnectReplyMessageData = FunctionReplyMessageData

    export class DisconnectReplyMessage extends ReplyMessageClass<DisconnectReplyMessageData, MessageType.DisconnectReply> {

        constructor(data: DisconnectReplyMessageData | null, status?: EpicWpAgentReplyStatus, error?: ReplyError) {
            super(MessageType.DisconnectReply, data, status, error)
        }

    }

    export type MoveChuckToSeparationMessageData = FunctionRequestData

    export class MoveChuckToSeparationMessage extends EpicKafkaMessageClass<MoveChuckToSeparationMessageData> {

        readonly type = MessageType.MoveChuckToSeparation

    }

    export type MoveChuckToSeparationReplyMessageData = FunctionReplyMessageData

    export class MoveChuckToSeparationReplyMessage
        extends ReplyMessageClass<MoveChuckToSeparationReplyMessageData, MessageType.MoveChuckToSeparationReply> {

        constructor(data: MoveChuckToSeparationReplyMessageData | null, status?: EpicWpAgentReplyStatus, error?: ReplyError) {
            super(MessageType.MoveChuckToSeparationReply, data, status, error)
        }

    }

    export type MoveChuckToOffAxisMessageData = FunctionRequestData

    export class MoveChuckToOffAxisMessage extends EpicKafkaMessageClass<MoveChuckToOffAxisMessageData> {

        readonly type = MessageType.MoveChuckToOffAxis

    }

    export type MoveChuckToOffAxisReplyMessageData = FunctionReplyMessageData

    export class MoveChuckToOffAxisReplyMessage
        extends ReplyMessageClass<MoveChuckToOffAxisReplyMessageData, MessageType.MoveChuckToOffAxisReply> {

        constructor(data: MoveChuckToOffAxisReplyMessageData | null, status?: EpicWpAgentReplyStatus, error?: ReplyError) {
            super(MessageType.MoveChuckToOffAxisReply, data, status, error)
        }

    }

    export type MoveChuckToSafePositionMessageData = FunctionRequestData

    export class MoveChuckToSafePositionMessage extends EpicKafkaMessageClass<MoveChuckToSafePositionMessageData> {

        readonly type = MessageType.MoveChuckToSafePosition

    }

    export type MoveChuckToSafePositionReplyMessageData = FunctionReplyMessageData

    export class MoveChuckToSafePositionReplyMessage
        extends ReplyMessageClass<MoveChuckToSafePositionReplyMessageData, MessageType.MoveChuckToSafePositionReply> {

        constructor(data: MoveChuckToSafePositionReplyMessageData | null, status?: EpicWpAgentReplyStatus, error?: ReplyError) {
            super(MessageType.MoveChuckToSafePositionReply, data, status, error)
        }

    }

    export type AlignLoadedWaferMessageData = FunctionRequestData & {
        /** The id of a `WaferProbeProject` of this machine, for the wafer type and the orientation of the loaded wafer. */
        wpProjectId: number
    }

    export class AlignLoadedWaferMessage extends EpicKafkaMessageClass<AlignLoadedWaferMessageData> {

        readonly type = MessageType.AlignLoadedWafer

    }

    export type AlignLoadedWaferReplyMessageData = FunctionReplyMessageData

    export class AlignLoadedWaferReplyMessage
        extends ReplyMessageClass<AlignLoadedWaferReplyMessageData, MessageType.AlignLoadedWaferReply> {

        constructor(data: AlignLoadedWaferReplyMessageData | null, status?: EpicWpAgentReplyStatus, error?: ReplyError) {
            super(MessageType.AlignLoadedWaferReply, data, status, error)
        }

    }

    export type MoveChuckToProbingAreaMessageData = FunctionRequestData

    export class MoveChuckToProbingAreaMessage extends EpicKafkaMessageClass<MoveChuckToProbingAreaMessageData> {

        readonly type = MessageType.MoveChuckToProbingArea

    }

    export type MoveChuckToProbingAreaReplyMessageData = FunctionReplyMessageData

    export class MoveChuckToProbingAreaReplyMessage
        extends ReplyMessageClass<MoveChuckToProbingAreaReplyMessageData, MessageType.MoveChuckToProbingAreaReply> {

        constructor(data: MoveChuckToProbingAreaReplyMessageData | null, status?: EpicWpAgentReplyStatus, error?: ReplyError) {
            super(MessageType.MoveChuckToProbingAreaReply, data, status, error)
        }

    }

    export type MoveToDieMessageData = FunctionRequestData & (
        | { col: number; row: number; label?: never }
        | { label: string; col?: never; row?: never }
    )

    export class MoveToDieMessage extends EpicKafkaMessageClass<MoveToDieMessageData> {

        readonly type = MessageType.MoveToDie

    }

    export type MoveToDieReplyMessageData = FunctionReplyMessageData

    export class MoveToDieReplyMessage extends ReplyMessageClass<MoveToDieReplyMessageData, MessageType.MoveToDieReply> {

        constructor(data: MoveToDieReplyMessageData | null, status?: EpicWpAgentReplyStatus, error?: ReplyError) {
            super(MessageType.MoveToDieReply, data, status, error)
        }

    }

    export type ContactMessageData = FunctionRequestData

    export class ContactMessage extends EpicKafkaMessageClass<ContactMessageData> {

        readonly type = MessageType.Contact

    }

    export type ContactReplyMessageData = FunctionReplyMessageData

    export class ContactReplyMessage extends ReplyMessageClass<ContactReplyMessageData, MessageType.ContactReply> {

        constructor(data: ContactReplyMessageData | null, status?: EpicWpAgentReplyStatus, error?: ReplyError) {
            super(MessageType.ContactReply, data, status, error)
        }

    }

    // THE STATE EVENT

    export type WpMachineStateEventData = {
        state: EpicWpAgentState
    }

    /** The value of a record on `svt.wp-agent-next.state`; the key of the record is the machine name. */
    export class WpMachineStateEvent {

        readonly type: EventType.WpMachineState
        readonly data: WpMachineStateEventData

        constructor(data: WpMachineStateEventData) {
            this.type = EventType.WpMachineState
            this.data = data
        }

    }

    export type AnyRequestMessage =
        | GetStateMessage
        | GetCommandsMessage
        | ExecuteCommandMessage
        | OpenSessionMessage
        | CloseSessionMessage
        | TakeOverSessionMessage
        | SetLoadedWaferMessage
        | SetInstalledProbeCardMessage
        | ConnectMessage
        | DisconnectMessage
        | MoveChuckToSeparationMessage
        | MoveChuckToOffAxisMessage
        | MoveChuckToSafePositionMessage
        | AlignLoadedWaferMessage
        | MoveChuckToProbingAreaMessage
        | MoveToDieMessage
        | ContactMessage

    export type AnyReplyMessage =
        | GetStateReplyMessage
        | GetCommandsReplyMessage
        | ExecuteCommandReplyMessage
        | OpenSessionReplyMessage
        | CloseSessionReplyMessage
        | TakeOverSessionReplyMessage
        | SetLoadedWaferReplyMessage
        | SetInstalledProbeCardReplyMessage
        | ConnectReplyMessage
        | DisconnectReplyMessage
        | MoveChuckToSeparationReplyMessage
        | MoveChuckToOffAxisReplyMessage
        | MoveChuckToSafePositionReplyMessage
        | AlignLoadedWaferReplyMessage
        | MoveChuckToProbingAreaReplyMessage
        | MoveToDieReplyMessage
        | ContactReplyMessage

}
