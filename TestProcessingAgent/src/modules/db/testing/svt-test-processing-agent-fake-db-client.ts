import { EpicSvtDutEntityName, EpicSvtTestProcessingData, EpicSvtTestSetup, SvtUser, SvtUserRole } from 'svt-ts-types'
import {
    EpicKafkaReplyStatus,
    EpicSvtTestFinishUpdate,
    SvtDbAgentKafkaSvtTests,
    SvtDbAgentKafkaSvtTestSetups,
    SvtDbAgentKafkaUsers,
} from 'svt-ts-types/kafka'

import {
    SVT_TEST_PROCESSING_AGENT_DB_NOT_READY,
    SvtTestProcessingAgentDbClient,
    SvtTestProcessingAgentDbReply,
    SvtTestProcessingAgentDbRequestOptions,
} from '../svt-test-processing-agent-db-client'


/**
 * A row of `GetAllSvtTestSetups` as the DB agent sends it: the DB allows `NULL` in `name` and `generalLocation`
 * (`DbAgentNext/docs/database-schema.md` §5.4), though `EpicSvtTestSetup` types them as texts.
 */
export type SvtTestProcessingAgentFakeTestSetup = Omit<EpicSvtTestSetup, 'name' | 'generalLocation'> & {
    name: string | null
    generalLocation: string | null
}

/** One request that the fake got. */
export type SvtTestProcessingAgentFakeDbRequest = {
    type: string
    data: Record<string, unknown>
    options: SvtTestProcessingAgentDbRequestOptions
}

/** How the fake answers: a reply, a promise of one, or an error (a rejection: no reply). */
export type SvtTestProcessingAgentFakeDbAnswer = (
    request: SvtTestProcessingAgentFakeDbRequest,
) => SvtTestProcessingAgentDbReply | Promise<SvtTestProcessingAgentDbReply>

const TEST_TYPES: string[] = [
    SvtDbAgentKafkaSvtTests.MessageType.GetSvtTestProcessingData,
    SvtDbAgentKafkaSvtTests.MessageType.UpdateSvtTestStart,
    SvtDbAgentKafkaSvtTests.MessageType.UpdateSvtTestFinish,
]

const WRITE_TYPES: string[] = [
    SvtDbAgentKafkaSvtTests.MessageType.UpdateSvtTestStart,
    SvtDbAgentKafkaSvtTests.MessageType.UpdateSvtTestFinish,
]

/**
 * A client of the DB agent in memory, for tests and for the specs that need a broker but no DB agent. It records every
 * request. `ready` false makes it reject as the real client does before it can send; setting it back to true tells the
 * listeners of `onReady`, as the real client does when its consumer gets its partition.
 *
 * It answers as the DB agent does (`DbAgentNext/docs/messages.md`): `GetAllSvtTestSetups` with the setups of
 * {@link setSetup} (by the filter `ids`, or all of them), `GetAllUsers` with the users of {@link setUser} (the same);
 * `GetSvtTestProcessingData`, `UpdateSvtTestStart` and `UpdateSvtTestFinish` (#475) with the tests of {@link setTest}
 * (`NotFound`, `Test <id> not found`, for another id; the two updates change the test, as the DB agent does, also when
 * it was started or finished before); any other type by {@link answer}, else `BadRequest Unknown request type`. A
 * function of {@link answer} for one of these types replaces the default answer.
 */
export class SvtTestProcessingAgentFakeDbClient extends SvtTestProcessingAgentDbClient {

    readonly requests: SvtTestProcessingAgentFakeDbRequest[] = []
    private readyNow = true
    private readonly setups = new Map<number, SvtTestProcessingAgentFakeTestSetup>()
    private readonly users = new Map<number, SvtUser>()
    private readonly tests = new Map<number, EpicSvtTestProcessingData>()
    private readonly answers = new Map<string, SvtTestProcessingAgentFakeDbAnswer>()

    /** False: every request rejects with `The DB client is not ready`. */
    get ready(): boolean {
        return this.readyNow
    }

