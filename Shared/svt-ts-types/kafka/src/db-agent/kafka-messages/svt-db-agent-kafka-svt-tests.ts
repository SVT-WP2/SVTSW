import {
    EpicApiPager,
    EpicDateTimeString,
    EpicSvtTestCreateRequest,
    EpicSvtTestProcessingData,
    EpicSvtTestQueueResult,
    EpicSvtTestResultStatus,
    EpicSvtTestState,
} from 'svt-ts-types'

import { EpicKafkaMessageClass, EpicKafkaReplyMessageClass } from '../../common'
import { EpicSvtTestEntity, EpicSvtTestFinishUpdate, EpicSvtTestQueueItemEntity, EpicSvtTestStartUpdate } from '../models'

import { SvtDbAgentKafka } from './svt-db-agent-kafka'


export namespace SvtDbAgentKafkaSvtTests {

    export enum MessageType {
        GetAllSvtTests = 'GetAllSvtTests',
        GetAllSvtTestsReply = 'GetAllSvtTestsReply',
        CreateSvtTest = 'CreateSvtTest',
        CreateSvtTestReply = 'CreateSvtTestReply',
        UpdateSvtTestStart = 'UpdateSvtTestStart',
        UpdateSvtTestStartReply = 'UpdateSvtTestStartReply',
        UpdateSvtTestFinish = 'UpdateSvtTestFinish',
        UpdateSvtTestFinishReply = 'UpdateSvtTestFinishReply',
        GetSvtTestProcessingData = 'GetSvtTestProcessingData',
        GetSvtTestProcessingDataReply = 'GetSvtTestProcessingDataReply',
        QueueSvtTests = 'QueueSvtTests',
        QueueSvtTestsReply = 'QueueSvtTestsReply',
        FinishQueuedSvtTests = 'FinishQueuedSvtTests',
        FinishQueuedSvtTestsReply = 'FinishQueuedSvtTestsReply',
        GetSvtTestQueue = 'GetSvtTestQueue',
        GetSvtTestQueueReply = 'GetSvtTestQueueReply',
    }

    // GET ALL

    /**
     * The filter exactly as `svt.db-agent-next.kafka.yaml` defines it — the DB vocabulary, spelled out rather than
     * derived from the API filter so the two layers stay free to diverge. `testResultStatuses` holds the
     * physically stored values, unlike the synthetic `statuses` the API exposes.
     */
    export type GetAllSvtTestsFilter = {
        ids?: number[]
        dutEntityNames?: string[]
        /** DUT ids are unique per DUT entity only, so it is meant to be combined with `dutEntityNames`. */
        dutId?: number
        /** Stored result statuses; `null` in the list selects the tests without a result yet. */
        testResultStatuses?: (EpicSvtTestResultStatus | null)[]
        /** The states of the tests (`EpicSvtTestState`): a test matches when its state is in the list. */
        testStates?: EpicSvtTestState[]
        testTypeConfigIds?: number[]
        testSetupConfigIds?: number[]
        /** Lower bound of the `createdAt` filter range, inclusive. */
        createdAtFrom?: EpicDateTimeString
        /** Upper bound of the `createdAt` filter range, exclusive. */
        createdAtTo?: EpicDateTimeString
        /** Lower bound of the `startedAt` filter range, inclusive. */
        startedAtFrom?: EpicDateTimeString
        /** Upper bound of the `startedAt` filter range, exclusive. */
        startedAtTo?: EpicDateTimeString
        /** Lower bound of the `finishedAt` filter range, inclusive. */
        finishedAtFrom?: EpicDateTimeString
        /** Upper bound of the `finishedAt` filter range, exclusive. */
        finishedAtTo?: EpicDateTimeString
    }

    export type GetAllSvtTestsData = {
        filter?: GetAllSvtTestsFilter
        pager?: EpicApiPager
    }

    export class GetAllSvtTestsMessage extends EpicKafkaMessageClass<GetAllSvtTestsData> {

        readonly type = MessageType.GetAllSvtTests

    }

    export type GetAllSvtTestsReplyMessageData = SvtDbAgentKafka.PageReplyMessageData<EpicSvtTestEntity>

    export class GetAllSvtTestsReplyMessage extends EpicKafkaReplyMessageClass<GetAllSvtTestsReplyMessageData> {

        readonly type = MessageType.GetAllSvtTestsReply

    }

    // CREATE

    export type CreateSvtTestMessageData = {
        create: EpicSvtTestCreateRequest
    }

    export class CreateSvtTestMessage extends EpicKafkaMessageClass<CreateSvtTestMessageData> {

        readonly type = MessageType.CreateSvtTest

    }

    export type CreateSvtTestReplyMessageData = {
        entity: EpicSvtTestEntity
    }

    export class CreateSvtTestReplyMessage extends EpicKafkaReplyMessageClass<CreateSvtTestReplyMessageData> {

        readonly type = MessageType.CreateSvtTestReply

    }

    // UPDATE START (sent by the agent of a test setup when a test starts running; refused for a test that has a result)

    export type UpdateSvtTestStartMessageData = {
        id: number
        update: EpicSvtTestStartUpdate
    }

    export class UpdateSvtTestStartMessage extends EpicKafkaMessageClass<UpdateSvtTestStartMessageData> {

        readonly type = MessageType.UpdateSvtTestStart

    }

    export type UpdateSvtTestStartReplyMessageData = SvtDbAgentKafka.OneEntityReplyMessageData<EpicSvtTestEntity>

    export class UpdateSvtTestStartReplyMessage extends EpicKafkaReplyMessageClass<UpdateSvtTestStartReplyMessageData> {

