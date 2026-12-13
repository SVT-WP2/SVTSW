import { HttpErrorResponse, provideHttpClient } from '@angular/common/http'
import { TestBed } from '@angular/core/testing'
import { EpicSvtTestSetupConfigsApiClient, toEpicApiErrorMessage } from 'epic-ui/api'
import { firstValueFrom } from 'rxjs'
import { EpicSvtTestResultStatus, EpicSvtTestStatus } from 'svt-ts-types'

import { EpicSvtTestSetupConfigsApiClientMock } from './epic-svt-test-setup-configs.api-client.mock'
import { EpicSvtTestsApiClientMock, EpicSvtTestsMockDb, resolveMockEpicSvtTestStatus } from './epic-svt-tests.api-client.mock'


const QUEUED_AT = '2026-12-13T09:00:00.000Z'
const STARTED_AT = '2026-12-13T10:00:00.000Z'

/** The queued tests of the mock data: 1997 and 1999 on setup 1, 1998 and 2000 on setup 2; 1999 and 2000 were queued first. */
const QUEUED_IDS = [1997, 1998, 1999, 2000]

describe('EpicSvtTestsApiClientMock', () => {

    let client: EpicSvtTestsApiClientMock
    let db: EpicSvtTestsMockDb

    beforeEach(() => {
        TestBed.configureTestingModule({
            providers: [
                provideHttpClient(),
                EpicSvtTestsApiClientMock,
                // as `provideMockData()` does: the queue finds the setup of a test through the mock of the configurations
                { provide: EpicSvtTestSetupConfigsApiClient, useClass: EpicSvtTestSetupConfigsApiClientMock },
            ],
        })
        client = TestBed.inject(EpicSvtTestsApiClientMock)
        db = TestBed.inject(EpicSvtTestsMockDb)
    })

    describe('the copy of the rule of the status', () => {

        it.each([
            [EpicSvtTestResultStatus.Success, STARTED_AT, QUEUED_AT, EpicSvtTestStatus.Completed],
            [EpicSvtTestResultStatus.PartialSuccess, STARTED_AT, null, EpicSvtTestStatus.Completed],
            [EpicSvtTestResultStatus.Failure, STARTED_AT, null, EpicSvtTestStatus.Failed],
            [EpicSvtTestResultStatus.Error, null, QUEUED_AT, EpicSvtTestStatus.Failed],
            [EpicSvtTestResultStatus.Cancelled, null, QUEUED_AT, EpicSvtTestStatus.Cancelled],
            [null, STARTED_AT, QUEUED_AT, EpicSvtTestStatus.Running],
            [null, STARTED_AT, null, EpicSvtTestStatus.Running],
            [null, null, QUEUED_AT, EpicSvtTestStatus.Queued],
            [null, null, null, EpicSvtTestStatus.Pending],
        ])('a result %s, a start %s and a queuedAt %s give %s, as the BFF', (testResultStatus, startedAt, queuedAt, status) => {
            expect(resolveMockEpicSvtTestStatus(testResultStatus, startedAt, queuedAt)).toBe(status)
        })

    })

    describe('the data', () => {

        it('has tests in every status, and four queued tests on the setups 1 and 2 with a user', () => {
            expect(new Set(db.tests.map((test) => test.status))).toEqual(new Set(Object.values(EpicSvtTestStatus)))

            const queued = db.tests.filter((test) => test.status === EpicSvtTestStatus.Queued)
            expect(queued.map((test) => test.id)).toEqual(QUEUED_IDS)
            expect(queued.map((test) => test.testSetupConfigId)).toEqual([1, 2, 1, 2])
            expect(queued.map((test) => test.queuedByUserName)).toEqual(['Mock Expert', 'Mock Expert', 'Mock User', 'Mock User'])
            for (const test of queued) {
                expect(test).toMatchObject({ startedAt: null, finishedAt: null, testResultStatus: null })
                expect(test.queuedByUserId).toEqual(expect.any(Number))
                expect(test.queuedAt).toEqual(expect.any(String))
            }
            expect(db.tests.filter((test) => test.queuedAt !== null)).toEqual(queued)
        })

        it('keeps the pending and running tests of the pretend agents where they were', () => {
            expect([2003, 2004, 2005, 5].map((id) => db.find(id)?.status)).toEqual(Array(4).fill(EpicSvtTestStatus.Pending))
            expect([2001, 2002, 4].map((id) => db.find(id)?.status)).toEqual(Array(3).fill(EpicSvtTestStatus.Running))
        })

        it('has five pending tests on the setups 1 and 2 (#490): 2005 and 1995 on setup 1, 2003, 1996 and 5 on setup 2', () => {
            const pending = db.tests.filter((test) => test.status === EpicSvtTestStatus.Pending)

            expect(pending.map((test) => [test.id, test.testSetupConfigId]))
                .toEqual([[5, 2], [1995, 1], [1996, 2], [2003, 2], [2004, 3], [2005, 1]])
            for (const test of pending) {
                expect(test).toMatchObject({ startedAt: null, finishedAt: null, testResultStatus: null, queuedAt: null })
            }
        })

    })

    describe('the writes of the queue (the pretend Supervisor, #490)', () => {

        it('queues a Pending test only, with the time and the user, as QueueSvtTests', () => {
            expect(db.recordQueued(2005, QUEUED_AT, { id: 4, name: 'Mock User' })).toBe(true)
            expect(db.find(2005)).toMatchObject({
                status: EpicSvtTestStatus.Queued,
                queuedAt: QUEUED_AT,
                queuedByUserId: 4,
                queuedByUserName: 'Mock User',
            })

            expect(db.recordQueued(2005, STARTED_AT, { id: 3, name: 'Mock Expert' })).toBe(false)
            expect(db.recordQueued(2001, QUEUED_AT, { id: 4, name: 'Mock User' })).toBe(false)
            expect(db.recordQueued(1, QUEUED_AT, { id: 4, name: 'Mock User' })).toBe(false)
            expect(db.recordQueued(99_999, QUEUED_AT, { id: 4, name: 'Mock User' })).toBe(false)
            expect(db.find(2005)?.queuedAt).toBe(QUEUED_AT)
            expect(db.find(2001)?.queuedAt).toBeNull()
        })

        it('ends a Queued test only, with no start and no folder, and keeps queuedAt, as FinishQueuedSvtTests', () => {
            const finishedAt = '2026-12-13T09:05:00.000Z'

            const cancelled = 'Cancelled in the queue by user 4'
            expect(db.recordFinishInQueue(1999, EpicSvtTestResultStatus.Cancelled, cancelled, finishedAt)).toBe(true)
            expect(db.find(1999)).toMatchObject({
                status: EpicSvtTestStatus.Cancelled,
                testResultStatus: EpicSvtTestResultStatus.Cancelled,
                resultMessage: 'Cancelled in the queue by user 4',
                finishedAt,
                startedAt: null,
                pathToResult: null,
                queuedAt: expect.any(String),
            })

            expect(db.recordFinishInQueue(1999, EpicSvtTestResultStatus.Error, 'again', finishedAt)).toBe(false)
            expect(db.recordFinishInQueue(2005, EpicSvtTestResultStatus.Error, 'pending', finishedAt)).toBe(false)
            expect(db.recordFinishInQueue(2001, EpicSvtTestResultStatus.Error, 'running', finishedAt)).toBe(false)
            expect(db.find(1999)?.resultMessage).toBe('Cancelled in the queue by user 4')
            expect(db.find(2005)?.status).toBe(EpicSvtTestStatus.Pending)
            expect(db.find(2001)?.status).toBe(EpicSvtTestStatus.Running)
        })

        it('finds the queued tests with the filter Queued, and not with Pending', async () => {
            const queued = await firstValueFrom(client.fetchList({ statuses: [EpicSvtTestStatus.Queued] }))
            const pending = await firstValueFrom(client.fetchList({ statuses: [EpicSvtTestStatus.Pending] }))

            expect(queued.items.map((test) => test.id)).toEqual([...QUEUED_IDS].reverse())
            expect(pending.items.some((test) => QUEUED_IDS.includes(test.id))).toBe(false)
        })

        it('makes a queued test that a pretend agent starts Running, with its queuedAt', () => {
            db.recordStart(1999, STARTED_AT)

            expect(db.find(1999)).toMatchObject({ status: EpicSvtTestStatus.Running, queuedAt: expect.any(String) })
        })

    })

    describe('fetchQueue', () => {

        it('gives the waiting tests of a setup, by queuedAt, then the id, with the setup', async () => {
            const queue = await firstValueFrom(client.fetchQueue(1, { limit: 50, offset: 0 }))

            expect(queue.totalCount).toBe(2)
            expect(queue.items.map((item) => [item.testSetupId, item.test.id])).toEqual([[1, 1999], [1, 1997]])
            expect(queue.items[0].test).toMatchObject({ status: EpicSvtTestStatus.Queued, queuedByUserName: 'Mock User' })
            expect((await firstValueFrom(client.fetchQueue(2))).items.map((item) => item.test.id)).toEqual([2000, 1998])
        })

        it('pages, and gives nothing for a setup without a waiting test', async () => {
            const second = await firstValueFrom(client.fetchQueue(1, { limit: 1, offset: 1 }))
            expect(second.items.map((item) => [item.testSetupId, item.test.id])).toEqual([[1, 1997]])
            expect(second.totalCount).toBe(2)
            expect(await firstValueFrom(client.fetchQueue(3))).toEqual({ items: [], totalCount: 0 })
        })

        it.each([
            [0, ['each value in testSetupIds must not be less than 1']],
            [-1.5, ['each value in testSetupIds must not be less than 1', 'each value in testSetupIds must be an integer number']],
            [1.5, ['each value in testSetupIds must be an integer number']],
            [2147483648, ['each value in testSetupIds must not be greater than 2147483647']],
            [Number.NaN, [
                'each value in testSetupIds must not be greater than 2147483647',
                'each value in testSetupIds must not be less than 1',
                'each value in testSetupIds must be an integer number',
            ]],
        ])('refuses the setup id %s as the BFF does: 400 with the texts of its validation (NIT-1)', async (testSetupId, texts) => {
            const error = await firstValueFrom(client.fetchQueue(testSetupId)).then(() => null, (reason: HttpErrorResponse) => reason)

            expect(error?.status).toBe(400)
            expect(error?.error).toEqual({ statusCode: 400, message: texts, error: 'Bad Request' })
            expect(toEpicApiErrorMessage(error)).toBe(texts.join('; '))
        })

        it('takes the largest id of the database', async () => {
            expect(await firstValueFrom(client.fetchQueue(2147483647))).toEqual({ items: [], totalCount: 0 })
        })

        it('leaves out a queued test that started', async () => {
            db.recordStart(1999, STARTED_AT)

            expect((await firstValueFrom(client.fetchQueue(1))).items.map((item) => item.test.id)).toEqual([1997])
        })

    })

})
