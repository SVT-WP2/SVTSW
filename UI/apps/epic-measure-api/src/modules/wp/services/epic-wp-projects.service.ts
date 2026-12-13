import { Inject, Injectable, OnModuleInit } from '@nestjs/common'
import { ClientKafka } from '@nestjs/microservices'
import { mapEpicKafkaMessageData, mapSvtDbAgentEntityReplyData, mapSvtDbAgentListReplyData } from 'epic/entities'
import { Observable } from 'rxjs'
import { EpicWpProject, EpicWpProjectCreateRequest, EpicWpProjectUpdateRequest } from 'svt-ts-types'
import { SvtDbAgentKafka, SvtDbAgentKafkaWpProjects } from 'svt-ts-types/kafka'

import { sendEpicDbAgentRequest } from '../../../common'
import { EpicWpSvc } from '../models'


@Injectable()
export class EpicWpProjectsService implements OnModuleInit {

    constructor(
        @Inject(EpicWpSvc.SERVICE_NAME) private readonly kafkaClient: ClientKafka,
    ) {
    }

    getAll(filter?: { ids?: number[] }): Observable<EpicWpProject[]> {
        const message = new SvtDbAgentKafkaWpProjects.GetAllWpProjectsMessage({ filter })
        return this.sendMessageAndGetReply<SvtDbAgentKafkaWpProjects.GetAllWpProjectsReplyMessage>(message)
            .pipe(
                mapEpicKafkaMessageData(),
                mapSvtDbAgentListReplyData(),
            )
    }

    create(createRequest: EpicWpProjectCreateRequest): Observable<EpicWpProject> {
        const message = new SvtDbAgentKafkaWpProjects.CreateWpProjectMessage({ create: createRequest })
        return this.sendMessageAndGetReply<SvtDbAgentKafkaWpProjects.CreateWpProjectReplyMessage>(message)
            .pipe(
                mapEpicKafkaMessageData(),
                mapSvtDbAgentEntityReplyData(),
            )
    }

    update(id: number, update: EpicWpProjectUpdateRequest): Observable<EpicWpProject> {
        const message = new SvtDbAgentKafkaWpProjects.UpdateWpProjectMessage({ id, update: toUpdateRequest(update) })
        return this.sendMessageAndGetReply<SvtDbAgentKafkaWpProjects.UpdateWpProjectReplyMessage>(message)
            .pipe(
                mapEpicKafkaMessageData(),
                mapSvtDbAgentEntityReplyData(),
            )
    }

    onModuleInit() {
        this.kafkaClient.subscribeToResponseOf(SvtDbAgentKafka.TopicName.Request)
    }

    protected sendMessageAndGetReply<TReplyMessage>(message: SvtDbAgentKafkaWpProjects.Message): Observable<TReplyMessage> {
        return sendEpicDbAgentRequest<TReplyMessage>(this.kafkaClient, message)
    }

}

/** The seven keys of `data.update`, and nothing else: the DB agent refuses any other key. */
function toUpdateRequest(update: EpicWpProjectUpdateRequest): EpicWpProjectUpdateRequest {
    return {
        name: update.name,
        asicFamilyType: update.asicFamilyType,
        orientation: update.orientation,
        alignmentDie: update.alignmentDie,
        homeDie: update.homeDie,
        alignmentProjectName: update.alignmentProjectName,
        local2GlobalMap: update.local2GlobalMap,
    }
}
