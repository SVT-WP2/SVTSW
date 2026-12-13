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
    EpicSvtTestQueueListQuery,
    EpicSvtTestQueuePage,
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

    /**
     * The waiting tests (`GetSvtTestQueue`), in the order in which they run (`queuedAt`, then the id), each with the test
     * setup whose queue it is in. A test is built as a test of the list (`resolveEntity`): its status is Queued.
     */
    getQueue(queryFilter?: EpicSvtTestQueueListQuery, pager?: EpicApiPager): Observable<EpicSvtTestQueuePage> {
        const data: SvtDbAgentKafkaSvtTests.GetSvtTestQueueData = {
            filter: {
                ...(queryFilter?.testSetupIds ? { testSetupIds: queryFilter.testSetupIds } : {}),
            },
            pager: {
                limit: 20,
                offset: 0,
                ...(pager || {}),
            },
        }

        const message = new SvtDbAgentKafkaSvtTests.GetSvtTestQueueMessage(data)
        return this.sendMessageAndGetReply<SvtDbAgentKafkaSvtTests.GetSvtTestQueueReplyMessage>(message)
            .pipe(
                mapEpicKafkaMessageData(),
                map(({ items, totalCount }) => ({
                    items: items.map(({ testSetupId, test }) => ({ testSetupId, test: this.resolveEntity(test) })),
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
     * The DB agent stores `testResultStatus`, `startedAt` and `queuedAt`; the synthetic `status` is resolved from the three
     * here, on the BFF (`resolveEpicSvtTestStatus`: a test with a start and no result is Running; one with no start, no
     * result and a `queuedAt` is Queued). `resultMessage` passes as it is.
     */
    protected resolveEntity(entity: EpicSvtTestEntity): EpicSvtTest {
        // the creator came after every older key (#397), and the queue after it (#484): they stay after the synthetic
        // status, the last key before them
        const { createdByUserId, createdByUserName, queuedAt, queuedByUserId, queuedByUserName, ...test } = entity
        return {
            ...test,
            status: resolveEpicSvtTestStatus(entity.testResultStatus, entity.startedAt, entity.queuedAt),
            createdByUserId,
            createdByUserName,
            queuedAt,
            queuedByUserId,
            queuedByUserName,
        }
    }

    protected sendMessageAndGetReply<TReplyMessage>(message: SvtDbAgentKafkaSvtTests.Message): Observable<TReplyMessage> {
        return sendEpicDbAgentRequest<TReplyMessage>(this.kafkaClient, message)
    }

}

