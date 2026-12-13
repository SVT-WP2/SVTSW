// @vitest-environment node
import { resolveEpicSvtTestState } from 'epic/entities'
import { firstValueFrom } from 'rxjs'
import { EpicSvtDutEntityName, EpicSvtTestState } from 'svt-ts-types'
import { EpicKafkaReplyStatus, EpicSvtTestEntity, SvtDbAgentKafkaSvtTests } from 'svt-ts-types/kafka'

import { EpicDbAgentSvtTestSetupConfigsService } from './epic-db-agent-svt-test-setup-configs.service'
import { EpicDbAgentSvtTestsService, generateSvtTests } from './epic-db-agent-svt-tests.service'
import { EpicDbAgentUsersService } from './epic-db-agent-users.service'


const UNKNOWN_STATE = 'The state of the setup is unknown: a person must look at it'

/** The state of a test, as the real DB agent derives it. */
const stateOf = (test: EpicSvtTestEntity) => resolveEpicSvtTestState(test.testResultStatus, test.startedAt, test.queuedAt)

/** The users of the mock, by id: the names that the service reads at every request. */
const NAMES: Record<number, string> = { 1: 'Mock Admin', 2: 'Mock Developer', 3: 'Mock Expert', 4: 'Mock User' }

/** The ids of a page of the queue, with their setups. */
const idsOf = (reply: SvtDbAgentKafkaSvtTests.GetSvtTestQueueReplyMessage) => (
    reply.data?.items.map(item => [item.testSetupId, item.test.id])
)

