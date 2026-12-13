import { Injectable, Logger } from '@nestjs/common'
import {
    EpicSvtDutEntityName,
    EpicSvtTestProcessingData,
    EpicSvtTestQueueOutcome,
    EpicSvtTestQueueResult,
    EpicSvtTestResultStatus,
    EpicSvtTestState,
} from 'svt-ts-types'
import { EpicSvtTestEntity, SvtDbAgentKafkaSvtTests } from 'svt-ts-types/kafka'

import {
    SvtDbEnumsService,
    SvtDbSvtTestProcessingData,
    SvtDbSvtTestQueueResult,
    SvtDbSvtTestSetupConfigsRepository,
    SvtDbSvtTestsRepository,
    SvtDbSvtTestTypeConfigsRepository,
    SvtDbSvtTestWithDut,
} from '../../../db/data'
import {
    optionalDateTime,
    optionalInteger,
    optionalIntegerList,
    optionalPager,
    optionalRecord,
    optionalStringList,
    optionalStringOrNullList,
    requireAllowedFilterKeys,
    requireInteger,
    requireRecord,
    SvtDbAgentNextHandlerDefinition,
    SvtDbAgentNextHandlers,
    SvtDbAgentNextMessageHandlers,
    SvtDbAgentNextRequestContext,
    SvtDbAgentNextRequestError,
    validateRequestData,
} from '../../dispatch'
import { toSvtTestSetupConfigWire } from '../svt-test-setup-configs'
import { toSvtTestSetupWire } from '../svt-test-setups'
import { toSvtTestTypeConfigWire } from '../svt-test-type-configs'
import { toSvtTestTypeWire } from '../svt-test-types'

import {
    SvtDbAgentNextSvtTestCreateDto,
    SvtDbAgentNextSvtTestFinishQueuedDto,
    SvtDbAgentNextSvtTestFinishUpdateDto,
    SvtDbAgentNextSvtTestQueueDto,
    SvtDbAgentNextSvtTestStartUpdateDto,
} from './svt-db-agent-next-svt-tests.dtos'


import MessageType = SvtDbAgentKafkaSvtTests.MessageType


const FILTER_KEYS = [
    'ids', 'dutEntityNames', 'dutId', 'testResultStatuses', 'testStates', 'testTypeConfigIds', 'testSetupConfigIds',
    'createdAtFrom', 'createdAtTo', 'startedAtFrom', 'startedAtTo', 'finishedAtFrom', 'finishedAtTo',
] as const

/** The keys of the filter of `GetSvtTestQueue`. */
const QUEUE_FILTER_KEYS = ['testSetupIds'] as const

/** The values of the filter `testStates`: the contract enum. */
const TEST_STATES: readonly string[] = Object.values(EpicSvtTestState)

/**
 * `GetAllSvtTests`, `CreateSvtTest`, `UpdateSvtTestStart`, `UpdateSvtTestFinish`, `GetSvtTestProcessingData`,
 * `QueueSvtTests`, `FinishQueuedSvtTests`, `GetSvtTestQueue` (`docs/messages.md` §3.16). Every contract filter works
 * (Q-H12: the C++ had `ids` only); timestamps travel as ISO 8601 UTC (R-6); the test's device must exist.
 * `testResultStatus` is the contract enum, which mirrors the database enum; `null` means no result yet.
 * `GetSvtTestProcessingData` (#473) builds each part with the code of the list message of its entity.
 *
 * The order of the states is enforced in one place only (D13 of #471): a test that has a result is not started, and the
 * queue writes only a test in the state that they expect. The repository decides it with the rows locked, and returns an
 * outcome; the handler makes the reply. A second start of a test without a result, and a finish in any state, are still
 * written, and logged.
 */
@Injectable()
@SvtDbAgentNextHandlers()
export class SvtDbAgentNextSvtTestsHandlers implements SvtDbAgentNextMessageHandlers {

    private readonly logger = new Logger(SvtDbAgentNextSvtTestsHandlers.name)

    constructor(
        private readonly tests: SvtDbSvtTestsRepository,
        private readonly typeConfigs: SvtDbSvtTestTypeConfigsRepository,
        private readonly setupConfigs: SvtDbSvtTestSetupConfigsRepository,
        private readonly enums: SvtDbEnumsService,
    ) {
    }

