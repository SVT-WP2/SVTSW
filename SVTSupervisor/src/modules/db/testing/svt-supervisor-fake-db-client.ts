import {
    EpicSvtDutEntityName,
    EpicSvtTestQueueOutcome,
    EpicSvtTestQueueResult,
    EpicSvtTestResultStatus,
    EpicSvtTestState,
    SvtUser,
    SvtUserRole,
} from 'svt-ts-types'
import {
    EpicKafkaReplyStatus,
    EpicSvtTestQueueItemEntity,
    SvtDbAgentKafkaSvtTests,
    SvtDbAgentKafkaUsers,
} from 'svt-ts-types/kafka'

import {
    SVT_SUPERVISOR_DB_NOT_READY,
    SvtSupervisorDbClient,
    SvtSupervisorDbReply,
    SvtSupervisorDbRequestOptions,
} from '../svt-supervisor-db-client'


/** One request that the fake got. */
export type SvtSupervisorFakeDbRequest = {
    type: string
    data: Record<string, unknown>
    options: SvtSupervisorDbRequestOptions
}

/** How the fake answers: a reply, a promise of one, or an error (a rejection: no reply). */
export type SvtSupervisorFakeDbAnswer = (
    request: SvtSupervisorFakeDbRequest,
) => SvtSupervisorDbReply | Promise<SvtSupervisorDbReply>

/** A request whose answer the spec gives later ({@link SvtSupervisorFakeDbClient.defer}). */
export type SvtSupervisorDeferredDbRequest = SvtSupervisorFakeDbRequest & {
    /**
     * Answers by the rules of the DB agent: with the data of the moment the request came (a late answer of an early read),
     * or of this moment (a write that the DB agent makes late), as {@link SvtSupervisorFakeDbClient.defer} said.
     */
    release: () => void
    /** Answers with no reply (as a request that timed out). */
    fail: (error?: Error) => void
}

/** A test of the fake DB: the columns that the queue reads and writes, and the setup of its setup configuration. */
export type SvtSupervisorFakeDbTest = {
    id: number
    testSetupId: number
    queuedAt: string | null
    queuedByUserId: number | null
    startedAt: string | null
    finishedAt: string | null
    testResultStatus: EpicSvtTestResultStatus | null
    resultMessage: string | null
}

const MAX_ID = 2147483647
const MAX_IDS = 100
const MAX_RESULT_MESSAGE = 2000
/** The time of the fake DB: one second later for each write of the queue, so that the order of the requests is the order. */
const CLOCK_START = Date.UTC(2026, 11, 13, 10, 0, 0)

/**
 * A client of the DB agent in memory, for tests and for the specs that need a broker but no DB agent. It records every
 * request. `ready` false makes it reject as the real client does before it can send; setting it back to true tells the
 * listeners of `onReady`, as the real client does when its consumer gets its partition.
 *
 * It answers as the DB agent does (`DbAgentNext/docs/messages.md`):
 *
 * - `GetAllUsers` with the users of {@link setUser} (by the filter `ids`, or all of them);
 * - **the queue** (#484, its rules): the tests of {@link addTest}, `QueueSvtTests` (a `PENDING` test gets `queuedAt` and
 *   the user of the header; the header is needed), `FinishQueuedSvtTests` (a `QUEUED` test gets its result; any other is
 *   `notQueued`), `GetSvtTestQueue` (the `QUEUED` tests by `queuedAt`, then `id`; the filter `testSetupIds`, the pager),
 *   and, as an agent sends them, `UpdateSvtTestStart` (refused for a test that has a result) and `UpdateSvtTestFinish`
 *   (written in any state). {@link startTest} and {@link finishTest} let a spec play an agent;
 * - any other type by {@link answer}, else `BadRequest Unknown request type`. A function of {@link answer} replaces the
 *   default answer of its type; {@link hang} gives no answer, {@link defer} the answer when the spec says.
 */
export class SvtSupervisorFakeDbClient extends SvtSupervisorDbClient {

    readonly requests: SvtSupervisorFakeDbRequest[] = []
    /** The requests of the types of {@link defer} that wait for their answer, in their order. */
    readonly deferred: SvtSupervisorDeferredDbRequest[] = []
    private readyNow = true
    private readonly users = new Map<number, SvtUser>()
    private readonly tests = new Map<number, SvtSupervisorFakeDbTest>()
    private readonly answers = new Map<string, SvtSupervisorFakeDbAnswer>()
    private clock = 0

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

