import { EpicWpAgentSession, EpicWpAgentWaferAlignment, EpicWpMachineOperatingData } from 'svt-ts-types'

import { EpicKafkaMessageClass, EpicKafkaReplyMessageClass } from '../../common'


/**
 * What the WP agent (WPAgentNext) keeps of its machine in the DB: the session that holds the machine and the alignment
 * of the loaded wafer (ticket #427). The DB agent checks no role: the WP agent decides who may hold a machine. While a
 * session is open, a write of the machine's setup or alignment must carry its `sessionId` (the guard).
 */
export namespace SvtDbAgentKafkaWpAgent {

    export enum MessageType {
        GetWpMachineOperatingData = 'GetWpMachineOperatingData',
        GetWpMachineOperatingDataReply = 'GetWpMachineOperatingDataReply',
        OpenWpAgentSession = 'OpenWpAgentSession',
        OpenWpAgentSessionReply = 'OpenWpAgentSessionReply',
        CloseWpAgentSession = 'CloseWpAgentSession',
        CloseWpAgentSessionReply = 'CloseWpAgentSessionReply',
        AddWpAgentWaferAlignment = 'AddWpAgentWaferAlignment',
        AddWpAgentWaferAlignmentReply = 'AddWpAgentWaferAlignmentReply',
    }

    /** The values of `wpAgentSessionCloseReason` that `CloseWpAgentSession` takes; `TakenOver` is written by a take-over. */
    export type CloseReason = 'Closed' | 'AgentRestart'

    // GET OPERATING DATA

    export type GetWpMachineOperatingDataMessageData = {
        /** Trimmed, compared without case. */
        wpMachineName: string
    }

    export class GetWpMachineOperatingDataMessage extends EpicKafkaMessageClass<GetWpMachineOperatingDataMessageData> {

        readonly type = MessageType.GetWpMachineOperatingData

    }

    export type GetWpMachineOperatingDataReplyMessageData = {
        entity: EpicWpMachineOperatingData
    }

    export class GetWpMachineOperatingDataReplyMessage extends EpicKafkaReplyMessageClass<GetWpMachineOperatingDataReplyMessageData> {

        readonly type = MessageType.GetWpMachineOperatingDataReply

    }

    // OPEN SESSION

    /** Needs the header `svt_userId`: that user is the owner. */
    export type OpenWpAgentSessionMessageData = {
        wpMachineId: number
        /** 1 to 50 characters after trimming. */
        process: string
        /** Close the open session of the machine (`TakenOver`) and open this one. `null` is the same as absent. */
        takeOver?: boolean | null
    }

    export class OpenWpAgentSessionMessage extends EpicKafkaMessageClass<OpenWpAgentSessionMessageData> {

        readonly type = MessageType.OpenWpAgentSession

    }

    export type OpenWpAgentSessionReplyMessageData = {
        entity: EpicWpAgentSession
    }

    export class OpenWpAgentSessionReplyMessage extends EpicKafkaReplyMessageClass<OpenWpAgentSessionReplyMessageData> {

        readonly type = MessageType.OpenWpAgentSessionReply

    }

    // CLOSE SESSION

    export type CloseWpAgentSessionMessageData = {
        wpMachineId: number
        /** Must be the open session of the machine. */
        sessionId: number
        reason: CloseReason
    }

    export class CloseWpAgentSessionMessage extends EpicKafkaMessageClass<CloseWpAgentSessionMessageData> {

        readonly type = MessageType.CloseWpAgentSession

    }

    export type CloseWpAgentSessionReplyMessageData = {
        entity: EpicWpAgentSession
    }

    export class CloseWpAgentSessionReplyMessage extends EpicKafkaReplyMessageClass<CloseWpAgentSessionReplyMessageData> {

        readonly type = MessageType.CloseWpAgentSessionReply

    }

    // ADD WAFER ALIGNMENT

    export type AddWpAgentWaferAlignmentMessageData = {
        wpMachineId: number
        /** Must be the open session of the machine (the guard). */
        sessionId: number
        /** 1 to 255 characters. */
        projectName: string
        /** 1 to 255 characters. */
        alignmentProject: string
        alignDieCol: number
        alignDieRow: number
    }

    export class AddWpAgentWaferAlignmentMessage extends EpicKafkaMessageClass<AddWpAgentWaferAlignmentMessageData> {

        readonly type = MessageType.AddWpAgentWaferAlignment

    }

    export type AddWpAgentWaferAlignmentReplyMessageData = {
        entity: EpicWpAgentWaferAlignment
    }

    export class AddWpAgentWaferAlignmentReplyMessage extends EpicKafkaReplyMessageClass<AddWpAgentWaferAlignmentReplyMessageData> {

        readonly type = MessageType.AddWpAgentWaferAlignmentReply

    }

    export type RequestMessage =
        | GetWpMachineOperatingDataMessage
        | OpenWpAgentSessionMessage
        | CloseWpAgentSessionMessage
        | AddWpAgentWaferAlignmentMessage

    export type ReplyMessage =
        | GetWpMachineOperatingDataReplyMessage
        | OpenWpAgentSessionReplyMessage
        | CloseWpAgentSessionReplyMessage
        | AddWpAgentWaferAlignmentReplyMessage

    export type Message =
        | RequestMessage
        | ReplyMessage

}
