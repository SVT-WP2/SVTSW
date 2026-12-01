// @vitest-environment node
import { Logger } from '@nestjs/common'

import { fakeUser, SvtWpAgentNextFakeDbClient } from '../db/testing'

import { SvtWpAgentNextUsers } from './svt-wp-agent-next-users.service'


describe('SvtWpAgentNextUsers', () => {

    let db: SvtWpAgentNextFakeDbClient
    let users: SvtWpAgentNextUsers

    beforeEach(() => {
        db = new SvtWpAgentNextFakeDbClient()
        db.setUser(fakeUser())
        users = new SvtWpAgentNextUsers(db)
    })

    afterEach(() => {
        vi.restoreAllMocks()
        vi.useRealTimers()
    })

    it('reads one user by id, without the header, and keeps it for 30 s', async () => {
        vi.useFakeTimers({ toFake: ['Date'] })
        const start = Date.now()

        await expect(users.find(12)).resolves.toEqual({ kind: 'user', user: fakeUser() })
        vi.setSystemTime(start + 29_999)
        await users.find(12)
        expect(db.requests).toEqual([{ type: 'GetAllUsers', data: { filter: { ids: [12] } }, options: {} }])

        vi.setSystemTime(start + 30_000)
        await users.find(12)
        expect(db.requests).toHaveLength(2)
    })

    it('gives the name of a user read before, however old, also while the DB agent does not answer', async () => {
        expect(users.nameOf(12)).toBeNull()

        await users.find(12)
        expect(users.nameOf(12)).toBe('Ada Example')

        vi.useFakeTimers({ toFake: ['Date'] })
        vi.setSystemTime(Date.now() + 3_600_000)
        db.ready = false
        await expect(users.find(12)).resolves.toMatchObject({ kind: 'user' })
        expect(users.nameOf(12)).toBe('Ada Example')
    })

    it('forgets a user that the DB agent does not have any more', async () => {
        await users.find(12)
        vi.useFakeTimers({ toFake: ['Date'] })
        vi.setSystemTime(Date.now() + 30_000)
        db.removeUser(12)

        await expect(users.find(12)).resolves.toEqual({ kind: 'unknown' })
        expect(users.nameOf(12)).toBeNull()
    })

    it('never logs a name or a login: the id is enough', async () => {
        const lines: string[] = []
        for (const level of ['log', 'warn', 'error', 'debug'] as const) {
            vi.spyOn(Logger.prototype, level).mockImplementation((message: unknown) => {
                lines.push(String(message))
            })
        }
        await users.find(12)
        vi.useFakeTimers({ toFake: ['Date'] })
        vi.setSystemTime(Date.now() + 30_000)
        db.ready = false
        await users.find(12)
        await users.find(13)

        expect(lines.length).toBeGreaterThan(0)
        expect(lines.join('\n')).not.toMatch(/Ada|ada\.example/)
    })

})
