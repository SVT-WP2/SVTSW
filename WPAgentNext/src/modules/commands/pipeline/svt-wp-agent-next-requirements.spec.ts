// @vitest-environment node
import { Logger } from '@nestjs/common'
import { EpicUserRole, EpicWpAgentReplyStatus, EpicWpAgentRequirement } from 'svt-ts-types'
import { EpicKafkaReplyStatus } from 'svt-ts-types/kafka'

import { dbReply, fakeUser } from '../../db/testing'
import { SvtWpAgentNextRequestError } from '../../dispatch'
import describe_ from '../../mock/data/wptool-describe.json'

import { SvtWpAgentNextCheckInput } from './svt-wp-agent-next-requirements.service'
import { svtWpAgentNextPipelineCommandList, SvtWpAgentNextPipelineHarness } from './testing'


const { MACHINE } = SvtWpAgentNextPipelineHarness
const R = EpicWpAgentRequirement
const R_NOT_CONNECTED = 'Not connected to the machine: run Initialize first'

function input(changes: Partial<SvtWpAgentNextCheckInput> = {}): SvtWpAgentNextCheckInput {
    return {
        type: 'ExecuteCommand',
        what: 'MoveChuckWide',
        command: null,
        level: EpicUserRole.User,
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

    it('enforces user, toolRunning, idle, machineRecord and connected; the others pass', async () => {
        expect(harness.requirements.enforced).toEqual([R.User, R.ToolRunning, R.Idle, R.MachineRecord, R.Connected])

        await expect(outcome(harness.requirements.check(input(), [R.Role, R.Session, R.NoOldAgent, R.WaferLoaded, R.Aligned])))
            .resolves.toBe('passed')
    })

    it('says once at the start which keys are not enforced yet', () => {
        const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
        try {
            harness.requirements.onApplicationBootstrap()
            expect(warn).toHaveBeenCalledWith(
                'Not enforced yet (they pass): role, session, noOldAgent, waferLoaded, aligned; a request without svt_userId runs with '
                + 'no user',
            )
        }
        finally {
            warn.mockRestore()
        }
    })

    describe('user', () => {

        const check = (userId: string | null | undefined) => harness.requirements.check(
            input({ context: { userId, correlationId: null, receivedAt: new Date() } }),
            [R.User],
        )

        /** The reads of users that the fake DB agent got. */
        const userReads = () => harness.db.requests.filter(({ type }) => type === 'GetAllUsers')

        afterEach(() => vi.restoreAllMocks())

        it('lets a request without the header pass with no user, and reads nothing', async () => {
            await expect(check(undefined)).resolves.toMatchObject({ userId: null, user: null })
            expect(harness.db.requests).toEqual([])
        })

        it('refuses a header that is no user id (401), and reads nothing', async () => {
            for (const header of [null, '', '0', '-3', '12.5', '012', 'ada', '2147483648']) {
                await expect(outcome(check(header))).resolves.toEqual({
                    status: EpicWpAgentReplyStatus.Unauthorized,
                    message: 'The header svt_userId must be a positive integer',
                })
            }
            expect(harness.db.requests).toEqual([])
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
        const errorReply = { status: 'error', message: 'Internal server error' }
        harness.db.answer(type, () => Promise.reject(errorReply as unknown as Error))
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
            message: 'Not connected to the machine: run Initialize first',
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

        await expect(outcome(harness.requirements.check(input({ what: 'Initialize' }), [R.Idle, R.MachineRecord])))
            .resolves.toMatchObject({ status: EpicWpAgentReplyStatus.NotFound })

        expect(harness.slot.held).toBe(false)
        expect(harness.state.current.unmet).not.toContain(R.Idle)
    })

    it('waits for nothing between the checks that need no await: none of them gives a promise', () => {
        harness.connect()

        const running = harness.requirements.check(
            input({ context: { userId: undefined, correlationId: null, receivedAt: new Date() } }),
            [R.User, R.Session, R.ToolRunning, R.Idle, R.Connected],
        )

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