    set ready(ready: boolean) {
        const became = ready && !this.readyNow
        this.readyNow = ready
        if (became) {
            this.notifyReady()
        }
    }

    override get isReady(): boolean {
        return this.readyNow
    }

    /** A test setup that `GetAllSvtTestSetups` gives; `removeSetup` takes it away. */
    setSetup(setup: SvtTestProcessingAgentFakeTestSetup): void {
        this.setups.set(setup.id, structuredClone(setup))
    }

    removeSetup(id: number): void {
        this.setups.delete(id)
    }

    /** A user that `GetAllUsers` gives; `removeUser` takes it away. */
    setUser(user: SvtUser): void {
        this.users.set(user.id, structuredClone(user))
    }

    removeUser(id: number): void {
        this.users.delete(id)
    }

    /** A test that `GetSvtTestProcessingData` gives and the two updates change; `test(id)` reads it back. */
    setTest(data: EpicSvtTestProcessingData): void {
        this.tests.set(data.test.id, structuredClone(data))
    }

    /** The test of {@link setTest} as the updates left it, or `undefined`. */
    test(id: number): EpicSvtTestProcessingData | undefined {
        return structuredClone(this.tests.get(id))
    }

    /** The writes of the start and the finish of tests, in their order: `[type, data]`. */
    get writes(): [string, Record<string, unknown>][] {
        return this.requests.filter(({ type }) => WRITE_TYPES.includes(type)).map(({ type, data }) => [type, data])
    }

    /** Answers every request of this type with the function, instead of the default answer. */
    answer(type: string, answer: SvtTestProcessingAgentFakeDbAnswer): void {
        this.answers.set(type, answer)
    }

    /** Answers the requests of this type by the default answer again (after {@link answer} or {@link hang}). */
    answerByRules(type: string): void {
        this.answers.delete(type)
    }

    /** Requests of this type never get a reply (as a DB agent that hangs; the real client would time out). */
    hang(type: string): void {
        this.answers.set(type, () => new Promise<never>(() => undefined))
    }

    request(
        type: string,
        data: Record<string, unknown>,
        options: SvtTestProcessingAgentDbRequestOptions = {},
    ): Promise<SvtTestProcessingAgentDbReply> {
        const request = { type, data: structuredClone(data), options: { ...options } }
        this.requests.push(request)
        if (!this.ready) {
            return Promise.reject(new Error(SVT_TEST_PROCESSING_AGENT_DB_NOT_READY))
        }
        const answer = this.answers.get(type)
        if (answer) {
            try {
                return Promise.resolve(answer(request))
            }
            catch (error) {
                return Promise.reject(error instanceof Error ? error : new Error(String(error)))
            }
        }
        if (type === SvtDbAgentKafkaSvtTestSetups.MessageType.GetAllSvtTestSetups) {
            const items = listed(this.setups, data)
            return Promise.resolve(dbReply(`${type}Reply`, EpicKafkaReplyStatus.Success, { items, totalCount: items.length }))
        }
        if (type === SvtDbAgentKafkaUsers.MessageType.GetAllUsers) {
            const items = listed(this.users, data)
            return Promise.resolve(dbReply(`${type}Reply`, EpicKafkaReplyStatus.Success, { items, totalCount: items.length }))
        }
        if (TEST_TYPES.includes(type)) {
            return Promise.resolve(this.answerTest(type, data))
        }
        return Promise.resolve(dbReply(`${type}Reply`, EpicKafkaReplyStatus.BadRequest, null, `Unknown request type: ${type}`))
    }

