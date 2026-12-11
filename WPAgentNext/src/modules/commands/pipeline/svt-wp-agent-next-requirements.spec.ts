// @vitest-environment node
import { Logger } from '@nestjs/common'
import { EPIC_WP_AGENT_FUNCTIONS, SvtUserRole, EpicWpAgentReplyStatus, EpicWpAgentRequirement } from 'svt-ts-types'
import { EpicKafkaReplyStatus } from 'svt-ts-types/kafka'

import { buildSvtWpAgentNextCommandList, readSvtWpAgentNextToolDescribe, SVT_WP_AGENT_NEXT_MESSAGE_LEVELS } from '..'
import { dbReply, fakeUser } from '../../db/testing'
import { SvtWpAgentNextRequestError } from '../../dispatch'
import describe_ from '../../mock/data/wptool-describe.json'
import { SvtWpAgentNextOldAgentGuard } from '../../old-agent'
import { SvtWpAgentNextToolProcess } from '../../tool'

import { SvtWpAgentNextCheckInput, SvtWpAgentNextRequirements } from './svt-wp-agent-next-requirements.service'
import { svtWpAgentNextPipelineCommandList, SvtWpAgentNextPipelineHarness } from './testing'


const { MACHINE } = SvtWpAgentNextPipelineHarness
const R = EpicWpAgentRequirement
const R_NOT_CONNECTED = 'Not connected to the machine: connect first (Connect)'

function input(changes: Partial<SvtWpAgentNextCheckInput> = {}): SvtWpAgentNextCheckInput {
    return {
        type: 'ExecuteCommand',
        what: 'MoveChuckWide',
        command: null,
        level: SvtUserRole.User,
        sessionId: null,
        context: { userId: '12', correlationId: null, receivedAt: new Date() },
        ...changes,
    }
}

/** The refusal of a check run, as `{ status, message }`, or `passed`. */
async function outcome(promise: Promise<unknown>): Promise<{ status: string; message: string } | 'passed'> {
    try {
        await promise
        return 'passed'
    }
    catch (error) {
        if (error instanceof SvtWpAgentNextRequestError) {
            return { status: error.status, message: error.message }
        }
        throw error
    }
}