    getHandlerDefinitions(): SvtDbAgentNextHandlerDefinition<unknown, unknown>[] {
        return [
            { type: MessageType.GetAllSvtTests, replyType: MessageType.GetAllSvtTestsReply, handle: (data) => this.getAll(data) },
            {
                type: MessageType.CreateSvtTest,
                replyType: MessageType.CreateSvtTestReply,
                handle: (data, context) => this.create(data, context),
            },
            {
                type: MessageType.UpdateSvtTestStart,
                replyType: MessageType.UpdateSvtTestStartReply,
                handle: (data) => this.updateStart(data),
            },
            {
                type: MessageType.UpdateSvtTestFinish,
                replyType: MessageType.UpdateSvtTestFinishReply,
                handle: (data) => this.updateFinish(data),
            },
            {
                type: MessageType.GetSvtTestProcessingData,
                replyType: MessageType.GetSvtTestProcessingDataReply,
                handle: (data) => this.getProcessingData(data),
            },
            {
                type: MessageType.QueueSvtTests,
                replyType: MessageType.QueueSvtTestsReply,
                handle: (data, context) => this.queue(data, context),
            },
            {
                type: MessageType.FinishQueuedSvtTests,
                replyType: MessageType.FinishQueuedSvtTestsReply,
                handle: (data) => this.finishQueued(data),
            },
            { type: MessageType.GetSvtTestQueue, replyType: MessageType.GetSvtTestQueueReply, handle: (data) => this.getQueue(data) },
        ]
    }

    private async getAll(data: unknown): Promise<SvtDbAgentKafkaSvtTests.GetAllSvtTestsReplyMessageData> {
        const body = optionalRecord(data, 'data')
        const filter = optionalRecord(body['filter'], 'data.filter')
        requireAllowedFilterKeys(filter, FILTER_KEYS)
        const pager = optionalPager(body['pager'], 'data.pager')

        const page = await this.tests.findPage({
            ids: optionalIntegerList(filter['ids'], 'data.filter.ids'),
            dutEntityNames: optionalStringList(filter['dutEntityNames'], 'data.filter.dutEntityNames'),
            dutId: optionalInteger(filter['dutId'], 'data.filter.dutId'),
            testResultStatuses: optionalStringOrNullList(filter['testResultStatuses'], 'data.filter.testResultStatuses'),
            testStates: testStatesFilter(filter['testStates']),
            testTypeConfigIds: optionalIntegerList(filter['testTypeConfigIds'], 'data.filter.testTypeConfigIds'),
            testSetupConfigIds: optionalIntegerList(filter['testSetupConfigIds'], 'data.filter.testSetupConfigIds'),
            createdAtFrom: optionalDateTime(filter['createdAtFrom'], 'data.filter.createdAtFrom'),
            createdAtTo: optionalDateTime(filter['createdAtTo'], 'data.filter.createdAtTo'),
            startedAtFrom: optionalDateTime(filter['startedAtFrom'], 'data.filter.startedAtFrom'),
            startedAtTo: optionalDateTime(filter['startedAtTo'], 'data.filter.startedAtTo'),
            finishedAtFrom: optionalDateTime(filter['finishedAtFrom'], 'data.filter.finishedAtFrom'),
            finishedAtTo: optionalDateTime(filter['finishedAtTo'], 'data.filter.finishedAtTo'),
        }, pager)
        return { items: page.items.map(toWire), totalCount: page.totalCount }
    }

    /**
     * `data.create = { dutEntityName, dutId, testTypeConfigId, testSetupConfigId }`; the device and both configs must
     * exist. The test records the user of the request as its creator.
     */
    private async create(
        data: unknown,
        context: SvtDbAgentNextRequestContext,
    ): Promise<SvtDbAgentKafkaSvtTests.CreateSvtTestReplyMessageData> {
        const create = validateRequestData(SvtDbAgentNextSvtTestCreateDto, requireRecord(data, 'data')['create'], 'data.create')
        await this.assertDutExists(create.dutEntityName, create.dutId)
        if (!(await this.typeConfigs.findById(create.testTypeConfigId))) {
            throw SvtDbAgentNextRequestError.badRequest(`Test type config ${create.testTypeConfigId} does not exist`)
        }
        if (!(await this.setupConfigs.findById(create.testSetupConfigId))) {
            throw SvtDbAgentNextRequestError.badRequest(`Test setup config ${create.testSetupConfigId} does not exist`)
        }

        const created = await this.tests.create({
            dutEntityName: create.dutEntityName,
            dutId: create.dutId,
            testTypeConfigId: create.testTypeConfigId,
            testSetupConfigId: create.testSetupConfigId,
            createdByUserId: context.userId,
        })
        return { entity: toWire(created) }
    }

