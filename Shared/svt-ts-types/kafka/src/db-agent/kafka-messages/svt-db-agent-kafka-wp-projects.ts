import { EpicWpProject, EpicWpProjectCreateRequest, EpicWpProjectUpdateRequest } from 'svt-ts-types'

import { EpicKafkaMessageClass, EpicKafkaReplyMessageClass } from '../../common'


export namespace SvtDbAgentKafkaWpProjects {

    export enum MessageType {
        GetAllWpProjects = 'GetAllWaferProbeProjects',
        GetAllWpProjectsReply = 'GetAllWaferProbeProjectsReply',
        CreateWpProject = 'CreateWaferProbeProject',
        CreateWpProjectReply = 'CreateWaferProbeProjectReply',
        UpdateWpProject = 'UpdateWaferProbeProject',
        UpdateWpProjectReply = 'UpdateWaferProbeProjectReply',
    }

    // GET ALL


    export type GetAllWpProjectsData = {
        filter?: {
            ids?: number[]
        }
    }

    export class GetAllWpProjectsMessage extends EpicKafkaMessageClass<GetAllWpProjectsData> {

        readonly type = MessageType.GetAllWpProjects

    }

    export type GetAllWpProjectsReplyMessageData = {
        items: EpicWpProject[]
    }

    export class GetAllWpProjectsReplyMessage extends EpicKafkaReplyMessageClass<GetAllWpProjectsReplyMessageData> {

        readonly type = MessageType.GetAllWpProjectsReply

    }

    // CREATE

    export type CreateWpProjectMessageData = {
        create: EpicWpProjectCreateRequest
    }

    export class CreateWpProjectMessage extends EpicKafkaMessageClass<CreateWpProjectMessageData> {

        readonly type = MessageType.CreateWpProject

    }

    export type CreateWpProjectReplyMessageData = {
        entity: EpicWpProject
    }

    export class CreateWpProjectReplyMessage extends EpicKafkaReplyMessageClass<CreateWpProjectReplyMessageData> {

        readonly type = MessageType.CreateWpProjectReply

    }

    // UPDATE

    /** `data` of `UpdateWaferProbeProject`: the project and its new values; `wpMachineId` and `waferTypeId` cannot change. */
    export type UpdateWpProjectMessageData = {
        id: number
        update: EpicWpProjectUpdateRequest
    }

    export class UpdateWpProjectMessage extends EpicKafkaMessageClass<UpdateWpProjectMessageData> {

        readonly type = MessageType.UpdateWpProject

    }

    export type UpdateWpProjectReplyMessageData = {
        entity: EpicWpProject
    }

    export class UpdateWpProjectReplyMessage extends EpicKafkaReplyMessageClass<UpdateWpProjectReplyMessageData> {

        readonly type = MessageType.UpdateWpProjectReply

    }

    export type RequestMessage =
        | GetAllWpProjectsMessage
        | CreateWpProjectMessage
        | UpdateWpProjectMessage

    export type ReplyMessage =
        | GetAllWpProjectsReplyMessage
        | CreateWpProjectReplyMessage
        | UpdateWpProjectReplyMessage

    export type Message =
        | RequestMessage
        | ReplyMessage

}