    /** A user that `GetAllUsers` gives; `removeUser` takes it away. */
    setUser(user: SvtUser): void {
        this.users.set(user.id, structuredClone(user))
    }

    removeUser(id: number): void {
        this.users.delete(id)
    }

    /** A test of the setup `testSetupId`, `PENDING` unless `changes` say otherwise. */
    addTest(id: number, testSetupId: number, changes: Partial<SvtSupervisorFakeDbTest> = {}): void {
        this.tests.set(id, {
            id,
            testSetupId,
            queuedAt: null,
            queuedByUserId: null,
            startedAt: null,
            finishedAt: null,
            testResultStatus: null,
            resultMessage: null,
            ...changes,
        })
    }

    /** A test as the fake DB has it now, as a copy; `undefined` when it has none of this id. */
    test(id: number): SvtSupervisorFakeDbTest | undefined {
        const test = this.tests.get(id)
        return test && { ...test }
    }

    /** The state of a test by the rule of the DB agent; `null` when it has none of this id. */
    stateOf(id: number): EpicSvtTestState | null {
        const test = this.tests.get(id)
        return test ? svtSupervisorFakeTestState(test) : null
    }

    /** The waiting tests of a setup (or of all), in the order of the queue. */
    queued(testSetupId?: number): number[] {
        return this.queue().filter((test) => testSetupId === undefined || test.testSetupId === testSetupId).map(({ id }) => id)
    }

    /** As an agent records a start (`UpdateSvtTestStart`): refused for a test that has a result (D13). */
    startTest(id: number, startedAt = this.now()): SvtSupervisorDbReply {
        const type = `${SvtDbAgentKafkaSvtTests.MessageType.UpdateSvtTestStart}Reply`
        const test = this.tests.get(id)
        if (!test) {
            return dbReply(type, EpicKafkaReplyStatus.NotFound, null, `Test ${id} not found`)
        }
        if (test.testResultStatus !== null) {
            return dbReply(type, EpicKafkaReplyStatus.BadRequest, null,
                `Test ${id} has a result already (${test.testResultStatus}): it cannot be started`)
        }
        test.startedAt = startedAt
        return dbReply(type, EpicKafkaReplyStatus.Success, { entity: this.entity(test) })
    }

    /** As an agent records a finish (`UpdateSvtTestFinish`): written in any state, as the DB agent does. */
    finishTest(id: number, status: EpicSvtTestResultStatus, message: string | null = null): SvtSupervisorDbReply {
        const type = `${SvtDbAgentKafkaSvtTests.MessageType.UpdateSvtTestFinish}Reply`
        const test = this.tests.get(id)
        if (!test) {
            return dbReply(type, EpicKafkaReplyStatus.NotFound, null, `Test ${id} not found`)
        }
        test.finishedAt = this.now()
        test.testResultStatus = status
        test.resultMessage = message
        return dbReply(type, EpicKafkaReplyStatus.Success, { entity: this.entity(test) })
    }

