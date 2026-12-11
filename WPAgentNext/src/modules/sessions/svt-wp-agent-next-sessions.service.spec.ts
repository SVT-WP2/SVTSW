// @vitest-environment node
import { Logger } from '@nestjs/common'
import { EpicWpAgentStateSession } from 'svt-ts-types'
import { EpicKafkaReplyStatus, SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import { svtWpAgentNextPipelineCommandList, svtWpAgentNextToolFacts } from '../commands/pipeline/testing'
import { dbReply, fakeUser, fakeWpAgentSession, fakeWpAgentWaferAlignment, fakeWpMachine, fakeWpMachineOperatingData } from '../db/testing'
import { SvtWpAgentNextReply } from '../dispatch'
import { SvtWpAgentNextCommandsHandlers } from '../handlers/commands'
import { SvtWpAgentNextStateHandlers } from '../handlers/state'
import describe_ from '../mock/data/wptool-describe.json'
import { toolError, toolSuccess } from '../tool/testing'

import { SVT_WP_AGENT_NEXT_SESSION_USERS, SvtWpAgentNextSessionsHarness, SvtWpAgentNextSessionsHarnessOptions } from './testing'


import Kafka = SvtWpAgentNextKafka


const LIST = svtWpAgentNextPipelineCommandList(describe_)
const { developer: DEV, user: USER, expert: EXPERT, admin: ADMIN, otherUser: OTHER } = SVT_WP_AGENT_NEXT_SESSION_USERS
const MACHINE = 'WPSIM'
const OPEN = 'OpenWpAgentSession'
const CLOSE = 'CloseWpAgentSession'
const READ = 'GetWpMachineOperatingData'
const HELD_BY = /^The machine is held by (.+) \((.+)\) since (\d{4}-.+Z)$/
const CLOSING_LAST_RUN = 'The agent is closing the session of its last run: try again'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function failure(reply: SvtWpAgentNextReply): { status: string; code: number; message: string } {
    return { status: reply.status, code: reply.error.code, message: reply.error.message }
}

function sessionOf(reply: SvtWpAgentNextReply): EpicWpAgentStateSession {
    if (reply.status !== 'Success') {
        throw new Error(`Not a success: ${JSON.stringify(reply)}`)
    }
    return (reply.data as Kafka.SessionReplyMessageData).session
}

describe('SvtWpAgentNextSessions', () => {

    let harness: SvtWpAgentNextSessionsHarness

    /**
     * A harness whose first read of the DB was answered (the state has the machine). A session that opens waits at most
     * 200 ms for its read of the machine (5 s in the agent).
     */
    async function make(options: SvtWpAgentNextSessionsHarnessOptions = {}): Promise<SvtWpAgentNextSessionsHarness> {
        harness = new SvtWpAgentNextSessionsHarness(LIST, { ...options, settings: { sessionStartReadMs: 200, ...options.settings } })
        await harness.readDb()
        return harness
    }

    const open = (userId: number | undefined = DEV, data: Record<string, unknown> = {}) => harness.request('OpenSession', data, userId)
    const close = (userId: number | undefined = DEV, data: Record<string, unknown> = {}) => harness.request('CloseSession', data, userId)
    const takeOver = (userId: number | undefined = EXPERT, data: Record<string, unknown> = {}) =>
        harness.request('TakeOverSession', data, userId)
    /** A command; with a `sessionId` (#459) when one is given, also `null`. */
    const command = (name: string, userId: number = DEV, sessionId?: unknown, more: Record<string, unknown> = {}) =>
        harness.send({ command: name, ...(sessionId === undefined ? {} : { sessionId }), ...more }, { userId: String(userId) })

    beforeAll(() => Logger.overrideLogger(false))
    afterAll(() => Logger.overrideLogger(['error', 'warn', 'log']))

    afterEach(() => {
        expect(harness.problems).toEqual([])
        vi.useRealTimers()
        vi.restoreAllMocks()
    })

    describe('the user of a request', () => {

        beforeEach(() => make())

        it('needs svt_userId for each session message (401), and a header that is a user id', async () => {
            for (const type of ['OpenSession', 'CloseSession', 'TakeOverSession']) {
                expect(failure(await harness.request(type, {}, undefined))).toEqual({
                    status: 'Unauthorized',
                    code: 401,
                    message: `${type} needs a user: send the header svt_userId`,
                })
                for (const header of ['', '0', '-1', '1.5', 'abc', '01', '2147483648']) {
                    expect(failure(await harness.request(type, {}, header)), header).toEqual({
                        status: 'Unauthorized',
                        code: 401,
                        message: 'The header svt_userId must be a positive integer',
                    })
                }
                expect(failure(await harness.request(type, {}, 99)).message).toBe('Unknown user: 99')
            }
            expect(harness.dbRequests(OPEN, CLOSE)).toEqual([])
        })

        it('lets GetState and GetCommands ignore the header, also a wrong one', async () => {
            harness.dispatcher.register(new SvtWpAgentNextStateHandlers(harness.state).getHandlerDefinitions()[0])
            type ToolCommands = ConstructorParameters<typeof SvtWpAgentNextCommandsHandlers>[0]
            const tool = { commands: () => structuredClone(LIST) } as unknown as ToolCommands
            const getCommands = new SvtWpAgentNextCommandsHandlers(tool, harness.pipeline).getHandlerDefinitions()
                .find(({ type }) => type === 'GetCommands')!
            harness.dispatcher.register(getCommands)
            const reads = harness.db.requests.length
            for (const type of ['GetState', 'GetCommands']) {
                for (const header of [undefined, '', 'abc', '0', '99']) {
                    const reply = await harness.request(type, {}, header)
                    expect(reply.status, `${type} ${String(header)}`).toBe('Success')
                }
            }
            // Nobody was looked up: not even the user 99, whom the DB agent does not have.
            expect(harness.db.requests).toHaveLength(reads)
        })

    })

    describe('OpenSession', () => {

        it('answers 503 while the machine was not read from the DB yet, with why when a read failed', async () => {
            harness = new SvtWpAgentNextSessionsHarness(LIST)

            expect(failure(await open())).toEqual({
                status: 'Unavailable',
                code: 503,
                message: 'The DB agent does not answer: the machine was not read from the DB yet',
            })
            harness.db.ready = false
            await harness.readDb()
            harness.db.ready = true
            expect(failure(await open()).message).toBe('The DB agent does not answer: The DB client is not ready')
            expect(harness.dbRequests(OPEN)).toEqual([])
        })

        it('answers 404 when the last read found no record of the machine', async () => {
            await make()
            harness.db.setMachine(MACHINE, null)
            await harness.readDb()

            expect(failure(await open())).toEqual({ status: 'NotFound', code: 404, message: 'The DB has no WP machine named WPSIM' })
            expect(harness.dbRequests(OPEN)).toEqual([])
        })

        it('opens a session for the sender (Manual by default, with its header), a state event at once, and returns it', async () => {
            await make()
            const events = harness.events.length

            const session = sessionOf(await open(DEV))

            expect(session)
                .toEqual({ id: 100, userId: DEV, userName: 'Ada Example', process: 'Manual', openedAt: expect.any(String) as string })
            expect(harness.db.requests.find(({ type }) => type === OPEN)).toEqual({
                type: OPEN,
                data: { wpMachineId: 1, process: 'Manual' },
                options: { userId: DEV },
            })
            expect(harness.state.current.session).toEqual(session)
            expect(harness.db.openSession(MACHINE)).toMatchObject({ id: 100, userId: DEV, process: 'Manual', closedAt: null })
            await harness.flush()
            expect(harness.events.slice(events).some((event) => event.session?.id === 100)).toBe(true)
        })

        it('takes process trimmed, 1 to 50 characters; another value is 400 before anything else', async () => {
            await make()

            for (const process of ['', '   ', 'x'.repeat(51), 7, true]) {
                expect(failure(await open(DEV, { process })), String(process)).toEqual({
                    status: 'BadRequest',
                    code: 400,
                    message: 'process must be a text of 1 to 50 characters',
                })
            }
            expect(failure(await harness.request('OpenSession', { process: 7 }, undefined)).code).toBe(400)
            expect(sessionOf(await open(DEV, { process: `  ${'p'.repeat(50)}  ` })).process).toBe('p'.repeat(50))
        })

        it('returns the sender\'s own manual session to a Manual request as it is: nothing is written (#459)', async () => {
            await make()
            const first = sessionOf(await open(DEV))
            const writes = harness.dbRequests(OPEN, CLOSE).length

            expect(sessionOf(await open(DEV, { process: 'Manual' }))).toEqual(first)
            expect(sessionOf(await open(DEV, { process: '  Manual ' }))).toEqual(first)
            expect(harness.dbRequests(OPEN, CLOSE)).toHaveLength(writes)
        })

        it('refuses the sender\'s own session in every other case (423: wait, or take it over), and writes nothing (#459)', async () => {
            await make()
            const rows: [string, string][] = [
                ['Manual', 'Measurement 1'],
                ['Measurement 1', 'Manual'],
                ['Measurement 1', 'Measurement 1'],
                ['manual', 'manual'],
            ]
            for (const [held, asked] of rows) {
                const session = sessionOf(await open(DEV, { process: held }))
                const writes = harness.dbRequests(OPEN, CLOSE).length

                expect(failure(await open(DEV, { process: asked })), `${held}, then ${asked}`).toEqual({
                    status: 'Locked',
                    code: 423,
                    message: `The machine is held by Ada Example (${held}) since ${session.openedAt}: wait until that session is closed, `
                        + 'or take it over (TakeOverSession)',
                })
                expect(harness.dbRequests(OPEN, CLOSE)).toHaveLength(writes)
                expect(harness.state.current.session).toEqual(session)
                sessionOf(await close(DEV, { sessionId: session.id }))
            }
        })

        it('refuses while another user holds the machine (423), with the owner\'s name, process and time', async () => {
            await make()
            const held = sessionOf(await open(DEV, { process: 'Probing' }))

            expect(failure(await open(USER))).toEqual({
                status: 'Locked',
                code: 423,
                message: `The machine is held by Ada Example (Probing) since ${held.openedAt}`,
            })
        })

        it('answers the race of two OpenSession by the table: one opens, the other reads again and gets 423', async () => {
            await make()
            harness.db.holdBack(OPEN)

            const first = open(DEV)
            const second = open(USER)
            await vi.waitFor(() => expect(harness.db.heldBackCount(OPEN)).toBe(2))
            harness.db.release(OPEN)

            const session = sessionOf(await first)
            expect(failure(await second)).toEqual({
                status: 'Locked',
                code: 423,
                message: `The machine is held by Ada Example (Manual) since ${session.openedAt}`,
            })
            expect(harness.dbRequests(OPEN).map(({ userId }) => userId)).toEqual([DEV, USER])
            expect(harness.db.sessions.filter(({ closedAt }) => closedAt === null)).toHaveLength(1)
        })

        it('puts the session, the setup and the alignment of a read made after the open into the state, before the reply', async () => {
            await make()
            expect(harness.state.current.setup?.wafer).toBeNull()
            expect(harness.state.current.alignment).toBeNull()
            // Somebody records a wafer and its alignment before the session (today's page, the old WPAgent): the copy of
            // the state is one period old.
            harness.db.setMachine(MACHINE, fakeWpMachineOperatingData({
                machine: fakeWpMachine({ loadedWaferId: 24, loadedWaferOrientation: 'West' }),
                loadedWaferLoadId: 612,
                alignment: fakeWpAgentWaferAlignment({ waferLoadId: 612, alignDieCol: 3, alignDieRow: -2 }),
            }))

            await open(DEV)

            expect(harness.dbRequests(OPEN, READ).map(({ type }) => type)).toEqual([READ, OPEN, READ])
            expect(harness.state.current.setup?.wafer).toEqual({ id: 24, orientation: 'West', loadId: 612 })
            expect(harness.state.current.alignment).toMatchObject({ loadId: 612, die: { col: 3, row: -2 } })
            expect(harness.state.current.session).toMatchObject({ id: 100, userId: DEV })
        })

        it('answers with the session when the read after the open fails; the periodic read does it later', async () => {
            await make()
            harness.db.answer(READ, () => Promise.reject(new Error('The DB agent did not answer within 2000 ms')))

            expect(sessionOf(await open(DEV))).toMatchObject({ id: 100, userId: DEV })
            expect(harness.state.current.session).toMatchObject({ id: 100 })
        })

        it('answers 503 when the DB agent does not answer the open', async () => {
            await make()
            harness.db.answer(OPEN, () => Promise.reject(new Error('The DB agent did not answer within 2000 ms')))

            expect(failure(await open(DEV))).toEqual({
                status: 'Unavailable',
                code: 503,
                message: 'The DB agent does not answer: The DB agent did not answer within 2000 ms',
            })
            expect(harness.state.current.session).toBeNull()
        })

        it('leaves out a periodic read that crossed the open: the state never shows the session gone again', async () => {
            await make()
            // The DB agent answers the periodic read before the open (no session yet), but its reply comes after the
            // open's; the reads after it are answered at once.
            let answerRead: (() => void) | null = null
            harness.db.answer(READ, () => {
                const reply = dbReply(`${READ}Reply`, EpicKafkaReplyStatus.Success, { entity: harness.db.machine(MACHINE) })
                if (answerRead) {
                    return reply
                }
                return new Promise((resolve) => {
                    answerRead = () => resolve(reply)
                })
            })
            const periodic = harness.readDb()
            await vi.waitFor(() => expect(answerRead).not.toBeNull())

            sessionOf(await open(DEV))
            expect(harness.state.current.session).toMatchObject({ id: 100, userId: DEV })
            answerRead!()
            await periodic
            await harness.flush()

            expect(harness.state.current.session).toMatchObject({ id: 100, userId: DEV })
            const sessions = harness.events.map((event) => event.session?.id ?? null)
            expect(sessions.slice(sessions.indexOf(100))).not.toContain(null)
        })

    })

    describe('CloseSession', () => {

        beforeEach(() => make())

        it('closes the sender\'s session (Closed, with its header) and returns it closed; the connection stays', async () => {
            const opened = sessionOf(await open(DEV))
            harness.connect()

            const closed = sessionOf(await close(DEV))

            expect(closed).toEqual(opened)
            expect(harness.db.requests.find(({ type }) => type === CLOSE)).toEqual({
                type: CLOSE,
                data: { wpMachineId: 1, sessionId: opened.id, reason: 'Closed' },
                options: { userId: DEV },
            })
            expect(harness.db.sessions.find(({ id }) => id === opened.id)).toMatchObject({ closeReason: 'Closed', closedByUserId: DEV })
            expect(harness.state.current.session).toBeNull()
            expect(harness.state.current.connection.connected).toBe(true)
            expect(harness.tool.requests.filter(({ command }) => command === 'Disconnect')).toEqual([])
        })

        it('answers 409 when no session is open, and 423 for somebody else\'s session', async () => {
            expect(failure(await close(DEV))).toEqual({ status: 'Conflict', code: 409, message: 'No session is open' })

            sessionOf(await open(DEV))
            expect(failure(await close(EXPERT))).toMatchObject({ status: 'Locked', code: 423, message: expect.stringMatching(HELD_BY) })
            expect(failure(await close(ADMIN)).code).toBe(423)
            expect(harness.dbRequests(CLOSE)).toEqual([])
        })

        it('is refused while a command runs (409), and closes after it', async () => {
            sessionOf(await open(DEV))
            harness.connect()
            const running = command('MoveChuckWide')
            await harness.flush()

            expect(failure(await close(DEV)))
                .toMatchObject({ status: 'Conflict', code: 409, message: expect.stringMatching(/^MoveChuckWide is running since /) })

            harness.tool.waiting[0].reply(toolSuccess({ message: 'Moved' }))
            await running
            expect(sessionOf(await close(DEV)).userId).toBe(DEV)
        })

        it('holds the slot while the DB agent closes: the owner\'s command gets 409, after the reply 423', async () => {
            sessionOf(await open(DEV))
            harness.connect()
            harness.db.holdBack(CLOSE)

            const closing = close(DEV)
            await vi.waitFor(() => expect(harness.db.heldBackCount(CLOSE)).toBe(1))
            expect(harness.state.current.unmet).toContain('idle')
            expect(harness.state.current.operation).toBeNull()
            expect(failure(await command('MoveChuckWide')))
                .toMatchObject({ code: 409, message: expect.stringMatching(/^CloseSession is running since /) })

            harness.db.release(CLOSE)
            await closing
            expect(failure(await command('MoveChuckWide'))).toEqual({
                status: 'Locked',
                code: 423,
                message: 'MoveChuckWide needs a session: take control first (OpenSession)',
            })
            expect(harness.tool.requests).toEqual([])
            expect(harness.slot.held).toBe(false)
        })

        it('answers by what the DB says when the DB agent refuses the close (the session was closed by hand)', async () => {
            const opened = sessionOf(await open(DEV))
            const data = harness.db.machine(MACHINE)
            harness.db.setMachine(MACHINE, { ...data!, session: null })

            expect(failure(await close(DEV))).toEqual({ status: 'Conflict', code: 409, message: 'No session is open' })
            expect(harness.dbRequests(CLOSE)).toHaveLength(1)
            expect(harness.state.current.session).toBeNull()
            expect(opened.id).toBe(100)
            expect(harness.slot.held).toBe(false)
        })

    })

    describe('TakeOverSession', () => {

        beforeEach(() => make())

        it('needs the role Expert for the session of another user (403 for a User), and Admin is above Developer (#459)', async () => {
            sessionOf(await open(OTHER))
            expect(failure(await takeOver(USER))).toEqual({
                status: 'Forbidden',
                code: 403,
                message: 'TakeOverSession needs the role Expert; user 13 has the role User: ask a user with the role Expert or higher',
            })
            expect(harness.dbRequests(OPEN)).toHaveLength(1)
            expect(harness.slot.held).toBe(false)
            for (const userId of [EXPERT, DEV, ADMIN]) {
                expect(sessionOf(await takeOver(userId)).userId).toBe(userId)
            }
        })

        it('checks the role against the session of the state in one step with idle: a User gets 403, not 409 or 503 (#459)', async () => {
            const needsExpert = {
                status: 'Forbidden',
                code: 403,
                message: 'TakeOverSession needs the role Expert; user 13 has the role User: ask a user with the role Expert or higher',
            }
            sessionOf(await open(DEV))
            harness.connect()
            const running = command('MoveChuckWide', DEV)
            await harness.flush()

            // A command of the owner runs: the role comes first (403), then idle (409).
            expect(failure(await takeOver(USER))).toEqual(needsExpert)
            expect(failure(await takeOver(EXPERT)))
                .toMatchObject({ code: 409, message: expect.stringMatching(/^MoveChuckWide is running since /) })
            harness.tool.waiting[0].reply(toolSuccess({ message: 'Moved' }))
            expect((await running).status).toBe('Success')

            // The DB agent does not answer: the session of the state still sets the role, before the 503.
            harness.db.answer(READ, () => Promise.reject(new Error('The DB agent did not answer within 2000 ms')))
            await harness.readDb()
            expect(failure(await takeOver(USER))).toEqual(needsExpert)
            expect(failure(await takeOver(EXPERT)).code).toBe(503)
            expect(harness.dbRequests(OPEN)).toHaveLength(1)
            expect(harness.slot.held).toBe(false)
        })

        it('lets a User take over with none open, and take over the own session (#459, decision 6)', async () => {
            expect(sessionOf(await takeOver(USER))).toMatchObject({ id: 100, userId: USER, process: 'Manual' })
            expect(sessionOf(await takeOver(USER, { process: 'Measurement 1' }))).toMatchObject({ id: 101, userId: USER })
            expect(sessionOf(await takeOver(USER))).toMatchObject({ id: 102, userId: USER, process: 'Manual' })
            expect(harness.db.requests.filter(({ type }) => type === OPEN).map(({ data }) => data['takeOver'] ?? false))
                .toEqual([false, true, true])
        })

        it('answers 503 while the machine was not read from the DB yet, and 404 without a record; the slot is free after', async () => {
            harness = new SvtWpAgentNextSessionsHarness(LIST)
            expect(failure(await takeOver(EXPERT))).toEqual({
                status: 'Unavailable',
                code: 503,
                message: 'The DB agent does not answer: the machine was not read from the DB yet',
            })
            await harness.readDb()
            harness.db.setMachine(MACHINE, null)
            await harness.readDb()

            expect(failure(await takeOver(EXPERT)))
                .toEqual({ status: 'NotFound', code: 404, message: 'The DB has no WP machine named WPSIM' })
            expect(harness.dbRequests(OPEN)).toEqual([])
            expect(harness.slot.held).toBe(false)
        })

        it('opens a session when none is open, as OpenSession (no take-over)', async () => {
            const session = sessionOf(await takeOver(EXPERT, { process: 'Repair' }))

            expect(session).toMatchObject({ userId: EXPERT, userName: 'Eve Example', process: 'Repair' })
            expect(harness.db.requests.find(({ type }) => type === OPEN)?.data).toEqual({ wpMachineId: 1, process: 'Repair' })
        })

        it('returns the sender\'s own manual session to a Manual request: nothing is written (#459)', async () => {
            const own = sessionOf(await open(USER))
            const writes = harness.dbRequests(OPEN, CLOSE).length

            expect(sessionOf(await takeOver(USER))).toEqual(own)
            expect(harness.dbRequests(OPEN, CLOSE)).toHaveLength(writes)
            expect(harness.slot.held).toBe(false)
        })

        it('takes the sender\'s own session over in every other case: a new session with a new id (#459)', async () => {
            const rows: [string, string][] = [
                ['Manual', 'Measurement 1'],
                ['Measurement 1', 'Manual'],
                // The lost reply: the same process again gives a new id.
                ['Measurement 1', 'Measurement 1'],
            ]
            for (const [held, asked] of rows) {
                const old = sessionOf(await open(USER, { process: held }))

                const taken = sessionOf(await takeOver(USER, { process: asked }))

                expect(taken, `${held}, then ${asked}`).toMatchObject({ userId: USER, userName: 'Max Example', process: asked })
                expect(taken.id).toBe(old.id + 1)
                expect(harness.db.requests.filter(({ type }) => type === OPEN).at(-1)).toEqual({
                    type: OPEN,
                    data: { wpMachineId: 1, process: asked, takeOver: true },
                    options: { userId: USER },
                })
                expect(harness.db.sessions.find(({ id }) => id === old.id))
                    .toMatchObject({ closeReason: 'TakenOver', closedByUserId: USER })
                expect(harness.state.current.session).toEqual(taken)
                sessionOf(await close(USER, { sessionId: taken.id }))
            }
        })

        it('refuses a user who is switched off (403) in every row of the table (#459)', async () => {
            const now = Date.now()
            const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
            const off = (id: number) => ({ status: 'Forbidden', code: 403, message: `User ${id} is switched off` })
            harness.db.setUser(fakeUser({ id: USER, login: 'max.example', name: 'Max Example', isActive: false }))
            expect(failure(await takeOver(USER))).toEqual(off(USER))
            harness.db.setUser(fakeUser({ id: USER, login: 'max.example', name: 'Max Example', isActive: true }))
            clock.mockReturnValue(now + 30_000)
            for (const process of ['Manual', 'Measurement 1']) {
                const session = sessionOf(await open(USER, { process }))
                harness.db.setUser(fakeUser({ id: USER, login: 'max.example', name: 'Max Example', isActive: false }))
                clock.mockReturnValue(Date.now() + 60_000)
                for (const asked of ['Manual', 'Measurement 1']) {
                    expect(failure(await takeOver(USER, { process: asked })), `${process}, then ${asked}`).toEqual(off(USER))
                }
                harness.db.setUser(fakeUser({ id: USER, login: 'max.example', name: 'Max Example', isActive: true }))
                clock.mockReturnValue(Date.now() + 120_000)
                sessionOf(await close(USER, { sessionId: session.id }))
            }
            sessionOf(await open(OTHER))
            harness.db.setUser(fakeUser({ id: EXPERT, login: 'eve.example', name: 'Eve Example', isActive: false }))
            expect(failure(await takeOver(EXPERT))).toEqual(off(EXPERT))
            expect(harness.db.openSession(MACHINE)).toMatchObject({ userId: OTHER })
        })

        it('takes another user\'s session in one step (takeOver, with its header); the old owner\'s next command gets 423', async () => {
            const old = sessionOf(await open(DEV, { process: 'Probing' }))
            harness.connect()
            harness.tool.answer = () => toolSuccess({ message: 'Done' })

            const taken = sessionOf(await takeOver(EXPERT, { process: 'Repair' }))

            expect(taken).toMatchObject({ id: 101, userId: EXPERT, userName: 'Eve Example', process: 'Repair' })
            expect(harness.db.requests.filter(({ type }) => type === OPEN).at(-1)).toEqual({
                type: OPEN,
                data: { wpMachineId: 1, process: 'Repair', takeOver: true },
                options: { userId: EXPERT },
            })
            expect(harness.db.sessions.find(({ id }) => id === old.id)).toMatchObject({ closeReason: 'TakenOver', closedByUserId: EXPERT })
            expect(harness.state.current.session).toMatchObject({ id: 101, userId: EXPERT })
            expect(failure(await command('MoveChuckWide', DEV))).toEqual({
                status: 'Locked',
                code: 423,
                message: `The machine is held by Eve Example (Repair) since ${taken.openedAt}`,
            })
            expect(failure(await command('MoveChuckWide', DEV, old.id)).message)
                .toBe(`The machine is held by Eve Example (Repair) since ${taken.openedAt}`)
            // Repair is exclusive (#459): a request for it carries its id.
            expect((await command('MoveChuckWide', EXPERT, taken.id)).status).toBe('Success')
        })

        it('is refused while a command runs (409): the command of the old owner ends first', async () => {
            sessionOf(await open(DEV))
            harness.connect()
            const running = command('MoveChuckWide', DEV)
            await harness.flush()

            expect(failure(await takeOver(EXPERT)))
                .toMatchObject({ code: 409, message: expect.stringMatching(/^MoveChuckWide is running since /) })

            harness.tool.waiting[0].reply(toolSuccess({ message: 'Moved' }))
            expect((await running).status).toBe('Success')
            expect(sessionOf(await takeOver(EXPERT)).userId).toBe(EXPERT)
        })

        it('holds the slot while the DB agent takes over: the old owner\'s command gets 409, after the reply 423', async () => {
            sessionOf(await open(DEV))
            harness.connect()
            harness.db.holdBack(OPEN)

            const taking = takeOver(EXPERT)
            await vi.waitFor(() => expect(harness.db.heldBackCount(OPEN)).toBe(1))
            expect(harness.state.current.unmet).toContain('idle')
            expect(harness.state.current.operation).toBeNull()
            expect(failure(await command('MoveChuckWide', DEV)))
                .toMatchObject({ code: 409, message: expect.stringMatching(/^TakeOverSession is running since /) })

            harness.db.release(OPEN)
            const taken = sessionOf(await taking)
            expect(failure(await command('MoveChuckWide', DEV)))
                .toMatchObject({ code: 423, message: expect.stringMatching(/^The machine is held by Eve Example/) })
            expect(taken.userId).toBe(EXPERT)
            expect(harness.tool.commands.filter((name) => name === 'MoveChuckWide')).toEqual([])
        })

        it('takes over after a session was opened in the same moment (the DB refused the open: read again)', async () => {
            harness.db.holdBack(OPEN)
            const opening = open(DEV)
            const taking = takeOver(EXPERT)
            await vi.waitFor(() => expect(harness.db.heldBackCount(OPEN)).toBe(2))
            harness.db.release(OPEN)

            expect(sessionOf(await opening).userId).toBe(DEV)
            expect(sessionOf(await taking).userId).toBe(EXPERT)
            expect(harness.db.requests.filter(({ type }) => type === OPEN).map(({ data }) => data['takeOver'] ?? false))
                .toEqual([false, false, true])
        })

    })

    describe('manual and exclusive sessions (#459)', () => {

        const BAD_ID = 'sessionId must be a positive integer: the id of the session that OpenSession gave'
        const BAD_VALUES: unknown[] = [0, -1, 1.5, 2147483648, '7', '', true, {}, [7]]
        /** The 423 of a manual request in the sender's exclusive session. */
        const needsId = (session: EpicWpAgentStateSession) => `The machine is held by ${session.userName} (${session.process}) since `
            + `${session.openedAt}: a request for that session carries its sessionId. To work by hand, take it over (TakeOverSession)`
        /** The 423 of a request with another id. */
        const notOpen = (id: number, session: EpicWpAgentStateSession) => `Session ${id} is not the open session: the machine is held `
            + `by ${session.userName} (${session.process}) since ${session.openedAt}`

        beforeEach(async () => {
            await make()
            harness.connect()
            harness.tool.answer = () => toolSuccess({ message: 'Done' })
        })

        it('refuses a sessionId that is not a session id (400) before anything else; null and absent are none', async () => {
            const session = sessionOf(await open(DEV))
            for (const sessionId of BAD_VALUES) {
                const label = JSON.stringify(sessionId)
                expect(failure(await command('MoveChuckWide', DEV, sessionId)), label)
                    .toEqual({ status: 'BadRequest', code: 400, message: BAD_ID })
                expect(failure(await close(DEV, { sessionId })), label).toEqual({ status: 'BadRequest', code: 400, message: BAD_ID })
                // Before the user: also without the header.
                expect(failure(await close(undefined, { sessionId })).code, label).toBe(400)
            }
            expect(harness.tool.commands.filter((name) => name === 'MoveChuckWide')).toEqual([])
            expect((await command('MoveChuckWide', DEV, null)).status).toBe('Success')
            expect((await command('MoveChuckWide', DEV)).status).toBe('Success')
            expect((await command('MoveChuckWide', DEV, 2147483647)).status).toBe('Locked')
            expect(sessionOf(await close(DEV, { sessionId: null })).id).toBe(session.id)
        })

        it('checks sessionId after params and before the requestId is taken: the same requestId works afterwards', async () => {
            sessionOf(await open(DEV))

            expect(failure(await command('MoveChuckWide', DEV, '7', { params: 7, requestId: 'r-1' })))
                .toMatchObject({ code: 400, message: 'params must be an object' })
            expect(failure(await command('MoveChuckWide', DEV, '7', { requestId: 'r-1' }))).toMatchObject({ code: 400, message: BAD_ID })
            const reply = await command('MoveChuckWide', DEV, null, { requestId: 'r-1' })
            expect(reply.status).toBe('Success')
            expect((reply.data as { requestId: string }).requestId).toBe('r-1')
            expect(failure(await command('MoveChuckWide', DEV, null, { requestId: 'r-1' })))
                .toEqual({ status: 'Conflict', code: 409, message: 'The request r-1 was taken before' })
        })

        it('answers ExecuteCommand by the table of session', async () => {
            const manual = sessionOf(await open(DEV))
            expect((await command('MoveChuckWide', DEV)).status).toBe('Success')
            expect((await command('MoveChuckWide', DEV, manual.id)).status).toBe('Success')
            expect(failure(await command('MoveChuckWide', DEV, manual.id + 1)))
                .toEqual({ status: 'Locked', code: 423, message: notOpen(manual.id + 1, manual) })
            expect(failure(await command('MoveChuckWide', EXPERT, manual.id)))
                .toEqual({ status: 'Locked', code: 423, message: `The machine is held by Ada Example (Manual) since ${manual.openedAt}` })
            sessionOf(await close(DEV))

            const exclusive = sessionOf(await open(DEV, { process: 'Measurement 1' }))
            expect(failure(await command('MoveChuckWide', DEV))).toEqual({ status: 'Locked', code: 423, message: needsId(exclusive) })
            expect(failure(await command('MoveChuckWide', DEV, null))).toMatchObject({ code: 423, message: needsId(exclusive) })
            expect(failure(await command('MoveChuckWide', DEV, manual.id)))
                .toEqual({ status: 'Locked', code: 423, message: notOpen(manual.id, exclusive) })
            expect((await command('MoveChuckWide', DEV, exclusive.id)).status).toBe('Success')
            expect(failure(await command('MoveChuckWide', EXPERT, exclusive.id)).message)
                .toBe(`The machine is held by Ada Example (Measurement 1) since ${exclusive.openedAt}`)
            expect(harness.tool.commands.filter((name) => name === 'MoveChuckWide')).toHaveLength(3)
        })

        it('lets a command without session in its requires run in an exclusive session, with no id or another', async () => {
            sessionOf(await open(DEV, { process: 'Measurement 1' }))
            harness.tool.answer = () => toolSuccess({ message: 'Status', facts: svtWpAgentNextToolFacts() })

            expect((await command('ShowStatus', DEV)).status).toBe('Success')
            expect((await command('ShowStatus', DEV, 999)).status).toBe('Success')
            // Another user too (a raw command needs at least Expert: #464).
            expect((await command('ShowStatus', EXPERT)).status).toBe('Success')
            // The form of sessionId is checked for every command.
            expect(failure(await command('ShowStatus', DEV, 0)).code).toBe(400)
        })

        it('answers CloseSession by the table of session, and closes with the id of the session of the state', async () => {
            const exclusive = sessionOf(await open(DEV, { process: 'Measurement 1' }))

            expect(failure(await close(DEV))).toEqual({ status: 'Locked', code: 423, message: needsId(exclusive) })
            expect(failure(await close(DEV, { sessionId: exclusive.id + 1 })))
                .toEqual({ status: 'Locked', code: 423, message: notOpen(exclusive.id + 1, exclusive) })
            expect(failure(await close(EXPERT, { sessionId: exclusive.id })).message)
                .toBe(`The machine is held by Ada Example (Measurement 1) since ${exclusive.openedAt}`)
            expect(harness.dbRequests(CLOSE)).toEqual([])
            expect(harness.slot.held).toBe(false)

            expect(sessionOf(await close(DEV, { sessionId: exclusive.id }))).toEqual(exclusive)
            const closes = () => harness.db.requests.filter(({ type }) => type === CLOSE).map(({ data }) => data)
            expect(closes()).toEqual([{ wpMachineId: 1, sessionId: exclusive.id, reason: 'Closed' }])

            const manual = sessionOf(await open(DEV))
            expect(sessionOf(await close(DEV))).toEqual(manual)
            expect(closes().at(-1)).toEqual({ wpMachineId: 1, sessionId: manual.id, reason: 'Closed' })
            expect(failure(await close(DEV, { sessionId: manual.id })))
                .toEqual({ status: 'Conflict', code: 409, message: 'No session is open' })
        })

        it('keeps two scripts of one user apart: the second gets 423 for OpenSession and for a command without the id', async () => {
            const first = sessionOf(await open(DEV, { process: 'Measurement 1' }))

            expect(failure(await open(DEV, { process: 'Measurement 1' }))).toEqual({
                status: 'Locked',
                code: 423,
                message: `The machine is held by Ada Example (Measurement 1) since ${first.openedAt}: wait until that session is closed, `
                    + 'or take it over (TakeOverSession)',
            })
            expect(failure(await command('MoveChuckWide', DEV))).toEqual({ status: 'Locked', code: 423, message: needsId(first) })
            expect(harness.tool.commands.filter((name) => name === 'MoveChuckWide')).toEqual([])
            expect((await command('MoveChuckWide', DEV, first.id)).status).toBe('Success')
        })

        it('takes a measurement over by hand: a new id; the old id is refused, a manual request passes', async () => {
            const measurement = sessionOf(await open(DEV, { process: 'Measurement 1' }))

            const manual = sessionOf(await takeOver(DEV))

            expect(manual).toMatchObject({ id: measurement.id + 1, userId: DEV, process: 'Manual' })
            expect(harness.state.current.session).toEqual(manual)
            expect(failure(await command('MoveChuckWide', DEV, measurement.id)))
                .toEqual({ status: 'Locked', code: 423, message: notOpen(measurement.id, manual) })
            expect(failure(await close(DEV, { sessionId: measurement.id })).code).toBe(423)
            expect((await command('MoveChuckWide', DEV)).status).toBe('Success')
            expect(harness.tool.commands.filter((name) => name === 'MoveChuckWide')).toHaveLength(1)
        })

        it('gives a program whose reply was lost a new id by a take-over of its own session; the old id is refused', async () => {
            const lost = sessionOf(await open(DEV, { process: 'Measurement 1' }))

            const again = sessionOf(await takeOver(DEV, { process: 'Measurement 1' }))

            expect(again).toMatchObject({ id: lost.id + 1, userId: DEV, process: 'Measurement 1' })
            expect(failure(await command('MoveChuckWide', DEV, lost.id)))
                .toEqual({ status: 'Locked', code: 423, message: notOpen(lost.id, again) })
            expect((await command('MoveChuckWide', DEV, again.id)).status).toBe('Success')
        })

        it('holds the slot while an exclusive session is closed: its command gets 409, after the reply 423', async () => {
            const session = sessionOf(await open(DEV, { process: 'Measurement 1' }))
            harness.db.holdBack(CLOSE)

            const closing = close(DEV, { sessionId: session.id })
            await vi.waitFor(() => expect(harness.db.heldBackCount(CLOSE)).toBe(1))
            expect(failure(await command('MoveChuckWide', DEV, session.id)))
                .toMatchObject({ code: 409, message: expect.stringMatching(/^CloseSession is running since /) })

            harness.db.release(CLOSE)
            await closing
            expect(failure(await command('MoveChuckWide', DEV, session.id)))
                .toEqual({ status: 'Locked', code: 423, message: 'MoveChuckWide needs a session: take control first (OpenSession)' })
            expect(harness.tool.commands.filter((name) => name === 'MoveChuckWide')).toEqual([])
        })

        it('holds the slot while a measurement is taken over by hand: its requests with its id get 409, after the reply 423', async () => {
            const measurement = sessionOf(await open(DEV, { process: 'Measurement 1' }))
            harness.db.holdBack(OPEN)

            const taking = takeOver(DEV)
            await vi.waitFor(() => expect(harness.db.heldBackCount(OPEN)).toBe(1))
            const running = { code: 409, message: expect.stringMatching(/^TakeOverSession is running since /) }
            expect(failure(await command('MoveChuckWide', DEV, measurement.id))).toMatchObject(running)
            expect(failure(await close(DEV, { sessionId: measurement.id }))).toMatchObject(running)

            harness.db.release(OPEN)
            const manual = sessionOf(await taking)
            expect(manual).toMatchObject({ id: measurement.id + 1, process: 'Manual' })
            expect(failure(await command('MoveChuckWide', DEV, measurement.id)))
                .toEqual({ status: 'Locked', code: 423, message: notOpen(measurement.id, manual) })
            expect(harness.dbRequests(CLOSE)).toEqual([])
            expect(harness.tool.commands.filter((name) => name === 'MoveChuckWide')).toEqual([])
        })

        it('checks Expert again when the second look after a refusal of the DB agent finds another user\'s session', async () => {
            harness.db.holdBack(OPEN)
            const opening = open(OTHER)
            const taking = takeOver(USER)
            await vi.waitFor(() => expect(harness.db.heldBackCount(OPEN)).toBe(2))
            harness.db.release(OPEN)

            expect(sessionOf(await opening).userId).toBe(OTHER)
            expect(failure(await taking)).toEqual({
                status: 'Forbidden',
                code: 403,
                message: 'TakeOverSession needs the role Expert; user 13 has the role User: ask a user with the role Expert or higher',
            })
            expect(harness.db.requests.filter(({ type }) => type === OPEN).map(({ data }) => data['takeOver'] ?? false))
                .toEqual([false, false])
            expect(harness.db.openSession(MACHINE)).toMatchObject({ userId: OTHER })
            expect(harness.slot.held).toBe(false)
        })

    })

    describe('a user who was switched off while holding the machine', () => {

        it('gets 403 for commands and CloseSession; the session stays open; an Expert ends it with a take-over', async () => {
            await make()
            const now = Date.now()
            const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
            sessionOf(await open(DEV))
            harness.connect()
            harness.db.setUser(fakeUser({ isActive: false }))
            // The user is read again after 30 s.
            clock.mockReturnValue(now + 30_000)

            expect(failure(await command('MoveChuckWide', DEV)))
                .toEqual({ status: 'Forbidden', code: 403, message: 'User 12 is switched off' })
            expect(failure(await close(DEV))).toEqual({ status: 'Forbidden', code: 403, message: 'User 12 is switched off' })
            expect(harness.state.current.session).toMatchObject({ userId: DEV })
            expect(harness.db.openSession(MACHINE)).toMatchObject({ userId: DEV })

            expect(sessionOf(await takeOver(EXPERT)).userId).toBe(EXPERT)
            expect(harness.db.openSession(MACHINE)).toMatchObject({ userId: EXPERT })
        })

    })

    describe('the DB agent is away', () => {

        it('answers the three messages 503 (also OpenSession of another user); the commands of the open session keep running', async () => {
            await make()
            sessionOf(await open(DEV))
            harness.connect()
            await harness.users.find(EXPERT)
            harness.db.ready = false
            await harness.readDb()
            const text = 'The DB agent does not answer: The DB client is not ready'

            expect(failure(await open(EXPERT))).toEqual({ status: 'Unavailable', code: 503, message: text })
            expect(failure(await open(DEV))).toMatchObject({ code: 503, message: text })
            expect(failure(await takeOver(EXPERT))).toMatchObject({ code: 503, message: text })
            expect(failure(await close(DEV))).toMatchObject({ code: 503, message: text })
            expect(harness.slot.held).toBe(false)

            harness.tool.answer = () => toolSuccess({ message: 'Moved' })
            expect((await command('MoveChuckWide', DEV)).status).toBe('Success')
            expect(harness.state.current.session).toMatchObject({ userId: DEV })
        })

        it('says what the DB agent answered when it answered another status', async () => {
            await make()
            harness.db.answer(READ, () => dbReply(`${READ}Reply`, EpicKafkaReplyStatus.BadRequest, null, 'names 2 machines'))
            await harness.readDb()

            expect(failure(await open(DEV)))
                .toEqual({ status: 'Unavailable', code: 503, message: 'The DB agent answered BadRequest: names 2 machines' })
        })

    })

    describe('the name of the owner', () => {

        it('comes from the users service; null while it cannot be read, and filled when it can', async () => {
            await make()
            // A session that the agent did not open (somebody opened it in the DB agent by hand), after the first read.
            harness.db.setMachine(MACHINE, fakeWpMachineOperatingData({ session: fakeWpAgentSession({ id: 7, userId: OTHER }) }))
            await harness.users.find(DEV)
            harness.db.answer('GetAllUsers', () => Promise.reject(new Error('The DB client is not ready')))

            await harness.readDb()
            expect(harness.state.current.session).toMatchObject({ id: 7, userId: OTHER, userName: null })
            expect(failure(await open(DEV)).message).toMatch(/^The machine is held by user 16 \(Manual\) since /)

            harness.db.answer('GetAllUsers', () => dbReply('GetAllUsersReply', EpicKafkaReplyStatus.Success, {
                items: [fakeUser({ id: OTHER, name: 'Bo Example' })],
                totalCount: 1,
            }))
            await harness.readDb()
            await vi.waitFor(() => expect(harness.state.current.session).toMatchObject({ userName: 'Bo Example' }))
            await harness.readDb()
            expect(harness.state.current.session).toMatchObject({ userName: 'Bo Example' })
        })

    })

    describe('the stop of the agent', () => {

        it('closes the open session with AgentRestart and no header, and the state shows none', async () => {
            await make()
            const opened = sessionOf(await open(DEV))

            await harness.sessions.closeAtStop(true)

            expect(harness.db.requests.filter(({ type }) => type === CLOSE)).toEqual([{
                type: CLOSE,
                data: { wpMachineId: 1, sessionId: opened.id, reason: 'AgentRestart' },
                options: {},
            }])
            expect(harness.db.sessions.find(({ id }) => id === opened.id))
                .toMatchObject({ closeReason: 'AgentRestart', closedByUserId: null })
            expect(harness.state.current.session).toBeNull()
        })

        it('closes nothing when no session is open, nor when the instance did not keep the machine (standby)', async () => {
            await make()
            await harness.sessions.closeAtStop(true)
            sessionOf(await open(DEV))
            await harness.sessions.closeAtStop(false)

            expect(harness.dbRequests(CLOSE)).toEqual([])
        })

        it('waits at most 3 s for a DB agent that does not answer, and logs it', async () => {
            await make()
            sessionOf(await open(DEV))
            harness.db.hang(CLOSE)
            vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
            const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)

            let done = false
            const stopping = harness.sessions.closeAtStop(true).then(() => {
                done = true
            })
            await vi.advanceTimersByTimeAsync(2999)
            expect(done).toBe(false)
            await vi.advanceTimersByTimeAsync(1)
            await stopping

            expect(done).toBe(true)
            expect(warn).toHaveBeenCalledWith('Session 100 was not closed: the DB agent did not answer within 3 s')
        })

        it('lets a session message that writes end first, then closes the session it opened', async () => {
            await make()
            harness.db.holdBack(OPEN)
            const opening = open(DEV)
            await vi.waitFor(() => expect(harness.db.heldBackCount(OPEN)).toBe(1))

            const stopping = harness.sessions.closeAtStop(true)
            harness.db.release(OPEN)
            await opening
            await stopping

            expect(harness.db.requests.filter(({ type }) => type === CLOSE).map(({ data }) => data['reason'])).toEqual(['AgentRestart'])
            expect(harness.db.openSession(MACHINE)).toBeNull()
        })

    })

    describe('after a restart (a crash before)', () => {

        /** The DB has the session 7 of user 16 open, from the last run of the agent. */
        function lastRun(): SvtWpAgentNextSessionsHarness {
            harness = new SvtWpAgentNextSessionsHarness(LIST, { active: false })
            harness.db.setMachine(MACHINE, fakeWpMachineOperatingData({ session: fakeWpAgentSession({ id: 7, userId: OTHER }) }))
            return harness
        }

        it('closes the session of the last run (AgentRestart, no header) with the first read once active; none in the state', async () => {
            lastRun()
            harness.instance.assigned([0])

            await harness.readDb()

            expect(harness.state.current.session).toBeNull()
            await vi.waitFor(() => expect(harness.db.openSession(MACHINE)).toBeNull())
            expect(harness.db.requests.filter(({ type }) => type === CLOSE)).toEqual([{
                type: CLOSE,
                data: { wpMachineId: 1, sessionId: 7, reason: 'AgentRestart' },
                options: {},
            }])
            await harness.readDb()
            expect(harness.state.current.session).toBeNull()
            expect(sessionOf(await open(DEV)).userId).toBe(DEV)
        })

        it('refuses the id of the session of the last run once the user opened a manual session (#459)', async () => {
            harness = new SvtWpAgentNextSessionsHarness(LIST, { active: false })
            const session = fakeWpAgentSession({ id: 7, userId: DEV, process: 'Measurement 1' })
            harness.db.setMachine(MACHINE, fakeWpMachineOperatingData({ session }))
            harness.instance.assigned([0])
            await harness.readDb()
            await vi.waitFor(() => expect(harness.db.openSession(MACHINE)).toBeNull())
            await harness.readDb()

            const manual = sessionOf(await open(DEV))

            expect(harness.db.sessions.find(({ id }) => id === 7)).toMatchObject({ closeReason: 'AgentRestart' })
            expect(failure(await command('MoveChuckWide', DEV, 7))).toEqual({
                status: 'Locked',
                code: 423,
                message: `Session 7 is not the open session: the machine is held by Ada Example (Manual) since ${manual.openedAt}`,
            })
        })

        it('answers the three messages 503 until the close worked, and tries again with every read', async () => {
            lastRun()
            harness.instance.assigned([0])
            harness.db.answer(CLOSE, () => dbReply(`${CLOSE}Reply`, EpicKafkaReplyStatus.UnexpectedError, null, 'Database error'))
            await harness.readDb()
            await harness.flush()

            for (const [type, userId] of [['OpenSession', DEV], ['CloseSession', DEV], ['TakeOverSession', EXPERT]] as const) {
                expect(failure(await harness.request(type, {}, userId)), type)
                    .toEqual({ status: 'Unavailable', code: 503, message: CLOSING_LAST_RUN })
            }
            expect(harness.state.current.session).toBeNull()
            expect(harness.dbRequests(CLOSE)).toHaveLength(1)

            harness.db.answer(CLOSE, () => Promise.reject(new Error('The DB client is not ready')))
            await harness.readDb()
            await harness.flush()
            expect(harness.dbRequests(CLOSE)).toHaveLength(2)

            harness.db.answer(CLOSE, () => dbReply(`${CLOSE}Reply`, EpicKafkaReplyStatus.Success, {
                entity: fakeWpAgentSession({ id: 7, userId: OTHER, closedAt: new Date().toISOString(), closeReason: 'AgentRestart' }),
            }))
            await harness.readDb()
            await harness.flush()
            expect(harness.dbRequests(CLOSE)).toHaveLength(3)
            harness.db.setMachine(MACHINE, fakeWpMachineOperatingData())
            await harness.readDb()
            expect(sessionOf(await open(DEV)).userId).toBe(DEV)
        })

        it('closes nothing and reads nothing while standby; it closes the other instance\'s session when it becomes active', async () => {
            lastRun()
            harness.instance.assigned([])

            await harness.sessions.closeAtStop(false)
            expect(harness.dbRequests(CLOSE)).toEqual([])

            harness.instance.assigned([0])
            await harness.readDb()
            await vi.waitFor(() => expect(harness.dbRequests(CLOSE)).toHaveLength(1))
        })

        it('shows no session when active again after a standby, and answers 503 and 423 until a read was answered', async () => {
            await make()
            sessionOf(await open(DEV))
            harness.connect()
            // Standby: another instance served the machine meanwhile, closed DEV's session as its last run, and opened one
            // for user 16. Then that instance ended, and this one is active again; its read of the activation is slow.
            harness.instance.assigned([])
            harness.db.setMachine(MACHINE, fakeWpMachineOperatingData({ session: fakeWpAgentSession({ id: 7, userId: OTHER }) }))
            harness.db.holdBack(READ)
            harness.instance.assigned([0])
            const reading = harness.readDb()

            // What the state had is from before: DEV's session counts no more.
            expect(harness.state.current.session).toBeNull()
            expect(failure(await command('MoveChuckWide', DEV))).toEqual({
                status: 'Locked',
                code: 423,
                message: 'MoveChuckWide needs a session: take control first (OpenSession)',
            })
            for (const [type, userId] of [['OpenSession', DEV], ['CloseSession', DEV], ['TakeOverSession', EXPERT]] as const) {
                expect(failure(await harness.request(type, {}, userId)), type).toEqual({
                    status: 'Unavailable',
                    code: 503,
                    message: 'The DB agent does not answer: the machine was not read from the DB yet',
                })
            }
            expect(harness.dbRequests(OPEN, CLOSE)).toEqual([{ type: OPEN, userId: DEV }])
            expect(harness.slot.held).toBe(false)

            // The read is answered: the other instance's session is a session of the last run, closed with AgentRestart.
            harness.db.release(READ)
            await reading
            await vi.waitFor(() => expect(harness.db.openSession(MACHINE)).toBeNull())
            expect(harness.db.requests.filter(({ type }) => type === CLOSE)).toEqual([{
                type: CLOSE,
                data: { wpMachineId: 1, sessionId: 7, reason: 'AgentRestart' },
                options: {},
            }])
            await harness.flush()
            expect(sessionOf(await open(DEV)).userId).toBe(DEV)
        })

        it('never closes this way a session that this run opened, also when the instance is active again after a while', async () => {
            await make()
            const own = sessionOf(await open(DEV))
            harness.instance.assigned([])
            harness.instance.assigned([0])

            await harness.readDb()

            expect(harness.state.current.session).toMatchObject({ id: own.id })
            expect(harness.dbRequests(CLOSE)).toEqual([])
        })

        it('keeps the open session across a return within 30 s (the consumer of requests restarted)', async () => {
            await make()
            const own = sessionOf(await open(DEV))
            harness.instance.left()
            harness.instance.assigned([0])

            await harness.readDb()

            expect(harness.state.current.session).toMatchObject({ id: own.id })
            expect(harness.dbRequests(CLOSE)).toEqual([])
        })

    })

    describe('the read of the machine during a session', () => {

        beforeEach(() => make({ settings: { sessionStartReadMs: 150, machineReadMs: 5000 } }))

        it('reads nothing without a session, also when connected', () => {
            harness.connect()

            expect(harness.second()).toBe(false)
            expect(harness.tool.requests).toEqual([])
        })

        it('reads once when a session opens while connected, before the reply; the facts are in the state', async () => {
            harness.connect()
            harness.tool.answer = (name) => name === 'ShowStatus' ? toolSuccess({ facts: svtWpAgentNextToolFacts() }) : undefined

            await open(DEV)

            expect(harness.tool.requests).toEqual([expect.objectContaining({ command: 'ShowStatus', params: {} })])
            expect(harness.state.current.facts).toMatchObject({ after: 'ShowStatus', z: 9800 })
        })

        it('answers after 5 s at most when that read hangs; the facts come into the state when they arrive', async () => {
            harness.connect()

            const started = Date.now()
            const session = sessionOf(await open(DEV))
            expect(Date.now() - started).toBeGreaterThanOrEqual(140)
            expect(Date.now() - started).toBeLessThan(1000)
            expect(session.userId).toBe(DEV)
            expect(harness.state.current.facts).toBeNull()

            harness.tool.waiting[0].reply(toolSuccess({ facts: svtWpAgentNextToolFacts() }))
            await harness.flush()
            expect(harness.state.current.facts).toMatchObject({ after: 'ShowStatus' })
        })

        it('does not read when not connected; a failed read fails nothing', async () => {
            expect(sessionOf(await open(DEV)).userId).toBe(DEV)
            expect(harness.tool.requests).toEqual([])

            harness.connect()
            harness.tool.answer = () => toolError(503, 'The machine at 192.0.2.10:35555 is not reachable')
            expect(sessionOf(await takeOver(EXPERT)).userId).toBe(EXPERT)
            expect(harness.tool.commands).toEqual(['ShowStatus'])
        })

        it('reads when the copy is older than the period, not while it is fresh, and not while an operation runs', async () => {
            sessionOf(await open(DEV))
            harness.connect()
            vi.useFakeTimers({ toFake: ['Date'] })
            const start = Date.now()
            harness.tool.answer = (name) => name === 'ShowStatus' ? toolSuccess({ facts: svtWpAgentNextToolFacts() }) : undefined

            // No copy yet: a read at once.
            expect(harness.second()).toBe(true)
            await harness.flush()
            expect(harness.state.current.facts?.readAt).toBe(new Date(start).toISOString())

            // Fresh: nothing; one period later: a read again.
            vi.setSystemTime(start + 4999)
            expect(harness.second()).toBe(false)
            vi.setSystemTime(start + 5000)
            expect(harness.second()).toBe(true)
            await harness.flush()
            expect(harness.state.current.facts?.readAt).toBe(new Date(start + 5000).toISOString())

            // A command runs: no read, also when the copy is old; after it, a read.
            vi.setSystemTime(start + 20_000)
            harness.tool.answer = () => undefined
            const running = command('MoveChuckWide')
            await harness.flush()
            expect(harness.second()).toBe(false)
            harness.tool.waiting.at(-1)!.reply(toolSuccess({ message: 'Moved' }))
            await running
            expect(harness.second()).toBe(true)
        })

        it('tries a read that failed again after the period, not every second', async () => {
            sessionOf(await open(DEV))
            harness.connect()
            const now = Date.now()
            const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
            expect(harness.second()).toBe(true)
            harness.tool.waiting[0].reply({ status: 'Error', error: { code: 500, message: 'SENTIO said no' } })
            await harness.flush()

            clock.mockReturnValue(now + 1000)
            expect(harness.second()).toBe(false)
            clock.mockReturnValue(now + 5000)
            expect(harness.second()).toBe(true)
        })

        it('lets a command that arrives during the read wait behind it, and runs it (not refused)', async () => {
            sessionOf(await open(DEV))
            harness.connect()
            expect(harness.second()).toBe(true)

            const replying = command('MoveChuckWide')
            await sleep(20)
            expect(harness.tool.commands).toEqual(['ShowStatus'])
            harness.tool.answer = () => toolSuccess({ message: 'Moved' })
            harness.tool.waiting[0].reply(toolSuccess({ facts: svtWpAgentNextToolFacts() }))

            expect((await replying).status).toBe('Success')
            expect(harness.tool.commands).toEqual(['ShowStatus', 'MoveChuckWide'])
        })

        it('takes the place of the check of the connection while a session is open', async () => {
            sessionOf(await open(DEV))
            harness.connect()

            harness.tick()
            expect(harness.tool.requests).toEqual([])
            expect(harness.second()).toBe(true)
            expect(harness.tool.requests[0].params).toEqual({})
            harness.tool.waiting[0].reply(toolSuccess({ facts: svtWpAgentNextToolFacts() }))
            await harness.flush()
        })

    })

    describe('the header passed on', () => {

        it('carries the sender for the session writes, and none for the periodic read and the reads of users', async () => {
            await make()
            sessionOf(await open(DEV))
            sessionOf(await takeOver(EXPERT))
            sessionOf(await close(EXPERT))
            await harness.readDb()

            expect(harness.dbRequests()).toEqual([
                { type: READ, userId: undefined },
                { type: 'GetAllUsers', userId: undefined },
                { type: OPEN, userId: DEV },
                { type: READ, userId: undefined },
                { type: 'GetAllUsers', userId: undefined },
                { type: OPEN, userId: EXPERT },
                { type: READ, userId: undefined },
                { type: CLOSE, userId: EXPERT },
                { type: READ, userId: undefined },
            ])
        })

    })

})
