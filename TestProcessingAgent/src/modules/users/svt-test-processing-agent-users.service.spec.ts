// @vitest-environment node
import { Logger } from '@nestjs/common'
import { EpicKafkaReplyStatus } from 'svt-ts-types/kafka'

import { dbReply, fakeUser, SvtTestProcessingAgentFakeDbClient } from '../db/testing'

import { SvtTestProcessingAgentUsers } from './svt-test-processing-agent-users.service'


describe('SvtTestProcessingAgentUsers', () => {

    let db: SvtTestProcessingAgentFakeDbClient
    let users: SvtTestProcessingAgentUsers

    beforeEach(() => {
        db = new SvtTestProcessingAgentFakeDbClient()
        db.setUser(fakeUser())
        users = new SvtTestProcessingAgentUsers(db)
        vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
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

    it('counts a user read before as it was, however old, while the DB agent does not answer; one never read is failed', async () => {
        await users.find(12)

        vi.useFakeTimers({ toFake: ['Date'] })
        vi.setSystemTime(Date.now() + 3_600_000)
        db.ready = false
        await expect(users.find(12)).resolves.toEqual({ kind: 'user', user: fakeUser() })
        await expect(users.find(13)).resolves.toEqual({ kind: 'failed', reason: 'The DB client is not ready' })
    })

    it('counts a user as failed when the DB agent answers another status, or data that the agent cannot read', async () => {
        db.answer('GetAllUsers', () => dbReply('GetAllUsersReply', EpicKafkaReplyStatus.UnexpectedError, null, 'The DB is away'))
        await expect(users.find(12)).resolves.toEqual({ kind: 'failed', reason: 'The DB agent answered UnexpectedError: The DB is away' })

        db.answer('GetAllUsers', () => dbReply('GetAllUsersReply', EpicKafkaReplyStatus.Success, { items: 'none' }))
        await expect(users.find(12)).resolves.toEqual({ kind: 'failed', reason: 'The DB agent sent data that the agent cannot read' })
    })

    it('forgets a user that the DB agent does not have any more', async () => {
        await users.find(12)
        vi.useFakeTimers({ toFake: ['Date'] })
        vi.setSystemTime(Date.now() + 30_000)
        db.removeUser(12)

        await expect(users.find(12)).resolves.toEqual({ kind: 'unknown' })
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
