import { Inject, Injectable, OnModuleInit } from '@nestjs/common'
import { ClientKafka } from '@nestjs/microservices'
import {
    mapEpicKafkaMessageData,
    mapSvtDbAgentEntityReplyData,
    resolveEpicSvtTestStates,
    resolveEpicSvtTestStatus,
} from 'epic/entities'
import { map, Observable } from 'rxjs'
import {
    EpicApiPager,
    EpicApiPageResponse,
    EpicSvtTest,
    EpicSvtTestCreateRequest,
    EpicSvtTestsListQuery,
    EpicSvtTestStatus,
} from 'svt-ts-types'
import { EpicSvtTestEntity, SvtDbAgentKafka, SvtDbAgentKafkaSvtTests } from 'svt-ts-types/kafka'

import { sendEpicDbAgentRequest } from '../../../common'
import { EpicSvtTestSvc } from '../models'


@Injectable()
export class EpicSvtTestsService implements OnModuleInit {

    constructor(
        @Inject(EpicSvtTestSvc.SERVICE_NAME) private readonly kafkaClient: ClientKafka,
    ) {
    }

    getAll(
        queryFilter?: EpicSvtTestsListQuery,
        pager?: EpicApiPager): Observable<EpicApiPageResponse<EpicSvtTest>> {

        // the API filters by the status the UI shows, the DB agent by the state of a test: every status has a state
        const testStates = queryFilter?.statuses?.length
            ? resolveEpicSvtTestStates(queryFilter.statuses as EpicSvtTestStatus[])
            : undefined

        const data: SvtDbAgentKafkaSvtTests.GetAllSvtTestsData = {
            filter: {
                ...(queryFilter?.ids ? { ids: queryFilter.ids } : {}),
                ...(queryFilter?.dutEntityNames ? { dutEntityNames: queryFilter.dutEntityNames } : {}),
                ...(queryFilter?.dutId ? { dutId: queryFilter.dutId } : {}),
                ...(testStates ? { testStates } : {}),
                ...(queryFilter?.testTypeConfigIds ? { testTypeConfigIds: queryFilter.testTypeConfigIds } : {}),
                ...(queryFilter?.testSetupConfigIds ? { testSetupConfigIds: queryFilter.testSetupConfigIds } : {}),
                ...(queryFilter?.createdAtFrom ? { createdAtFrom: queryFilter.createdAtFrom } : {}),
                ...(queryFilter?.createdAtTo ? { createdAtTo: queryFilter.createdAtTo } : {}),
                ...(queryFilter?.startedAtFrom ? { startedAtFrom: queryFilter.startedAtFrom } : {}),
                ...(queryFilter?.startedAtTo ? { startedAtTo: queryFilter.startedAtTo } : {}),
                ...(queryFilter?.finishedAtFrom ? { finishedAtFrom: queryFilter.finishedAtFrom } : {}),
                ...(queryFilter?.finishedAtTo ? { finishedAtTo: queryFilter.finishedAtTo } : {}),
            },
            pager: {
                limit: 20,
                offset: 0,
                ...(pager || {}),
            },
        }

        const message = new SvtDbAgentKafkaSvtTests.GetAllSvtTestsMessage(data)
        return this.sendMessageAndGetReply<SvtDbAgentKafkaSvtTests.GetAllSvtTestsReplyMessage>(message)
            .pipe(
                mapEpicKafkaMessageData(),
                map(({ items, totalCount }) => ({
                    items: items.map(item => this.resolveEntity(item)),
                    totalCount,
                })),
            )
    }

    create(createRequest: EpicSvtTestCreateRequest): Observable<EpicSvtTest> {
        const message = new SvtDbAgentKafkaSvtTests.CreateSvtTestMessage({ create: createRequest })
        return this.sendMessageAndGetReply<SvtDbAgentKafkaSvtTests.CreateSvtTestReplyMessage>(message)
            .pipe(
                mapEpicKafkaMessageData(),
                mapSvtDbAgentEntityReplyData(),
                map(entity => this.resolveEntity(entity)),
            )
    }

    onModuleInit() {
        this.kafkaClient.subscribeToResponseOf(SvtDbAgentKafka.TopicName.Request)
    }

    /**
     * The DB agent stores `testResultStatus` and `startedAt`; the synthetic `status` is resolved from the two here, on the
     * BFF (`resolveEpicSvtTestStatus`: a test with a start and no result is Running). `resultMessage` passes as it is.
     */
    protected resolveEntity(entity: EpicSvtTestEntity): EpicSvtTest {
        // the creator came after every older key (#397): it stays after the synthetic status, the last key before it
        const { createdByUserId, createdByUserName, ...test } = entity
        return {
            ...test,
            status: resolveEpicSvtTestStatus(entity.testResultStatus, entity.startedAt),
            createdByUserId,
            createdByUserName,
        }
    }

    protected sendMessageAndGetReply<TReplyMessage>(message: SvtDbAgentKafkaSvtTests.Message): Observable<TReplyMessage> {
        return sendEpicDbAgentRequest<TReplyMessage>(this.kafkaClient, message)
    }

}