    /** Answers every request of this type with the function, instead of the default answer. */
    answer(type: string, answer: SvtSupervisorFakeDbAnswer): void {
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

    /**
     * Requests of this type wait in {@link deferred} until the spec answers them. `when`: the DB agent takes the request as
     * it comes (`request`: a read sees the data of that moment, a write is made at once) or as it is released (`release`).
     */
    defer(type: string, when: 'request' | 'release' = 'request'): void {
        this.answers.set(type, (request) => new Promise<SvtSupervisorDbReply>((resolve, reject) => {
            const reply = when === 'request' ? this.byRules(request) : null
            this.deferred.push({
                ...request,
                release: () => resolve(reply ?? this.byRules(request)),
                fail: (error = new Error('The DB agent did not answer within 5000 ms')) => reject(error),
            })
        }))
    }

    /** The requests of a type, in their order. */
    sent(type: string): SvtSupervisorFakeDbRequest[] {
        return this.requests.filter((request) => request.type === type)
    }

    request(
        type: string,
        data: Record<string, unknown>,
        options: SvtSupervisorDbRequestOptions = {},
    ): Promise<SvtSupervisorDbReply> {
        const request = { type, data: structuredClone(data), options: { ...options } }
        this.requests.push(request)
        if (!this.ready) {
            return Promise.reject(new Error(SVT_SUPERVISOR_DB_NOT_READY))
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
        return Promise.resolve(this.byRules(request))
    }

    /** The answer of the DB agent. */
    private byRules({ type, data, options }: SvtSupervisorFakeDbRequest): SvtSupervisorDbReply {
        const replyType = `${type}Reply`
        const refuse = (message: string) => dbReply(replyType, EpicKafkaReplyStatus.BadRequest, null, message)
        switch (type) {
            case SvtDbAgentKafkaUsers.MessageType.GetAllUsers: {
                const items = listed(this.users, data)
                return dbReply(replyType, EpicKafkaReplyStatus.Success, { items, totalCount: items.length })
            }
            case SvtDbAgentKafkaSvtTests.MessageType.QueueSvtTests: {
                if (options.userId === undefined) {
                    return refuse('QueueSvtTests needs the header svt_userId')
                }
                const problem = idsProblem(data, ['ids'])
                if (problem) {
                    return refuse(problem)
                }
                const queuedAt = this.tick()
                const items = (data['ids'] as number[]).map((id) => this.outcome(id, (test) => {
                    if (svtSupervisorFakeTestState(test) !== EpicSvtTestState.Pending) {
                        return EpicSvtTestQueueOutcome.NotPending
                    }
                    test.queuedAt = queuedAt
                    test.queuedByUserId = options.userId!
                    return EpicSvtTestQueueOutcome.Queued
                }))
                return dbReply(replyType, EpicKafkaReplyStatus.Success, { items })
            }
            case SvtDbAgentKafkaSvtTests.MessageType.FinishQueuedSvtTests: {
                const problem = idsProblem(data, ['ids', 'testResultStatus', 'resultMessage'])
                if (problem) {
                    return refuse(problem)
                }
                const status = data['testResultStatus']
                if (status !== EpicSvtTestResultStatus.Cancelled && status !== EpicSvtTestResultStatus.Error) {
                    return refuse('data: testResultStatus must be CANCELLED or ERROR: a test that waits did not run')
                }
                const message = data['resultMessage']
                if (typeof message !== 'string' || message.length < 1 || message.length > MAX_RESULT_MESSAGE) {
                    return refuse('data: resultMessage must be 1 to 2000 characters long')
                }
                if (message.includes('\u0000')) {
                    return refuse('data: resultMessage must not contain the character NUL (U+0000)')
                }
                const finishedAt = this.tick()
                const items = (data['ids'] as number[]).map((id) => this.outcome(id, (test) => {
                    if (svtSupervisorFakeTestState(test) !== EpicSvtTestState.Queued) {
                        return EpicSvtTestQueueOutcome.NotQueued
                    }
                    test.finishedAt = finishedAt
                    test.testResultStatus = status
                    test.resultMessage = message
                    return EpicSvtTestQueueOutcome.Finished
                }))
                return dbReply(replyType, EpicKafkaReplyStatus.Success, { items })
            }
            case SvtDbAgentKafkaSvtTests.MessageType.GetSvtTestQueue:
                return this.queueReply(replyType, data)
            case SvtDbAgentKafkaSvtTests.MessageType.UpdateSvtTestStart: {
                const update = data['update'] as { startedAt?: unknown } | undefined
                return { ...this.startTest(Number(data['id']), typeof update?.startedAt === 'string' ? update.startedAt : undefined) }
            }
            case SvtDbAgentKafkaSvtTests.MessageType.UpdateSvtTestFinish: {
                const update = (data['update'] ?? {}) as { testResultStatus?: EpicSvtTestResultStatus; resultMessage?: string | null }
                const status = update.testResultStatus ?? EpicSvtTestResultStatus.Error
                return this.finishTest(Number(data['id']), status, update.resultMessage ?? null)
            }
            default:
                return refuse(`Unknown request type: ${type}`)
        }
    }

    private queueReply(replyType: string, data: Record<string, unknown>): SvtSupervisorDbReply {
        const filter = (data['filter'] ?? {}) as Record<string, unknown>
        const unknownKey = Object.keys(filter).find((key) => key !== 'testSetupIds')
        if (unknownKey) {
            return dbReply(replyType, EpicKafkaReplyStatus.BadRequest, null, `Error: ${unknownKey} is not an allowed filter.`)
        }
        const setups = filter['testSetupIds'] as number[] | undefined
        const tests = this.queue().filter((test) => !setups || setups.includes(test.testSetupId))
        const pager = data['pager'] as { limit?: number; offset?: number } | null | undefined
        const page = pager ? tests.slice(pager.offset ?? 0, (pager.offset ?? 0) + (pager.limit ?? 20)) : tests
        const items: EpicSvtTestQueueItemEntity[] = page.map((test) => ({ testSetupId: test.testSetupId, test: this.entity(test) }))
        return dbReply(replyType, EpicKafkaReplyStatus.Success, { items, totalCount: tests.length })
    }

    /** The `QUEUED` tests by `queuedAt`, then `id`. */
    private queue(): SvtSupervisorFakeDbTest[] {
        return [...this.tests.values()]
            .filter((test) => svtSupervisorFakeTestState(test) === EpicSvtTestState.Queued)
            .sort((a, b) => a.queuedAt!.localeCompare(b.queuedAt!) || a.id - b.id)
    }

    /** The item of one id of a write of the queue: `notFound`, or what `write` did, with the state after it. */
    private outcome(id: number, write: (test: SvtSupervisorFakeDbTest) => EpicSvtTestQueueOutcome): EpicSvtTestQueueResult {
        const test = this.tests.get(id)
        if (!test) {
            return { id, outcome: EpicSvtTestQueueOutcome.NotFound, state: null, testSetupId: null }
        }
        const outcome = write(test)
        return { id, outcome, state: svtSupervisorFakeTestState(test), testSetupId: test.testSetupId }
    }

    private entity(test: SvtSupervisorFakeDbTest): EpicSvtTestQueueItemEntity['test'] {
        return {
            id: test.id,
            dutEntityName: EpicSvtDutEntityName.Asic,
            dutId: 1,
            testTypeConfigId: 1,
            testSetupConfigId: test.testSetupId,
            createdAt: new Date(CLOCK_START).toISOString(),
            startedAt: test.startedAt,
            finishedAt: test.finishedAt,
            pathToResult: null,
            testResultStatus: test.testResultStatus,
            resultMessage: test.resultMessage,
            createdByUserId: null,
            createdByUserName: null,
            queuedAt: test.queuedAt,
            queuedByUserId: test.queuedByUserId,
            queuedByUserName: test.queuedByUserId === null ? null : `User ${test.queuedByUserId}`,
        }
    }

    /** The time of a write of the queue: one second after the last one. */
    private tick(): string {
        this.clock += 1
        return new Date(CLOCK_START + this.clock * 1000).toISOString()
    }

    private now(): string {
        return new Date(CLOCK_START + this.clock * 1000).toISOString()
    }

}

/** The state of a test of the fake DB, by the rule of the DB agent: a result, else a start, else `queuedAt`. */
export function svtSupervisorFakeTestState(test: SvtSupervisorFakeDbTest): EpicSvtTestState {
    if (test.testResultStatus !== null) {
        return test.testResultStatus as unknown as EpicSvtTestState
    }
    if (test.startedAt !== null) {
        return EpicSvtTestState.Running
    }
    return test.queuedAt !== null ? EpicSvtTestState.Queued : EpicSvtTestState.Pending
}

/** The refusal of the DB agent for `data` of `QueueSvtTests` or `FinishQueuedSvtTests`, or `null`. */
function idsProblem(data: Record<string, unknown>, keys: string[]): string | null {
    const extra = Object.keys(data).find((key) => !keys.includes(key))
    if (extra) {
        return `data: property ${extra} should not exist`
    }
    const ids = data['ids']
    const fits = Array.isArray(ids) && ids.length >= 1 && ids.length <= MAX_IDS && new Set(ids).size === ids.length
        && ids.every((id) => Number.isInteger(id) && (id as number) >= 1 && (id as number) <= MAX_ID)
    return fits ? null : 'data: ids must be a list of 1 to 100 different test ids'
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
): SvtSupervisorDbReply {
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