    private answerTest(type: string, data: Record<string, unknown>): SvtTestProcessingAgentDbReply {
        const id = data['id']
        const stored = typeof id === 'number' ? this.tests.get(id) : undefined
        if (!stored) {
            return dbReply(`${type}Reply`, EpicKafkaReplyStatus.NotFound, null, `Test ${String(id)} not found`)
        }
        if (type === SvtDbAgentKafkaSvtTests.MessageType.UpdateSvtTestStart) {
            stored.test.startedAt = (data['update'] as { startedAt: string }).startedAt
        }
        if (type === SvtDbAgentKafkaSvtTests.MessageType.UpdateSvtTestFinish) {
            const update = data['update'] as EpicSvtTestFinishUpdate
            stored.test.finishedAt = update.finishedAt
            stored.test.pathToResult = update.pathToResult
            stored.test.testResultStatus = update.testResultStatus
            stored.test.resultMessage = update.resultMessage ?? null
        }
        const entity = type === SvtDbAgentKafkaSvtTests.MessageType.GetSvtTestProcessingData ? stored : stored.test
        return dbReply(`${type}Reply`, EpicKafkaReplyStatus.Success, { entity: structuredClone(entity) })
    }

}


/** The items of a map by the filter `ids` of a list request (all of them without it), sorted by id, as copies. */
function listed<T extends { id: number }>(items: Map<number, T>, data: Record<string, unknown>): T[] {
    const ids = (data['filter'] as { ids?: number[] } | undefined)?.ids
    return structuredClone([...items.values()].filter(({ id }) => !ids || ids.includes(id)).sort((a, b) => a.id - b.id))
}

/** A reply of the DB agent: `error.code` is 0 for `Success` and -1 for any other status, as the DB agent writes it. */
export function dbReply(
    type: string,
    status: EpicKafkaReplyStatus,
    data: Record<string, any> | null,
    message = '',
): SvtTestProcessingAgentDbReply {
    return {
        type,
        status,
        data,
        error: { code: status === EpicKafkaReplyStatus.Success ? 0 : -1, message },
    }
}

/** A user as `GetAllUsers` gives it (made-up name and login). */
export function fakeUser(changes: Partial<SvtUser> = {}): SvtUser {
    return {
        id: 12,
        login: 'ada.example',
        name: 'Ada Example',
        role: SvtUserRole.Developer,
        isActive: true,
        createdAt: '2026-11-01T08:00:00.000Z',
        ...changes,
    }
}

/** A test setup as `GetAllSvtTestSetups` gives it (a name or a location may be `null`). */
export function fakeTestSetup(changes: Partial<SvtTestProcessingAgentFakeTestSetup> = {}): SvtTestProcessingAgentFakeTestSetup {
    return {
        id: 7,
        name: 'Dummy bench 1',
        defaultConfigId: 31,
        generalLocation: 'CERN',
        ...changes,
    }
}

/**
 * The data of a test as `GetSvtTestProcessingData` gives it (made-up names): test 123 of the setup 7, the test type
 * `Sweep` of the family `Fake` (`Run` inside the tool), a chip with a serial number. `changes` replaces whole parts.
 */
export function fakeProcessingData(changes: Partial<EpicSvtTestProcessingData> = {}): EpicSvtTestProcessingData {
    return {
        test: {
            id: 123,
            dutEntityName: EpicSvtDutEntityName.Chip,
            dutId: 45,
            testTypeConfigId: 8,
            testSetupConfigId: 3,
            createdAt: '2026-12-12T09:00:00.000Z',
            startedAt: null,
            finishedAt: null,
            pathToResult: null,
            testResultStatus: null,
            resultMessage: null,
            createdByUserId: 12,
            createdByUserName: 'Ada Example',
            queuedAt: null,
            queuedByUserId: null,
            queuedByUserName: null,
        },
        testTypeConfig: { id: 8, testTypeId: 5, name: 'Short run', note: null, createdAt: '2026-12-01', configBody: '{"steps": 2}' },
        testType: { id: 5, name: 'Sweep', dutTypes: ['MOSAIX'], family: 'Fake', familyTestType: 'Run' },
        testSetupConfig: { id: 3, setupId: 7, name: 'Bench', note: null, createdAt: '2026-12-01', configBody: '{bench: 1}' },
        testSetup: { id: 7, name: 'Dummy bench 1', defaultConfigId: 3, generalLocation: 'CERN' },
        dut: { entityName: EpicSvtDutEntityName.Chip, id: 45, serialNumber: 'CHIP-0001', type: 'MOSAIX' },
        ...changes,
    }
}
