// @vitest-environment node
import { EpicSvtTestResultStatus, EpicSvtTestState } from 'svt-ts-types'
import { EpicKafkaReplyStatus } from 'svt-ts-types/kafka'

import { dbReply, fakeUser, SvtSupervisorFakeDbClient } from './svt-supervisor-fake-db-client'


/** The fake of the DB agent answers as the DB agent does for what the specs use, and records every request. */
describe('SvtSupervisorFakeDbClient', () => {

    let db: SvtSupervisorFakeDbClient

    beforeEach(() => {
        db = new SvtSupervisorFakeDbClient()
        db.setUser(fakeUser({ id: 12 }))
        db.setUser(fakeUser({ id: 3, login: 'bob.example' }))
    })

    it('answers GetAllUsers by the filter ids, or with every user sorted by id, and records the request', async () => {
        expect(await db.request('GetAllUsers', { filter: { ids: [12, 40] } })).toEqual(dbReply(
            'GetAllUsersReply',
            EpicKafkaReplyStatus.Success,
            { items: [fakeUser({ id: 12 })], totalCount: 1 },
        ))
        expect((await db.request('GetAllUsers', {})).data).toMatchObject({ items: [{ id: 3 }, { id: 12 }], totalCount: 2 })
        expect(db.requests[0]).toEqual({ type: 'GetAllUsers', data: { filter: { ids: [12, 40] } }, options: {} })
    })

    it('answers a type that it does not know with BadRequest, as the DB agent does', async () => {
        expect(await db.request('GetAllSvtTests', {}, { userId: 12 })).toEqual({
            type: 'GetAllSvtTestsReply',
            status: 'BadRequest',
            data: null,
            error: { code: -1, message: 'Unknown request type: GetAllSvtTests' },
        })
    })

    describe('the queue (the rules of #484)', () => {

        beforeEach(() => {
            db.addTest(11, 1)
            db.addTest(12, 2)
            db.addTest(13, 1)
            db.addTest(14, 1, { startedAt: '2026-12-13T09:00:00.000Z' })
            db.addTest(15, 1, { testResultStatus: EpicSvtTestResultStatus.Success })
        })

        it('QueueSvtTests: needs the header svt_userId, checks ids, queues a PENDING test, and says why not for the others', async () => {
            expect(await db.request('QueueSvtTests', { ids: [11] })).toMatchObject({
                status: 'BadRequest',
                error: { message: 'QueueSvtTests needs the header svt_userId' },
            })
            for (const data of [{ ids: [] }, { ids: [11, 11] }, { ids: [0] }, { ids: '11' }, {}]) {
                expect((await db.request('QueueSvtTests', data, { userId: 2 })).error?.message, JSON.stringify(data))
                    .toBe('data: ids must be a list of 1 to 100 different test ids')
            }
            expect((await db.request('QueueSvtTests', { ids: [11], x: 1 }, { userId: 2 })).error?.message)
                .toBe('data: property x should not exist')

            expect((await db.request('QueueSvtTests', { ids: [13, 99, 14, 15, 11] }, { userId: 2 })).data).toEqual({ items: [
                { id: 13, outcome: 'queued', state: 'QUEUED', testSetupId: 1 },
                { id: 99, outcome: 'notFound', state: null, testSetupId: null },
                { id: 14, outcome: 'notPending', state: 'RUNNING', testSetupId: 1 },
                { id: 15, outcome: 'notPending', state: 'SUCCESS', testSetupId: 1 },
                { id: 11, outcome: 'queued', state: 'QUEUED', testSetupId: 1 },
            ] })
            expect((await db.request('QueueSvtTests', { ids: [11] }, { userId: 3 })).data).toEqual({ items: [
                { id: 11, outcome: 'notPending', state: 'QUEUED', testSetupId: 1 },
            ] })
            expect(db.test(11)).toMatchObject({ queuedByUserId: 2, queuedAt: '2026-12-13T10:00:01.000Z' })
        })

        it('GetSvtTestQueue: the QUEUED tests by queuedAt, then id, with their setups; the filter testSetupIds and the pager', async () => {
            await db.request('QueueSvtTests', { ids: [13, 11] }, { userId: 2 })
            await db.request('QueueSvtTests', { ids: [12] }, { userId: 3 })

            const all = await db.request('GetSvtTestQueue', {})
            expect(all.data).toMatchObject({
                items: [{ testSetupId: 1, test: { id: 11 } }, { testSetupId: 1, test: { id: 13 } }, { testSetupId: 2, test: { id: 12 } }],
                totalCount: 3,
            })
            expect((await db.request('GetSvtTestQueue', { filter: { testSetupIds: [2] } })).data).toMatchObject({
                items: [{ test: { id: 12, queuedByUserId: 3 } }],
                totalCount: 1,
            })
            expect((await db.request('GetSvtTestQueue', { pager: { limit: 1, offset: 1 } })).data).toMatchObject({
                items: [{ test: { id: 13 } }],
                totalCount: 3,
            })
            expect((await db.request('GetSvtTestQueue', { filter: { ids: [1] } })).error?.message)
                .toBe('Error: ids is not an allowed filter.')
            expect(db.queued(1)).toEqual([11, 13])
        })

        it('FinishQueuedSvtTests: ends a QUEUED test, leaves the others alone, and checks its data', async () => {
            await db.request('QueueSvtTests', { ids: [11, 13] }, { userId: 2 })
            db.startTest(13)

            const data = { ids: [11, 13, 12, 99], testResultStatus: 'CANCELLED', resultMessage: 'Cancelled in the queue by user 2' }
            expect((await db.request('FinishQueuedSvtTests', data)).data).toEqual({ items: [
                { id: 11, outcome: 'finished', state: 'CANCELLED', testSetupId: 1 },
                { id: 13, outcome: 'notQueued', state: 'RUNNING', testSetupId: 1 },
                { id: 12, outcome: 'notQueued', state: 'PENDING', testSetupId: 2 },
                { id: 99, outcome: 'notFound', state: null, testSetupId: null },
            ] })
            expect(db.test(11)).toMatchObject({ testResultStatus: 'CANCELLED', resultMessage: 'Cancelled in the queue by user 2',
                startedAt: null })
            for (const [change, message] of [
                [{ testResultStatus: 'SUCCESS' }, 'data: testResultStatus must be CANCELLED or ERROR: a test that waits did not run'],
                [{ resultMessage: '' }, 'data: resultMessage must be 1 to 2000 characters long'],
                [{ resultMessage: 'x'.repeat(2001) }, 'data: resultMessage must be 1 to 2000 characters long'],
                [{ resultMessage: 'a\u0000b' }, 'data: resultMessage must not contain the character NUL (U+0000)'],
            ] as const) {
                expect((await db.request('FinishQueuedSvtTests', { ...data, ...change })).error?.message).toBe(message)
            }
        })

        it('as an agent: a start is refused for a test that has a result; a finish is written in any state', async () => {
            await db.request('QueueSvtTests', { ids: [11] }, { userId: 2 })
            await db.request('FinishQueuedSvtTests', { ids: [11], testResultStatus: 'CANCELLED', resultMessage: 'Cancelled' })

            expect(db.startTest(11)).toMatchObject({
                status: 'BadRequest',
                error: { message: 'Test 11 has a result already (CANCELLED): it cannot be started' },
            })
            expect(db.stateOf(11)).toBe(EpicSvtTestState.Cancelled)
            expect(db.startTest(13).status).toBe('Success')
            expect(db.stateOf(13)).toBe(EpicSvtTestState.Running)
            expect(db.finishTest(11, EpicSvtTestResultStatus.Error, 'The start could not be confirmed').status).toBe('Success')
            expect(db.stateOf(11)).toBe(EpicSvtTestState.Error)
            expect((await db.request('UpdateSvtTestStart', { id: 12, update: { startedAt: '2026-12-13T11:00:00.000Z' } })).status)
                .toBe('Success')
            expect(db.test(12)?.startedAt).toBe('2026-12-13T11:00:00.000Z')
        })

        it('defer: a request waits until the spec releases it, with the answer of the moment it came', async () => {
            db.defer('GetSvtTestQueue')
            const reply = db.request('GetSvtTestQueue', {})
            await db.request('QueueSvtTests', { ids: [11] }, { userId: 2 })
            db.deferred[0].release()

            expect((await reply).data).toEqual({ items: [], totalCount: 0 })
        })

    })

    it('answers a type as a spec tells it, again by the rules after answerByRules, and never with hang', async () => {
        db.answer('GetAllUsers', () => dbReply('GetAllUsersReply', EpicKafkaReplyStatus.UnexpectedError, null, 'The DB is away'))
        expect((await db.request('GetAllUsers', {})).status).toBe('UnexpectedError')
        db.answerByRules('GetAllUsers')
        expect((await db.request('GetAllUsers', {})).status).toBe('Success')

        db.hang('GetAllUsers')
        const outcome = await Promise.race([db.request('GetAllUsers', {}), new Promise((resolve) => setTimeout(() => resolve('none'), 20))])
        expect(outcome).toBe('none')
    })

    it('rejects while it is not ready, and tells the listeners of onReady when it is ready again', async () => {
        const ready = vi.fn()
        db.onReady(ready)
        db.ready = false

        await expect(db.request('GetAllUsers', {})).rejects.toThrow('The DB client is not ready')
        db.ready = true
        db.ready = true

        expect(ready).toHaveBeenCalledTimes(1)
        expect(db.isReady).toBe(true)
    })

})
