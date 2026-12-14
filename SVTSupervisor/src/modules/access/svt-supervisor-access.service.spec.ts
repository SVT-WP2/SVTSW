// @vitest-environment node
import { Logger } from '@nestjs/common'
import { SvtUserRole } from 'svt-ts-types'

import { fakeUser, SvtSupervisorFakeDbClient } from '../db/testing'
import { SvtSupervisorRequestContext, SvtSupervisorRequestError } from '../dispatch'
import { SvtSupervisorUsers } from '../users'

import { SvtSupervisorAccess } from './svt-supervisor-access.service'


/** The context of a `RunTests` with this header (`undefined`: no header). */
function context(userId: string | null | undefined): SvtSupervisorRequestContext {
    return { type: 'RunTests', userId, correlationId: 'c-1', receivedAt: new Date(0) }
}

/** The refusal of `require`, as `{ status, message }`; `null` when it passed. */
async function refusalOf(promise: Promise<unknown>): Promise<{ status: string; message: string } | null> {
    try {
        await promise
        return null
    }
    catch (error) {
        if (error instanceof SvtSupervisorRequestError) {
            return { status: error.status, message: error.message }
        }
        throw error
    }
}

describe('SvtSupervisorAccess', () => {

    let db: SvtSupervisorFakeDbClient
    let access: SvtSupervisorAccess

    beforeEach(() => {
        db = new SvtSupervisorFakeDbClient()
        db.setUser(fakeUser({ id: 12, role: SvtUserRole.User }))
        access = new SvtSupervisorAccess(new SvtSupervisorUsers(db))
        vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    })

    afterEach(() => {
        vi.restoreAllMocks()
        vi.useRealTimers()
    })

    it('gives the user of the header when it exists, is switched on and has the role', async () => {
        await expect(access.require(context('12'), SvtUserRole.User)).resolves.toEqual(fakeUser({ id: 12, role: SvtUserRole.User }))
        expect(db.requests).toEqual([{ type: 'GetAllUsers', data: { filter: { ids: [12] } }, options: {} }])
    })

    it('refuses a request without the header (401, with the type of the message), and reads nothing', async () => {
        expect(await refusalOf(access.require(context(undefined), SvtUserRole.User))).toEqual({
            status: 'Unauthorized',
            message: 'RunTests needs a user: send the header svt_userId',
        })
        expect(db.requests).toEqual([])
    })

    it('refuses a header that is no user id (401), and reads nothing', async () => {
        for (const header of [null, '0', '-1', '012', '1.5', ' 12', 'ada', '2147483648']) {
            expect(await refusalOf(access.require(context(header), SvtUserRole.User)), String(header)).toEqual({
                status: 'Unauthorized',
                message: 'The header svt_userId must be a positive integer',
            })
        }
        expect(db.requests).toEqual([])
    })

    it('takes the largest user id, 2147483647', async () => {
        db.setUser(fakeUser({ id: 2147483647 }))

        await expect(access.require(context('2147483647'), SvtUserRole.User)).resolves.toMatchObject({ id: 2147483647 })
    })

    it('refuses a user that the DB agent does not have (401)', async () => {
        expect(await refusalOf(access.require(context('13'), SvtUserRole.User))).toEqual({
            status: 'Unauthorized',
            message: 'Unknown user: 13',
        })
    })

    it('refuses a user that was never read while the DB agent does not answer (503)', async () => {
        db.ready = false

        expect(await refusalOf(access.require(context('12'), SvtUserRole.User))).toEqual({
            status: 'Unavailable',
            message: 'The DB agent does not answer: the user 12 cannot be checked',
        })
    })

    it('takes a user that was read before as it was while the DB agent does not answer', async () => {
        await access.require(context('12'), SvtUserRole.User)
        vi.useFakeTimers({ toFake: ['Date'] })
        vi.setSystemTime(Date.now() + 3_600_000)
        db.ready = false

        await expect(access.require(context('12'), SvtUserRole.User)).resolves.toMatchObject({ id: 12 })
    })

    it('refuses a user who is switched off (403), whatever the role, before the level', async () => {
        db.setUser(fakeUser({ id: 12, role: SvtUserRole.Admin, isActive: false }))

        expect(await refusalOf(access.require(context('12'), SvtUserRole.Admin))).toEqual({
            status: 'Forbidden',
            message: 'User 12 is switched off',
        })
    })

    it('lets each role do what its level and the levels below allow, and refuses the rest (403)', async () => {
        const roles = [SvtUserRole.User, SvtUserRole.Expert, SvtUserRole.Developer, SvtUserRole.Admin]
        for (const [rank, role] of roles.entries()) {
            db = new SvtSupervisorFakeDbClient()
            db.setUser(fakeUser({ id: 12, role }))
            access = new SvtSupervisorAccess(new SvtSupervisorUsers(db))
            for (const [needed, level] of roles.entries()) {
                const outcome = await refusalOf(access.require(context('12'), level))
                expect(outcome, `${role} for ${level}`).toEqual(needed <= rank
                    ? null
                    : {
                        status: 'Forbidden',
                        message: `RunTests needs the role ${level}; user 12 has the role ${role}: `
                            + `ask a user with the role ${level} or higher`,
                    })
            }
        }
    })

    it('checks in the order 401, 503, 403: the header, the read, the user', async () => {
        db.setUser(fakeUser({ id: 12, role: SvtUserRole.User, isActive: false }))
        db.ready = false

        expect(await refusalOf(access.require(context(undefined), SvtUserRole.Expert))).toMatchObject({ status: 'Unauthorized' })
        expect(await refusalOf(access.require(context('12'), SvtUserRole.Expert))).toMatchObject({ status: 'Unavailable' })
        db.ready = true
        expect(await refusalOf(access.require(context('12'), SvtUserRole.Expert))).toEqual({
            status: 'Forbidden',
            message: 'User 12 is switched off',
        })
    })

})