    /**
     * `data.id` + `data.update.startedAt`. A test that has a result is not started (D13 of #471): the repository decides it
     * with the row locked. A second start of a test without a result replaces the first.
     */
    private async updateStart(data: unknown): Promise<SvtDbAgentKafkaSvtTests.UpdateSvtTestStartReplyMessageData> {
        const body = requireRecord(data, 'data')
        const id = requireInteger(body['id'], 'data.id')
        const update = validateRequestData(SvtDbAgentNextSvtTestStartUpdateDto, body['update'], 'data.update')

        const result = await this.tests.start(id, new Date(update.startedAt))
        switch (result.outcome) {
            case 'notFound':
                throw testNotFound(id)
            case 'hasResult':
                throw SvtDbAgentNextRequestError.badRequest(
                    `Test ${id} has a result already (${result.testResultStatus}): it cannot be started`,
                )
            case 'started':
                if (result.previousStartedAt) {
                    this.logger.warn(`Test ${id} was already started at ${result.previousStartedAt.toISOString()}; overwritten`)
                }
                return { entity: toWire(result.test) }
        }
    }

    /**
     * `data.id` + `data.update.{ finishedAt, pathToResult, testResultStatus, resultMessage? }`. The finish writes its four
     * columns: without `resultMessage` (or with `null`) the test has no result message after it.
     */
    private async updateFinish(data: unknown): Promise<SvtDbAgentKafkaSvtTests.UpdateSvtTestFinishReplyMessageData> {
        const body = requireRecord(data, 'data')
        const id = requireInteger(body['id'], 'data.id')
        const update = validateRequestData(SvtDbAgentNextSvtTestFinishUpdateDto, body['update'], 'data.update')
        // the contract enum mirrors the database enum; the live catalog catches the two drifting apart
        const statuses = await this.enums.getValues('testResultStatus')
        if (!statuses.includes(update.testResultStatus)) {
            throw SvtDbAgentNextRequestError.badRequest(`${update.testResultStatus} is not a value of the testResultStatus enum`)
        }

        const current = await this.requireTest(id)
        if (!current.test.startedAt) {
            this.logger.warn(`Test ${id} is finished without having been started`)
        }
        if (current.test.finishedAt) {
            this.logger.warn(`Test ${id} was already finished at ${current.test.finishedAt.toISOString()}; overwriting`)
        }
        const updated = await this.tests.update(id, {
            finishedAt: new Date(update.finishedAt),
            pathToResult: update.pathToResult,
            testResultStatus: update.testResultStatus,
            resultMessage: update.resultMessage ?? null,
        })
        return { entity: toWire(updated) }
    }

    /**
     * `data.id`: the test, its two configurations with their bodies, its test type, its test setup and its device, in
     * one snapshot. Needs no user and records nothing.
     */
    private async getProcessingData(data: unknown): Promise<SvtDbAgentKafkaSvtTests.GetSvtTestProcessingDataReplyMessageData> {
        const id = requireInteger(requireRecord(data, 'data')['id'], 'data.id')

        const found = await this.tests.findProcessingData(id)
        if (!found) {
            throw testNotFound(id)
        }
        return { entity: toProcessingDataWire(found) }
    }

    /**
     * `data.ids`: each test that waits for nothing yet (`PENDING`) gets its place in the queue, in the name of the user of
     * the header, which the message needs. One item per id, in the order of the request.
     */
    private async queue(
        data: unknown,
        context: SvtDbAgentNextRequestContext,
    ): Promise<SvtDbAgentKafkaSvtTests.QueueSvtTestsReplyMessageData> {
        if (context.userId === null) {
            throw SvtDbAgentNextRequestError.badRequest('QueueSvtTests needs the header svt_userId')
        }
        const queue = validateRequestData(SvtDbAgentNextSvtTestQueueDto, data, 'data')

        const results = await this.tests.queue(queue.ids, context.userId)
        return { items: results.map(toQueueResultWire) }
    }

    /**
     * `data.ids`, `data.testResultStatus` (`CANCELLED` or `ERROR`) and `data.resultMessage`: each test that waits in the
     * queue (`QUEUED`) ends with them, without a start. No user is recorded: the message says who or what ended it.
     */
    private async finishQueued(data: unknown): Promise<SvtDbAgentKafkaSvtTests.FinishQueuedSvtTestsReplyMessageData> {
        const finish = validateRequestData(SvtDbAgentNextSvtTestFinishQueuedDto, data, 'data')

        const results = await this.tests.finishQueued({
            ids: finish.ids,
            testResultStatus: finish.testResultStatus,
            resultMessage: finish.resultMessage,
        })
        return { items: results.map(toQueueResultWire) }
    }