describe('SvtWpAgentNextRequirements', () => {

    let harness: SvtWpAgentNextPipelineHarness

    beforeAll(() => Logger.overrideLogger(false))
    afterAll(() => Logger.overrideLogger(['error', 'warn', 'log']))

    beforeEach(() => {
        harness = new SvtWpAgentNextPipelineHarness(svtWpAgentNextPipelineCommandList(describe_))
    })

    describe('every key has a check (#433)', () => {

        /** The checks of the agent without the guard of the old WPAgent: what this service registers itself. */
        function own(): SvtWpAgentNextRequirements {
            const tool = harness.tool as unknown as SvtWpAgentNextToolProcess
            return new SvtWpAgentNextRequirements(harness.configService, harness.state, harness.slot, harness.reader, tool, harness.users)
        }

        it('registers every key itself but noOldAgent, which the guard of the old WPAgent registers (#431)', () => {
            expect(own().enforced).toEqual(Object.values(R).filter((key) => key !== R.NoOldAgent))
            expect(own().missing).toEqual([R.NoOldAgent])
        })

        it('with the guard, every key of every requires list has a check: the commands, the functions, the messages', () => {
            const requirements = own()
            const heartbeats = {
                topic: 'missing' as const,
                listeningSince: null,
                start: vi.fn(),
                stop: vi.fn(() => Promise.resolve()),
                onHeartbeat: () => () => undefined,
            }
            new SvtWpAgentNextOldAgentGuard(harness.configService, harness.state, requirements, harness.instance, heartbeats).onModuleInit()
            const list = buildSvtWpAgentNextCommandList(readSvtWpAgentNextToolDescribe(describe_))
            const messages = [[R.User, R.Role], [R.User, R.Role, R.Idle], [R.User, R.Role, R.Session, R.Idle]]
            const functions = EPIC_WP_AGENT_FUNCTIONS.flatMap(({ requires }) => requires)
            const keys = new Set([...list.commands.flatMap(({ requires }) => requires), ...functions, ...messages.flat()])

            expect([...keys].filter((key) => !requirements.enforced.includes(key))).toEqual([])
            expect(requirements.missing).toEqual([])
            // The 32 commands of describe without the tool's three, with the agent's RestartTool (#464).
            expect(list.commands).toHaveLength(30)
            // `machineRecord` is the function Connect's since Initialize left the list (#464).
            expect(list.commands.filter(({ requires }) => requires.includes(R.MachineRecord))).toEqual([])
            expect(keys).toContain(R.MachineRecord)
        })

        it('never passes a key without a check: the request is an error of the agent (500), and the slot is free again', async () => {
            const requirements = own()

            await expect(requirements.check(input(), [R.Idle, R.NoOldAgent])).rejects.toThrow('The requirement noOldAgent of MoveChuckWide '
                + 'has no check')
            expect(harness.slot.held).toBe(false)
        })

        it('says at the start, as an error, which keys have no check; nothing when every key has one', () => {
            const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
            try {
                harness.requirements.onApplicationBootstrap()
                expect(error).not.toHaveBeenCalled()
                own().onApplicationBootstrap()
                expect(error).toHaveBeenCalledWith(
                    'These requirements have no check, so every request that needs one is refused: noOldAgent',
                )
            }
            finally {
                error.mockRestore()
            }
        })

    })

    describe('user', () => {

        const check = (userId: string | null | undefined) => harness.requirements.check(
            input({ context: { userId, correlationId: null, receivedAt: new Date() } }),
            [R.User],
        )

        /** The reads of users that the fake DB agent got. */
        const userReads = () => harness.db.requests.filter(({ type }) => type === 'GetAllUsers')

        afterEach(() => vi.restoreAllMocks())

        it('refuses a request without the header (401, with the type of the message), and reads nothing', async () => {
            await expect(outcome(check(undefined))).resolves.toEqual({
                status: EpicWpAgentReplyStatus.Unauthorized,
                message: 'ExecuteCommand needs a user: send the header svt_userId',
            })
            await expect(outcome(harness.requirements.check(
                input({ type: 'OpenSession', context: { userId: undefined, correlationId: null, receivedAt: new Date() } }),
                [R.User],
            ))).resolves.toMatchObject({ message: 'OpenSession needs a user: send the header svt_userId' })
            expect(harness.db.requests).toEqual([])
        })

        it('refuses a header that is no user id (401), and reads nothing', async () => {
            for (const header of [null, '', '0', '-1', '-3', '1.5', '12.5', '012', '01', 'abc', 'ada', '2147483648', '99999999999']) {
                await expect(outcome(check(header))).resolves.toEqual({
                    status: EpicWpAgentReplyStatus.Unauthorized,
                    message: 'The header svt_userId must be a positive integer',
                })
            }
            expect(harness.db.requests).toEqual([])
        })

        it('takes the largest user id, 2147483647', async () => {
            harness.db.setUser(fakeUser({ id: 2147483647 }))
            await expect(check('2147483647')).resolves.toMatchObject({ userId: 2147483647 })
        })

        it('reads the user of the header from the DB agent (GetAllUsers by id, no header), and it is the sender', async () => {
            await expect(check('12')).resolves.toMatchObject({ userId: 12, user: fakeUser() })

            expect(userReads()).toEqual([{ type: 'GetAllUsers', data: { filter: { ids: [12] } }, options: {} }])
        })

        it('refuses a user that the DB agent does not have (401), and takes a new user at once', async () => {
            await expect(outcome(check('13'))).resolves.toEqual({
                status: EpicWpAgentReplyStatus.Unauthorized,
                message: 'Unknown user: 13',
            })

            harness.db.setUser(fakeUser({ id: 13, login: 'max.example', name: 'Max Example' }))
            await expect(check('13')).resolves.toMatchObject({ userId: 13 })
        })

        it('keeps a user for 30 s, then reads it again', async () => {
            const now = Date.now()
            const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
            await check('12')
            clock.mockReturnValue(now + 29_000)
            await check('12')
            expect(userReads()).toHaveLength(1)

            clock.mockReturnValue(now + 30_000)
            await check('12')
            expect(userReads()).toHaveLength(2)
        })

        it('while the DB agent does not answer: a user read before counts as it was; one never read is 503', async () => {
            const now = Date.now()
            const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
            await check('12')
            clock.mockReturnValue(now + 60_000)
            harness.db.ready = false

            await expect(check('12')).resolves.toMatchObject({ userId: 12 })
            await expect(outcome(check('14'))).resolves.toEqual({
                status: EpicWpAgentReplyStatus.Unavailable,
                message: 'The DB agent does not answer: the user 14 cannot be checked',
            })

            harness.db.ready = true
            harness.db.answer('GetAllUsers', () => dbReply('GetAllUsersReply', EpicKafkaReplyStatus.BadRequest, null, 'No'))
            await expect(outcome(check('14'))).resolves.toMatchObject({ status: EpicWpAgentReplyStatus.Unavailable })
            await expect(check('12')).resolves.toMatchObject({ userId: 12 })
        })

    })

    describe('role (#432)', () => {

        const ROLES = [SvtUserRole.User, SvtUserRole.Expert, SvtUserRole.Developer, SvtUserRole.Admin]

        it('lets each of the four roles do what its level and the levels below allow, and refuses the rest (403)', async () => {
            for (const [index, role] of ROLES.entries()) {
                harness = new SvtWpAgentNextPipelineHarness(svtWpAgentNextPipelineCommandList(describe_))
                harness.db.setUser(fakeUser({ role }))
                for (const [levelIndex, level] of ROLES.slice(0, 3).entries()) {
                    const result = await outcome(harness.requirements.check(input({ what: 'Something', level }), [R.User, R.Role]))
                    if (index >= levelIndex) {
                        expect(result, `${role} for ${level}`).toBe('passed')
                    }
                    else {
                        expect(result, `${role} for ${level}`).toEqual({
                            status: EpicWpAgentReplyStatus.Forbidden,
                            message: `Something needs the role ${level}; user 12 has the role ${role}: ask a user with the role ${level} `
                                + 'or higher',
                        })
                    }
                }
            }
        })

        it('checks the level of each command of the list: Expert or Developer, none for a User (#464)', async () => {
            const list = svtWpAgentNextPipelineCommandList(describe_).commands
            const levels = new Set(list.map(({ level }) => level))
            expect([...levels].sort()).toEqual([SvtUserRole.Developer, SvtUserRole.Expert].sort())
            for (const role of [SvtUserRole.User, SvtUserRole.Expert]) {
                harness = new SvtWpAgentNextPipelineHarness(svtWpAgentNextPipelineCommandList(describe_))
                harness.db.setUser(fakeUser({ role }))
                for (const command of list) {
                    const checking = harness.requirements.check(
                        input({ what: command.name, command, level: command.level }),
                        [R.User, R.Role],
                    )
                    const refusal = {
                        status: EpicWpAgentReplyStatus.Forbidden,
                        message: `${command.name} needs the role ${command.level}; user 12 has the role ${role}: ask a user with the role `
                            + `${command.level} or higher`,
                    }
                    const passes = role === SvtUserRole.Expert && command.level === SvtUserRole.Expert
                    expect(await outcome(checking), `${role}: ${command.name}`).toEqual(passes ? 'passed' : refusal)
                }
            }
        })

        it('has the levels of the other messages: SetInstalledProbeCard needs User (#464); TakeOverSession User (#459)', () => {
            // TakeOverSession needs Expert for the session of another user: its `levelOf` (the sessions service) decides.
            expect(SVT_WP_AGENT_NEXT_MESSAGE_LEVELS).toEqual({
                OpenSession: SvtUserRole.User,
                CloseSession: SvtUserRole.User,
                TakeOverSession: SvtUserRole.User,
                SetLoadedWafer: SvtUserRole.User,
                SetInstalledProbeCard: SvtUserRole.User,
            })
        })

        it('takes the level of levelOf when there is one: by the state of that moment, in the text of the refusal (#459)', async () => {
            harness.db.setUser(fakeUser({ role: SvtUserRole.User }))
            const levelOf = vi.fn((state: { session: { userId: number } | null }, userId: number) =>
                state.session && state.session.userId !== userId ? SvtUserRole.Expert : SvtUserRole.User)
            const checking = (changes: Partial<SvtWpAgentNextCheckInput> = {}) =>
                outcome(harness.requirements.check(input({ what: 'TakeOverSession', levelOf, ...changes }), [R.User, R.Role]))

            await expect(checking()).resolves.toBe('passed')
            expect(levelOf).toHaveBeenLastCalledWith(harness.state.current, 12)
            harness.holdSession(13, 89)
            await expect(checking()).resolves.toEqual({
                status: EpicWpAgentReplyStatus.Forbidden,
                message: 'TakeOverSession needs the role Expert; user 12 has the role User: ask a user with the role Expert or higher',
            })
            harness.endSession()
            await expect(checking({ level: SvtUserRole.Admin })).resolves.toBe('passed')
        })

        it('refuses a user who is switched off (403), whatever the role, before the level', async () => {
            harness.db.setUser(fakeUser({ role: SvtUserRole.Admin, isActive: false }))

            await expect(outcome(harness.requirements.check(input({ level: SvtUserRole.User }), [R.User, R.Role]))).resolves.toEqual({
                status: EpicWpAgentReplyStatus.Forbidden,
                message: 'User 12 is switched off',
            })
        })

    })

    describe('session (#432)', () => {

        it('passes for the owner of the open session of the state, and reads nothing for it', async () => {
            await harness.users.find(12)
            const before = harness.db.requests.length

            await expect(outcome(harness.requirements.check(input(), [R.User, R.Session]))).resolves.toBe('passed')
            expect(harness.db.requests).toHaveLength(before)
        })

        it('refuses without an open session (423): take control first', async () => {
            harness.endSession()

            await expect(outcome(harness.requirements.check(input({ what: 'MoveChuckWide' }), [R.User, R.Session]))).resolves.toEqual({
                status: EpicWpAgentReplyStatus.Locked,
                message: 'MoveChuckWide needs a session: take control first (OpenSession)',
            })
        })

        it('answers by the table of #459: the session of the state, the sender, and the sessionId of the request', async () => {
            const since = '2026-12-02T13:54:10.000Z'
            const needsSession = 'MoveChuckWide needs a session: take control first (OpenSession)'
            const max = 2147483647
            const heldBy = (id: number, process: string) => `The machine is held by user ${id} (${process}) since ${since}`
            const notOpen = (id: number, process: string) =>
                `Session ${id} is not the open session: the machine is held by user 12 (${process}) since ${since}`
            const needsId = (process: string) =>
                `${heldBy(12, process)}: a request for that session carries its sessionId. To work by hand, take it over (TakeOverSession)`
            const rows: { session: { userId: number; process: string } | null; sessionId: number | null; expected: string }[] = [
                { session: null, sessionId: null, expected: needsSession },
                { session: null, sessionId: 88, expected: needsSession },
                { session: { userId: 13, process: 'Manual' }, sessionId: null, expected: heldBy(13, 'Manual') },
                { session: { userId: 13, process: 'Measurement 1' }, sessionId: 88, expected: heldBy(13, 'Measurement 1') },
                { session: { userId: 12, process: 'Manual' }, sessionId: null, expected: 'passed' },
                { session: { userId: 12, process: 'Manual' }, sessionId: 88, expected: 'passed' },
                { session: { userId: 12, process: 'Manual' }, sessionId: 89, expected: notOpen(89, 'Manual') },
                { session: { userId: 12, process: 'Measurement 1' }, sessionId: 88, expected: 'passed' },
                { session: { userId: 12, process: 'Measurement 1' }, sessionId: max, expected: notOpen(max, 'Measurement 1') },
                { session: { userId: 12, process: 'Measurement 1' }, sessionId: null, expected: needsId('Measurement 1') },
                // The comparison is exact: `manual` is not `Manual`.
                { session: { userId: 12, process: 'manual' }, sessionId: null, expected: needsId('manual') },
            ]
            harness.db.setUser(fakeUser({ id: 13, login: 'max.example', name: 'Max Example' }))
            for (const { session, sessionId, expected } of rows) {
                if (session) {
                    harness.holdSession(session.userId, 88, session.process)
                }
                else {
                    harness.endSession()
                }
                const result = await outcome(harness.requirements.check(input({ sessionId }), [R.User, R.Session]))
                const label = `${JSON.stringify(session)} with ${String(sessionId)}`
                const refusal = { status: EpicWpAgentReplyStatus.Locked, message: expected }
                expect(result, label).toEqual(expected === 'passed' ? 'passed' : refusal)
            }
        })

        it('refuses while another user holds the machine (423), with the owner\'s name, or its id while the name is unknown', async () => {
            harness.db.setUser(fakeUser({ id: 13, login: 'max.example', name: 'Max Example' }))
            harness.state.update({
                session: { id: 7, userId: 13, userName: 'Max Example', process: 'Probing', openedAt: '2026-12-02T13:54:10.000Z' },
            })

            await expect(outcome(harness.requirements.check(input(), [R.User, R.Session]))).resolves.toEqual({
                status: EpicWpAgentReplyStatus.Locked,
                message: 'The machine is held by Max Example (Probing) since 2026-12-02T13:54:10.000Z',
            })

            harness.state.update({ session: { ...harness.state.current.session!, userName: null } })
            await expect(outcome(harness.requirements.check(input(), [R.User, R.Session]))).resolves.toMatchObject({
                message: 'The machine is held by user 13 (Probing) since 2026-12-02T13:54:10.000Z',
            })
        })

    })

    it('runs the checks of a command in their order: 401 before 403 before 423 before 503 before 409', async () => {
        const requires = [R.User, R.Role, R.Session, R.ToolRunning, R.Idle]
        const run = (userId: string | undefined) => outcome(harness.requirements.check(
            input({
                what: 'MoveChuckWide',
                level: SvtUserRole.Developer,
                context: { userId, correlationId: null, receivedAt: new Date() },
            }),
            requires,
        ))
        // At first everything fails: the user 14 is below the level, the user 13 does not own the session, the tool does
        // not run, and the slot is held.
        harness.db.setUser(fakeUser({ id: 13, login: 'max.example', name: 'Max Example' }))
        harness.db.setUser(fakeUser({ id: 14, login: 'eve.example', name: 'Eve Example', role: SvtUserRole.User }))
        harness.tool.running = false
        const held = harness.slot.take('RunPTPA')

        await expect(run(undefined)).resolves.toMatchObject({ status: EpicWpAgentReplyStatus.Unauthorized })
        await expect(run('14')).resolves.toMatchObject({ status: EpicWpAgentReplyStatus.Forbidden })
        await expect(run('13')).resolves.toMatchObject({ status: EpicWpAgentReplyStatus.Locked })
        await expect(run('12')).resolves.toMatchObject({ status: EpicWpAgentReplyStatus.Unavailable })
        harness.tool.running = true
        await expect(run('12')).resolves.toMatchObject({ status: EpicWpAgentReplyStatus.Conflict })
        harness.slot.free(held)
        await expect(run('12')).resolves.toBe('passed')
        harness.slot.free(harness.slot.holder)
    })

    it('toolRunning: 503 while the tool does not run, with its last exit when there is one', async () => {
        harness.tool.running = false

        await expect(outcome(harness.requirements.check(input(), [R.ToolRunning]))).resolves.toEqual({
            status: EpicWpAgentReplyStatus.Unavailable,
            message: 'The tool is not running',
        })

        harness.state.update({
            tool: {
                ...harness.state.current.tool,
                running: false,
                lastExit: { code: null, signal: 'SIGKILL', at: '2026-12-02T07:59:58.000Z' },
            },
        })
        await expect(outcome(harness.requirements.check(input(), [R.ToolRunning]))).resolves.toEqual({
            status: EpicWpAgentReplyStatus.Unavailable,
            message: 'The tool is not running (it ended: signal SIGKILL at 2026-12-02T07:59:58.000Z): wait until it runs again',
        })
    })

    it('idle: takes the slot in one step; a second request gets 409 with what runs and since when', async () => {
        const checked = await harness.requirements.check(input({ what: 'RunPTPA' }), [R.Idle])

        expect(checked.slot).toEqual({ what: 'RunPTPA', since: expect.any(String) as string })
        expect(harness.slot.holder).toBe(checked.slot)
        expect(harness.state.current.unmet).toContain(R.Idle)
        await expect(outcome(harness.requirements.check(input(), [R.Idle]))).resolves.toEqual({
            status: EpicWpAgentReplyStatus.Conflict,
            message: `RunPTPA is running since ${checked.slot?.since ?? ''}: wait for it to end`,
        })

        harness.slot.free(checked.slot)
        expect(harness.state.current.unmet).not.toContain(R.Idle)
    })

    it('machineRecord: reads the DB now, and keeps the record for the run', async () => {
        harness.setRecord('  192.0.2.20  ', 35556)

        const checked = await harness.requirements.check(input(), [R.MachineRecord])

        expect(checked.record).toEqual({ id: 1, address: '  192.0.2.20  ', port: 35556 })
        expect(harness.db.requests.map(({ type }) => type)).toEqual(['GetWpMachineOperatingData'])
        expect(harness.state.current.machine).toEqual({ id: 1, address: '  192.0.2.20  ', port: 35556 })
        expect(harness.state.dbEverRead).toBe(true)
    })

    it('machineRecord: 404 without a record, 503 when the DB agent does not answer, 409 for a record without an address', async () => {
        const check = () => outcome(harness.requirements.check(input(), [R.MachineRecord]))

        harness.db.setMachine(MACHINE, null)
        await expect(check()).resolves.toEqual({
            status: EpicWpAgentReplyStatus.NotFound,
            message: 'The DB has no WP machine named WPSIM',
        })

        for (const [hostName, port] of [['  ', 35555], ['', 35555], ['192.0.2.10', 0], ['192.0.2.10', 65536]] as const) {
            harness.setRecord(hostName, port)
            await expect(check()).resolves.toEqual({
                status: EpicWpAgentReplyStatus.Conflict,
                message: 'The record of WPSIM has no address',
            })
        }

        harness.db.ready = false
        await expect(check()).resolves.toEqual({
            status: EpicWpAgentReplyStatus.Unavailable,
            message: 'The DB agent does not answer: The DB client is not ready',
        })
        harness.db.ready = true

        const type = 'GetWpMachineOperatingData'
        // The NestJS client rejects with the error of a reply (a NestJS server's `{ status, message }`): its message.
        const errorReply = { status: 'error', message: 'Internal server error' } as unknown as Error
        harness.db.answer(type, () => Promise.reject(errorReply))
        await expect(check()).resolves.toEqual({
            status: EpicWpAgentReplyStatus.Unavailable,
            message: 'The DB agent does not answer: Internal server error',
        })
        expect(harness.state.current.db).toMatchObject({ ok: false, lastError: 'Internal server error' })

        const twoMachines = 'Wafer probe machine \'WPSIM\' names 2 machines'
        harness.db.answer(type, () => dbReply(`${type}Reply`, EpicKafkaReplyStatus.BadRequest, null, twoMachines))
        await expect(check()).resolves.toEqual({
            status: EpicWpAgentReplyStatus.Unavailable,
            message: 'The DB agent answered BadRequest: Wafer probe machine \'WPSIM\' names 2 machines',
        })

        harness.db.answer(type, () => dbReply(`${type}Reply`, EpicKafkaReplyStatus.Success, { entity: null }))
        await expect(check()).resolves.toEqual({
            status: EpicWpAgentReplyStatus.Unavailable,
            message: 'The DB agent sent data that the agent cannot read',
        })
        expect(harness.state.current.db).toMatchObject({ ok: false, lastError: 'The DB agent sent data that the agent cannot read' })
    })

    it('connected: 503 while the tool is not connected', async () => {
        await expect(outcome(harness.requirements.check(input(), [R.Connected]))).resolves.toEqual({
            status: EpicWpAgentReplyStatus.Unavailable,
            message: 'Not connected to the machine: connect first (Connect)',
        })

        harness.connect()
        await expect(outcome(harness.requirements.check(input(), [R.Connected]))).resolves.toBe('passed')
    })

    it('runs the checks in the order of requires: the first that fails is the reply', async () => {
        harness.tool.running = false
        const held = harness.slot.take('RunPTPA')

        // toolRunning comes before idle, idle before connected.
        await expect(outcome(harness.requirements.check(input(), [R.User, R.ToolRunning, R.Idle, R.Connected])))
            .resolves.toMatchObject({ status: EpicWpAgentReplyStatus.Unavailable, message: 'The tool is not running' })
        harness.tool.running = true
        await expect(outcome(harness.requirements.check(input(), [R.User, R.ToolRunning, R.Idle, R.Connected])))
            .resolves.toMatchObject({ status: EpicWpAgentReplyStatus.Conflict })
        harness.slot.free(held)
        await expect(outcome(harness.requirements.check(input(), [R.User, R.ToolRunning, R.Idle, R.Connected])))
            .resolves.toMatchObject({ status: EpicWpAgentReplyStatus.Unavailable, message: R_NOT_CONNECTED })
        // user comes first of all.
        harness.tool.running = false
        await expect(outcome(harness.requirements.check(
            input({ context: { userId: 'ada', correlationId: null, receivedAt: new Date() } }),
            [R.User, R.ToolRunning],
        ))).resolves.toMatchObject({ status: EpicWpAgentReplyStatus.Unauthorized })
    })

    it('frees the slot when a check after idle fails, so that the next request gets it', async () => {
        harness.db.setMachine(MACHINE, null)

        await expect(outcome(harness.requirements.check(input({ what: 'Connect' }), [R.Idle, R.MachineRecord])))
            .resolves.toMatchObject({ status: EpicWpAgentReplyStatus.NotFound })

        expect(harness.slot.held).toBe(false)
        expect(harness.state.current.unmet).not.toContain(R.Idle)
    })

    it('waits for nothing between the checks that need no await: none of them gives a promise', () => {
        harness.connect()

        const running = harness.requirements.check(input(), [R.ToolRunning, R.Idle, R.Connected])

        // The slot is taken before the caller gets back control: nothing could come in between.
        expect(harness.slot.held).toBe(true)
        return expect(running).resolves.toMatchObject({ userId: null })
    })

    it('waits for the read of the user, which comes before session, toolRunning and idle', async () => {
        harness.connect()

        const running = harness.requirements.check(input(), [R.User, R.Session, R.ToolRunning, R.Idle, R.Connected])

        expect(harness.slot.held).toBe(false)
        await expect(running).resolves.toMatchObject({ userId: 12 })
        expect(harness.slot.held).toBe(true)
    })

    it('lets a later ticket replace a check', async () => {
        harness.requirements.register(R.Session, () => new SvtWpAgentNextRequestError(EpicWpAgentReplyStatus.Locked, 'held'))

        await expect(outcome(harness.requirements.check(input(), [R.Session]))).resolves.toEqual({ status: 'Locked', message: 'held' })
        expect(harness.requirements.enforced).toContain(R.Session)
    })

})