        readonly type = MessageType.UpdateSvtTestStartReply

    }

    // UPDATE FINISH (sent by the test agent when a test has run)

    export type UpdateSvtTestFinishMessageData = {
        id: number
        update: EpicSvtTestFinishUpdate
    }

    export class UpdateSvtTestFinishMessage extends EpicKafkaMessageClass<UpdateSvtTestFinishMessageData> {

        readonly type = MessageType.UpdateSvtTestFinish

    }

    export type UpdateSvtTestFinishReplyMessageData = SvtDbAgentKafka.OneEntityReplyMessageData<EpicSvtTestEntity>

    export class UpdateSvtTestFinishReplyMessage extends EpicKafkaReplyMessageClass<UpdateSvtTestFinishReplyMessageData> {

        readonly type = MessageType.UpdateSvtTestFinishReply

    }

    // GET PROCESSING DATA (sent by the agent of a test setup before it runs a test)

    export type GetSvtTestProcessingDataMessageData = {
        /** The id of the test. */
        id: number
    }

    export class GetSvtTestProcessingDataMessage extends EpicKafkaMessageClass<GetSvtTestProcessingDataMessageData> {

        readonly type = MessageType.GetSvtTestProcessingData

    }

    export type GetSvtTestProcessingDataReplyMessageData = SvtDbAgentKafka.OneEntityReplyMessageData<EpicSvtTestProcessingData>

    export class GetSvtTestProcessingDataReplyMessage extends EpicKafkaReplyMessageClass<GetSvtTestProcessingDataReplyMessageData> {

        readonly type = MessageType.GetSvtTestProcessingDataReply

    }

    // QUEUE (sent by the Supervisor: a run of the tests is requested; needs the header `svt_userId`)

    export type QueueSvtTestsMessageData = {
        /** 1 to 100 different test ids. */
        ids: number[]
    }

    export class QueueSvtTestsMessage extends EpicKafkaMessageClass<QueueSvtTestsMessageData> {

        readonly type = MessageType.QueueSvtTests

    }

    /** One item for each id of the request, in the order of the request: `queued`, `notPending` or `notFound`. */
    export type QueueSvtTestsReplyMessageData = {
        items: EpicSvtTestQueueResult[]
    }

    export class QueueSvtTestsReplyMessage extends EpicKafkaReplyMessageClass<QueueSvtTestsReplyMessageData> {

        readonly type = MessageType.QueueSvtTestsReply

    }

    // FINISH QUEUED (sent by the Supervisor: a waiting test that never ran is cancelled, or its agent refused it)

    /** The result statuses of a test that waited and did not run. */
    export type FinishQueuedSvtTestsStatus = EpicSvtTestResultStatus.Cancelled | EpicSvtTestResultStatus.Error

    export type FinishQueuedSvtTestsMessageData = {
        /** 1 to 100 different test ids. */
        ids: number[]
        testResultStatus: FinishQueuedSvtTestsStatus
        /** One line that says why the test ended: 1 to 2000 characters, stored as it is. */
        resultMessage: string
    }

    export class FinishQueuedSvtTestsMessage extends EpicKafkaMessageClass<FinishQueuedSvtTestsMessageData> {

        readonly type = MessageType.FinishQueuedSvtTests

    }

    /** One item for each id of the request, in the order of the request: `finished`, `notQueued` or `notFound`. */
    export type FinishQueuedSvtTestsReplyMessageData = {
        items: EpicSvtTestQueueResult[]
    }

    export class FinishQueuedSvtTestsReplyMessage extends EpicKafkaReplyMessageClass<FinishQueuedSvtTestsReplyMessageData> {

        readonly type = MessageType.FinishQueuedSvtTestsReply

    }

    // GET QUEUE (the waiting tests, in the order in which they run)

    export type GetSvtTestQueueFilter = {
        /** Only the tests of these test setups. */
        testSetupIds?: number[]
    }

    export type GetSvtTestQueueData = {
        filter?: GetSvtTestQueueFilter
        pager?: EpicApiPager
    }

    export class GetSvtTestQueueMessage extends EpicKafkaMessageClass<GetSvtTestQueueData> {

        readonly type = MessageType.GetSvtTestQueue

    }

    /** The tests whose state is `QUEUED`, by `queuedAt`, then `id`. */
    export type GetSvtTestQueueReplyMessageData = SvtDbAgentKafka.PageReplyMessageData<EpicSvtTestQueueItemEntity>

    export class GetSvtTestQueueReplyMessage extends EpicKafkaReplyMessageClass<GetSvtTestQueueReplyMessageData> {

        readonly type = MessageType.GetSvtTestQueueReply

    }

    export type RequestMessage =
        | GetAllSvtTestsMessage
        | CreateSvtTestMessage
        | UpdateSvtTestStartMessage
        | UpdateSvtTestFinishMessage
        | GetSvtTestProcessingDataMessage
        | QueueSvtTestsMessage
        | FinishQueuedSvtTestsMessage
        | GetSvtTestQueueMessage

    export type ReplyMessage =
        | GetAllSvtTestsReplyMessage
        | CreateSvtTestReplyMessage
        | UpdateSvtTestStartReplyMessage
        | UpdateSvtTestFinishReplyMessage
        | GetSvtTestProcessingDataReplyMessage
        | QueueSvtTestsReplyMessage
        | FinishQueuedSvtTestsReplyMessage
        | GetSvtTestQueueReplyMessage

    export type Message =
        | RequestMessage
        | ReplyMessage

}