    /** The waiting tests in the order in which they run, each with its test setup. Needs no user and writes nothing. */
    private async getQueue(data: unknown): Promise<SvtDbAgentKafkaSvtTests.GetSvtTestQueueReplyMessageData> {
        const body = optionalRecord(data, 'data')
        const filter = optionalRecord(body['filter'], 'data.filter')
        requireAllowedFilterKeys(filter, QUEUE_FILTER_KEYS)
        const pager = optionalPager(body['pager'], 'data.pager')

        const page = await this.tests.findQueue({
            testSetupIds: optionalIntegerList(filter['testSetupIds'], 'data.filter.testSetupIds'),
        }, pager)
        return {
            items: page.items.map((item) => ({ testSetupId: item.testSetupId, test: toWire(item.test) })),
            totalCount: page.totalCount,
        }
    }

    private async requireTest(id: number): Promise<SvtDbSvtTestWithDut> {
        const test = await this.tests.findById(id)
        if (!test) {
            throw testNotFound(id)
        }
        return test
    }

    /** The device under test: a row of the table the entity name denotes (no foreign key can enforce it). */
    private async assertDutExists(dutEntityName: string, dutId: number): Promise<void> {
        const names = await this.enums.getValues('dutEntityName')
        if (!names.includes(dutEntityName)) {
            throw SvtDbAgentNextRequestError.badRequest(`${dutEntityName} is not a value of the dutEntityName enum`)
        }
        if (!(await this.tests.findDevice(dutEntityName, dutId))) {
            throw SvtDbAgentNextRequestError.badRequest(`${dutEntityName} ${dutId} does not exist`)
        }
    }

}

function testNotFound(id: number): SvtDbAgentNextRequestError {
    return SvtDbAgentNextRequestError.notFound(`Test ${id} not found`)
}

function toWire({ test, dutEntityName, dutId }: SvtDbSvtTestWithDut): EpicSvtTestEntity {
    return {
        id: test.id,
        dutEntityName: dutEntityName as EpicSvtDutEntityName | null,
        dutId,
        testTypeConfigId: test.testTypeConfig.id,
        testSetupConfigId: test.testSetupConfig.id,
        createdAt: toIso(test.createdAt),
        startedAt: toIso(test.startedAt),
        finishedAt: toIso(test.finishedAt),
        pathToResult: test.pathToResult,
        testResultStatus: test.testResultStatus as EpicSvtTestResultStatus | null,
        resultMessage: test.resultMessage,
        createdByUserId: test.createdByUser?.id ?? null,
        createdByUserName: test.createdByUser?.getEntity().name ?? null,
        queuedAt: toIso(test.queuedAt),
        queuedByUserId: test.queuedByUser?.id ?? null,
        queuedByUserName: test.queuedByUser?.getEntity().name ?? null,
    }
}

/** One item of the reply of `QueueSvtTests` or `FinishQueuedSvtTests`: the outcome and the state are contract values. */
function toQueueResultWire(result: SvtDbSvtTestQueueResult): EpicSvtTestQueueResult {
    return {
        id: result.id,
        outcome: result.outcome as EpicSvtTestQueueOutcome,
        state: result.state as EpicSvtTestState | null,
        testSetupId: result.testSetupId,
    }
}

/** The reply of `GetSvtTestProcessingData`: each part as the list message of its entity gives it. */
function toProcessingDataWire(data: SvtDbSvtTestProcessingData): EpicSvtTestProcessingData {
    return {
        test: toWire(data.test),
        testTypeConfig: { ...toSvtTestTypeConfigWire(data.testTypeConfig), configBody: data.testTypeConfig.configBody },
        testType: toSvtTestTypeWire(data.testType),
        testSetupConfig: { ...toSvtTestSetupConfigWire(data.testSetupConfig), configBody: data.testSetupConfig.configBody },
        testSetup: toSvtTestSetupWire(data.testSetup),
        dut: {
            entityName: data.test.dutEntityName as EpicSvtDutEntityName | null,
            id: data.test.dutId,
            serialNumber: data.dut?.serialNumber ?? null,
            type: data.dut?.type ?? null,
        },
    }
}

/** The filter `testStates`: a list of values of `EpicSvtTestState`. */
function testStatesFilter(value: unknown): string[] | undefined {
    const states = optionalStringList(value, 'data.filter.testStates')
    const unknown = states?.find((state) => !TEST_STATES.includes(state))
    if (unknown !== undefined) {
        throw SvtDbAgentNextRequestError.badRequest(
            `Error: "${unknown}" is not a test state: ${TEST_STATES.join(', ')}`,
        )
    }
    return states
}

function toIso(date: Date | null): string | null {
    return date ? date.toISOString() : null
}