describe('EpicDbAgentSvtTestsService (the mock DB agent)', () => {

    let service: EpicDbAgentSvtTestsService

    beforeEach(() => {
        const users = { nameOf: (id: number | null) => (id ? NAMES[id] ?? null : null) } as unknown as EpicDbAgentUsersService
        service = new EpicDbAgentSvtTestsService(users, new EpicDbAgentSvtTestSetupConfigsService())
    })

    it('generates tests in every state: the newest wait, the two before them run, the four before them are queued', () => {
        const tests = generateSvtTests(100)
        const states = new Set(tests.map(stateOf))

        expect([...states].sort()).toEqual([...Object.values(EpicSvtTestState)].sort())
        expect(tests.slice(-3).map(stateOf)).toEqual([EpicSvtTestState.Pending, EpicSvtTestState.Pending, EpicSvtTestState.Pending])
        expect(tests.slice(-5, -3).map(stateOf)).toEqual([EpicSvtTestState.Running, EpicSvtTestState.Running])
        expect(tests.slice(-5, -3)).toEqual(tests.slice(-5, -3).map(test => expect.objectContaining({
            startedAt: expect.any(String), finishedAt: null, pathToResult: null, testResultStatus: null, resultMessage: null,
        })))
        expect(tests.slice(-9, -5).map(stateOf)).toEqual(Array(4).fill(EpicSvtTestState.Queued))
        expect(tests.filter(test => test.queuedAt !== null)).toEqual(tests.slice(-9, -5))
    })

    it('queues four tests on two setups, each with a request after its creation and a user, without a start', () => {
        const queued = generateSvtTests(100).slice(-9, -5)

        expect(queued.map(test => test.id)).toEqual([93, 94, 95, 96])
        // the setup configurations 1 and 2 are the setups 1 and 2
        expect(queued.map(test => test.testSetupConfigId)).toEqual([1, 2, 1, 2])
        expect(queued.map(test => test.queuedByUserId)).toEqual([3, 3, 4, 4])
        for (const test of queued) {
            expect(test).toMatchObject({ startedAt: null, finishedAt: null, testResultStatus: null, resultMessage: null })
            expect(new Date(test.queuedAt).getTime()).toBeGreaterThan(new Date(test.createdAt).getTime())
        }
        // the two newer tests were queued first: the order of a queue is not the order of the ids
        expect(queued[2].queuedAt < queued[0].queuedAt).toBe(true)
        expect(queued[0].queuedAt).toBe(queued[1].queuedAt)
    })

    it('gives most of the ended tests a message, some none, and some the text that asks a person to look', () => {
        const ended = generateSvtTests(100).filter(test => test.testResultStatus)

        expect(ended.filter(test => test.resultMessage).length).toBeGreaterThan(ended.length / 2)
        expect(ended.some(test => test.resultMessage === null)).toBe(true)
        expect(ended.some(test => test.resultMessage?.endsWith(UNKNOWN_STATE))).toBe(true)
    })

    it('filters by testStates: a test matches when its state is in the list', async () => {
        const all = await firstValueFrom(service.getAll())
        const running = await firstValueFrom(service.getAll({ testStates: [EpicSvtTestState.Running] }))
        const waitingOrRunning = await firstValueFrom(service.getAll({ testStates: [EpicSvtTestState.Pending, EpicSvtTestState.Running] }))
        const cancelled = await firstValueFrom(service.getAll({ testStates: [EpicSvtTestState.Cancelled] }))

        expect(running.totalCount).toBe(2)
        expect(running.items.map(stateOf)).toEqual([EpicSvtTestState.Running, EpicSvtTestState.Running])
        expect(waitingOrRunning.totalCount).toBe(5)
        expect(cancelled.items.every(test => test.testResultStatus === 'CANCELLED')).toBe(true)
        expect(cancelled.totalCount).toBe(all.items.filter(test => stateOf(test) === EpicSvtTestState.Cancelled).length)
    })

    it('finds the queued tests with QUEUED alone, and not with PENDING', async () => {
        const queued = await firstValueFrom(service.getAll({ testStates: [EpicSvtTestState.Queued] }))
        const pending = await firstValueFrom(service.getAll({ testStates: [EpicSvtTestState.Pending] }))
        const both = await firstValueFrom(service.getAll({ testStates: [EpicSvtTestState.Pending, EpicSvtTestState.Queued] }))

        expect(queued.items.map(test => test.id)).toEqual([1996, 1995, 1994, 1993])
        expect(pending.items.map(test => test.id)).toEqual([2001, 2000, 1999])
        expect(both.totalCount).toBe(7)
    })

    describe('GetAllSvtTests, its refusals (NIT-4 of the review)', () => {

        it('refuses a value of testStates that is no test state, with the text of the DB agent', async () => {
            const reply = await firstValueFrom(service.getAllReply({ filter: { testStates: ['QUEUED', 'WAITING'] as never } }))

            expect(reply.status).toBe(EpicKafkaReplyStatus.BadRequest)
            expect(reply.error?.message)
                .toBe('Error: "WAITING" is not a test state: PENDING, QUEUED, RUNNING, SUCCESS, PARTIAL_SUCCESS, FAILURE, ERROR, CANCELLED')
            const notTexts = await firstValueFrom(service.getAllReply({ filter: { testStates: [1] as never } }))
            expect(notTexts.error?.message).toBe('data.filter.testStates must be a list of strings')
        })

        it('refuses a pager and a filter as GetSvtTestQueue does', async () => {
            const pager = await firstValueFrom(service.getAllReply({ pager: { limit: 20, offset: -1 } }))
            const filter = await firstValueFrom(service.getAllReply({ filter: 'x' as never }))

            expect([pager.status, pager.error?.message])
                .toEqual([EpicKafkaReplyStatus.BadRequest, 'data.pager: offset must not be less than 0'])
            expect([filter.status, filter.error?.message]).toEqual([EpicKafkaReplyStatus.BadRequest, 'data.filter must be an object'])
        })

        it('answers the page of a filter that it takes, with 20 and 0 for a pager without them', async () => {
            const queued = await firstValueFrom(
                service.getAllReply({ filter: { testStates: [EpicSvtTestState.Queued] }, pager: {} as never }),
            )
            const all = await firstValueFrom(service.getAllReply({}))

            expect(queued.status).toBe(EpicKafkaReplyStatus.Success)
            expect(queued.data?.items.map(test => test.id)).toEqual([1996, 1995, 1994, 1993])
            expect((await firstValueFrom(service.getAllReply({ pager: {} as never }))).data?.items).toHaveLength(20)
            expect(all.data?.totalCount).toBe(2001)
        })

    })

    it('reads the names of the users who created and who queued a test', async () => {
        const [test] = (await firstValueFrom(service.getAll({ ids: [1995] }))).items

        expect(test).toMatchObject({ queuedByUserId: 4, queuedByUserName: 'Mock User', createdByUserName: expect.any(String) })
        expect((await firstValueFrom(service.getAll({ ids: [1999] }))).items[0])
            .toMatchObject({ queuedAt: null, queuedByUserId: null, queuedByUserName: null })
    })

    describe('GetSvtTestQueue', () => {

        it('gives every waiting test with its setup, by queuedAt, then the id, and the names of the users', async () => {
            const reply = await firstValueFrom(service.getQueue())

            expect(reply.status).toBe(EpicKafkaReplyStatus.Success)
            expect(idsOf(reply)).toEqual([[1, 1995], [2, 1996], [1, 1993], [2, 1994]])
            expect(reply.data?.totalCount).toBe(4)
            expect(reply.data?.items[0].test).toMatchObject({ id: 1995, queuedByUserName: 'Mock User', startedAt: null })
            expect(reply.data?.items[2].test).toMatchObject({ id: 1993, queuedByUserName: 'Mock Expert' })
            expect(reply.data?.items.every(item => stateOf(item.test) === EpicSvtTestState.Queued)).toBe(true)
        })

        it('filters by testSetupIds; an empty list narrows nothing, a setup without a waiting test gives none', async () => {
            expect(idsOf(await firstValueFrom(service.getQueue({ filter: { testSetupIds: [2] } })))).toEqual([[2, 1996], [2, 1994]])
            expect(idsOf(await firstValueFrom(service.getQueue({ filter: { testSetupIds: [1, 2] } })))).toHaveLength(4)
            expect(idsOf(await firstValueFrom(service.getQueue({ filter: { testSetupIds: [] } })))).toHaveLength(4)
            const none = await firstValueFrom(service.getQueue({ filter: { testSetupIds: [3] } }))
            expect(none.data).toEqual({ items: [], totalCount: 0 })
        })

        it('pages: limit and offset, 20 and 0 when they are absent; totalCount is the whole queue of the filter', async () => {
            const page = await firstValueFrom(service.getQueue({ filter: { testSetupIds: [1] }, pager: { limit: 1, offset: 1 } }))
            expect(idsOf(page)).toEqual([[1, 1993]])
            expect(page.data?.totalCount).toBe(2)

            const defaults = await firstValueFrom(service.getQueue({ pager: {} as never }))
            expect(defaults.data?.items).toHaveLength(4)
            const after = await firstValueFrom(service.getQueue({ pager: { limit: 2, offset: 9 } }))
            expect(after.data).toEqual({ items: [], totalCount: 4 })
        })

        it('refuses another key of the filter, and testSetupIds that is no list of integers, as the DB agent does', async () => {
            const reply = await firstValueFrom(service.getQueue({ filter: { testSetupId: 1 } as never }))
            const notIntegers = await firstValueFrom(service.getQueue({ filter: { testSetupIds: ['1'] as never } }))

            expect(reply.status).toBe(EpicKafkaReplyStatus.BadRequest)
            expect(reply.error?.message).toBe('Error: testSetupId is not an allowed filter.')
            expect(notIntegers.status).toBe(EpicKafkaReplyStatus.BadRequest)
            expect(notIntegers.error?.message).toBe('data.filter.testSetupIds must be a list of integers')
        })

        it.each([
            [{ pager: { limit: 20, offset: -1 } }, 'data.pager: offset must not be less than 0'],
            [{ pager: { limit: 3, offset: -2 } }, 'data.pager: offset must not be less than 0'],
            [{ pager: { limit: 1.5, offset: 0 } }, 'data.pager: limit must be an integer number'],
            [{ pager: { limit: -1, offset: 0 } }, 'data.pager: limit must not be less than 0'],
            [{ pager: { limit: '2' } }, 'data.pager: limit must not be less than 0; limit must be an integer number'],
            [{ pager: { limit: 2, offset: 0, page: 1 } }, 'data.pager: property page should not exist'],
            [{ pager: { page: 1, limit: -1, offset: -1 } },
                'data.pager: property page should not exist; limit must not be less than 0; offset must not be less than 0'],
            [{ pager: 5 }, 'data.pager must be an object'],
            [{ filter: 'x' }, 'data.filter must be an object'],
            [{ filter: { testSetupId: 1 }, pager: { offset: -1 } }, 'Error: testSetupId is not an allowed filter.'],
            [{ pager: { offset: -1 }, filter: { testSetupIds: ['1'] } }, 'data.pager: offset must not be less than 0'],
            [[1], 'data must be an object'],
        ])('refuses %j as the DB agent does: %s (SHOULD-1 of the review)', async (data, message) => {
            const reply = await firstValueFrom(service.getQueue(data as never))

            expect(reply.status).toBe(EpicKafkaReplyStatus.BadRequest)
            expect(reply.data).toBeNull()
            expect(reply.error?.message).toBe(message)
        })

        it('takes a pager of null values, and a null pager and filter, as the DB agent does', async () => {
            expect(idsOf(await firstValueFrom(service.getQueue({ pager: { limit: null, offset: null } })))).toHaveLength(4)
            expect(idsOf(await firstValueFrom(service.getQueue({ filter: null, pager: null })))).toHaveLength(4)
            expect(idsOf(await firstValueFrom(service.getQueue({ pager: { limit: 0, offset: 0 } })))).toEqual([])
        })

    })

    it('creates a test that waits, with no message, never queued', async () => {
        const create = { dutEntityName: EpicSvtDutEntityName.Asic, dutId: 1, testTypeConfigId: 1, testSetupConfigId: 1 }
        const created = await firstValueFrom(service.create(create, 2))

        expect(stateOf(created)).toBe(EpicSvtTestState.Pending)
        expect(created.resultMessage).toBeNull()
        expect(created).toMatchObject({ queuedAt: null, queuedByUserId: null, queuedByUserName: null })
    })

    it('gives every generated test the three members of the queue: null but for the queued ones, whose name is read', () => {
        const tests = generateSvtTests(100)

        expect(tests.every(test => test.queuedByUserName === null)).toBe(true)
        expect(tests.slice(0, -9).every(test => test.queuedAt === null && test.queuedByUserId === null)).toBe(true)
    })

})
