// @vitest-environment node
import { SvtWpAgentNextReply } from '../dispatch'

import { SvtWpAgentNextMockHarness, SvtWpAgentNextMockHarnessUsers } from './testing'


const USERS: SvtWpAgentNextMockHarnessUsers = {
    2: { name: 'Developer Example', role: 'Developer' },
    3: { name: 'Expert Example', role: 'Expert' },
    4: { name: 'User Example', role: 'User' },
}
const DEVELOPER = 2
const EXPERT = 3
const USER = 4
const MACHINE = SvtWpAgentNextMockHarness.MACHINE
const REMOTE_MODE = 'SENTIO may be left in remote mode: connect again, or give it back on its own screen.'

function ok<T = Record<string, unknown>>(reply: SvtWpAgentNextReply): T {
    expect(reply.error).toEqual({ code: 0, message: '' })
    return reply.data as T
}

function refused(reply: SvtWpAgentNextReply, status: string, message: string | RegExp): void {
    expect(reply.status).toBe(status)
    if (typeof message === 'string') {
        expect(reply.error.message).toBe(message)
    }
    else {
        expect(reply.error.message).toMatch(message)
    }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const until = async (condition: () => boolean, ms = 2000): Promise<void> => {
    const deadline = Date.now() + ms
    while (!condition()) {
        if (Date.now() > deadline) {
            throw new Error('The condition did not come true in time')
        }
        await sleep(5)
    }
}

describe('the test command _Mock and RestartTool', () => {

    let h: SvtWpAgentNextMockHarness

    beforeEach(async () => {
        h = await SvtWpAgentNextMockHarness.start({ users: USERS })
    })

    afterEach(async () => {
        expect(h.problems).toEqual([])
        await h.close()
    })

    async function connected(user = DEVELOPER): Promise<void> {
        ok(await h.send('OpenSession', {}, user))
        ok(await h.send('Connect', {}, user))
    }

    function mock(params: Record<string, unknown>, user = USER): Promise<SvtWpAgentNextReply> {
        return h.command('_Mock', user, params)
    }

    it('needs a user with any role and nothing else, and refuses an action it does not know', async () => {
        refused(
            await h.command('_Mock', undefined, { action: 'restore' }),
            'Unauthorized',
            'ExecuteCommand needs a user: send the header svt_userId',
        )
        refused(
            await mock({ action: 'explode' }),
            'BadRequest',
            /^Invalid value for 'action': explode \(allowed: dropConnection, toolCrash, /,
        )
        refused(await mock({}), 'BadRequest', 'Missing required parameter \'action\' for _Mock')
        refused(
            await mock({ action: 'failNext', code: 418 }),
            'BadRequest',
            'Invalid value for \'code\': 418 (allowed: 400, 404, 409, 500, 503)',
        )
        refused(
            await mock({ action: 'hangNext', seconds: 3601 }),
            'BadRequest',
            'Invalid value for \'seconds\': 3601 is above the maximum 3600',
        )
        expect(ok<{ result: unknown; warnings: string[] }>(await mock({ action: 'restore' }))).toMatchObject({
            command: '_Mock',
            result: { message: 'The machine is reachable, no old WPAgent runs, the DB agent answers, and nothing is pending' },
            warnings: [],
        })
        expect(h.state.lastResult).toBeNull()
    })

    it('dropConnection: the machine is lost, Connect answers 503 until restore', async () => {
        await connected()
        ok(await mock({ action: 'dropConnection' }))
        expect(h.state.connection).toEqual({
            connected: false,
            address: null,
            port: null,
            since: null,
            addressChanged: false,
            lastError: 'The connection to the machine was lost',
        })
        refused(await h.command('MoveChuckWide', DEVELOPER), 'Unavailable', 'Not connected to the machine: connect first (Connect)')
        refused(await h.send('Connect', {}, DEVELOPER), 'Unavailable', 'The machine at 192.0.2.10:35555 is not reachable')
        expect(h.state.connection.lastError).toBe('The machine at 192.0.2.10:35555 is not reachable')
        ok(await mock({ action: 'restore' }))
        ok(await h.send('Connect', {}, DEVELOPER))
        expect(h.state.connection).toMatchObject({ connected: true, lastError: null })
    })

    it('toolCrash: the tool ends, a command in flight gets the 503 of #430, and the tool runs again after 3 s, not connected', async () => {
        await connected()
        ok(await mock({ action: 'hangNext', seconds: 5 }))
        const running = h.command('MoveChuckWide', DEVELOPER)
        await until(() => h.state.operation !== null)
        ok(await mock({ action: 'toolCrash' }))
        refused(await running, 'Unavailable',
            'The tool ended during MoveChuckWide: the machine may have carried it out. Read the state (GetState) before you send it '
            + 'again.')
        expect(h.state).toMatchObject({
            tool: { running: false, restarts: 0, lastExit: { code: null, signal: 'SIGKILL', at: expect.any(String) as string } },
            connection: {
                connected: false,
                lastError: 'The tool ended while connected (signal SIGKILL): SENTIO may be left in remote mode. Connect again, or give it '
                    + 'back on its own screen.',
            },
            operation: null,
            lastResult: { command: 'MoveChuckWide', status: 'Unavailable', code: 503 },
        })
        expect(h.state.unmet).toEqual(['toolRunning', 'connected', 'waferLoaded', 'aligned'])
        refused(
            await h.command('ShowStatus', DEVELOPER),
            'Unavailable',
            /^The tool is not running \(it ended: signal SIGKILL at \S+\): wait until it runs again$/,
        )
        refused(await mock({ action: 'toolCrash' }), 'Conflict', 'The tool is not running: it starts again by itself')
        // 3 s times the speed of the harness (0.01).
        await until(() => h.state.tool.running)
        expect(h.state.tool.restarts).toBe(1)
        expect(h.state.connection.connected).toBe(false)
        ok(await h.send('Connect', {}, DEVELOPER))
    })

    it('toolCrash of a tool that was not connected says only that it ended', async () => {
        ok(await mock({ action: 'toolCrash' }))
        expect(h.state.connection.lastError).toBe('The tool ended (signal SIGKILL)')
    })

    it('keeps the warning about remote mode through a second end and a RestartTool, until a new connection', async () => {
        await connected()
        ok(await mock({ action: 'toolCrash' }))
        const warning = 'The tool ended while connected (signal SIGKILL): SENTIO may be left in remote mode. Connect again, or give it '
            + 'back on its own screen.'
        expect(h.state.connection.lastError).toBe(warning)
        await until(() => h.state.tool.running)

        // A second end, while not connected.
        ok(await mock({ action: 'toolCrash' }))
        expect(h.state.tool).toMatchObject({ running: false, restarts: 1 })
        expect(h.state.connection.lastError).toBe(warning)
        await until(() => h.state.tool.running)
        ok(await h.command('RestartTool', DEVELOPER))
        expect(h.state.tool).toMatchObject({ running: true, restarts: 3, lastExit: { signal: 'SIGTERM' } })
        expect(h.state.connection.lastError).toBe(warning)

        // A failed Connect keeps it too (#430): its reply says why it failed.
        ok(await mock({ action: 'dropConnection' }))
        refused(await h.send('Connect', {}, DEVELOPER), 'Unavailable', 'The machine at 192.0.2.10:35555 is not reachable')
        expect(h.state.connection.lastError).toBe(warning)
        ok(await mock({ action: 'restore' }))
        // So does Disconnect while not connected (the tool answers `Not connected`): it is no new connection.
        ok(await h.send('Disconnect', {}, DEVELOPER))
        expect(h.state.connection.lastError).toBe(warning)

        // A new connection clears it; an end after Disconnect says only that the tool ended.
        ok(await h.send('Connect', {}, DEVELOPER))
        expect(h.state.connection).toMatchObject({ connected: true, lastError: null })
        ok(await h.send('Disconnect', {}, DEVELOPER))
        ok(await mock({ action: 'toolCrash' }))
        expect(h.state.connection.lastError).toBe('The tool ended (signal SIGKILL)')
    })

    it('failNext: the next tool command fails with the code and the message, and the agent reads the facts after it', async () => {
        await connected()
        ok(await mock({ action: 'failNext', code: 503, message: 'SENTIO did not answer' }))
        refused(await h.command('MoveChuckWide', DEVELOPER), 'Unavailable', 'SENTIO did not answer')
        expect(h.state.lastResult).toMatchObject(
            { command: 'MoveChuckWide', status: 'Unavailable', code: 503, message: 'SENTIO did not answer' },
        )
        // The read of the agent's own after a 409, 500 or 503 of a command that needs the connection.
        await until(() => h.state.facts?.after === 'ShowStatus')
        ok(await h.command('MoveChuckWide', DEVELOPER))
        for (const [code, status] of [[400, 'BadRequest'], [404, 'NotFound'], [409, 'Conflict'], [500, 'UnexpectedError']] as const) {
            ok(await mock({ action: 'failNext', code }))
            refused(await h.command('ShowStatus', DEVELOPER), status, 'The mock failed this command on purpose')
        }
    })

    it('hangNext: the next tool command waits, which shows as a command that runs', async () => {
        await connected()
        ok(await mock({ action: 'hangNext', seconds: 0.3 }))
        const started = Date.now()
        const running = h.command('MoveChuckOffAxis', DEVELOPER)
        await until(() => h.state.operation !== null)
        refused(await h.command('ShowStatus', DEVELOPER), 'Conflict', /^MoveChuckOffAxis is running since /)
        ok(await running)
        expect(Date.now() - started).toBeGreaterThanOrEqual(290)
    })

    it('oldAgent: on refuses Connect and the commands that change the machine with the text of #431; off lets them run', async () => {
        await connected()
        ok(await mock({ action: 'oldAgent' }))
        expect(h.state.oldAgent).toEqual({ active: true, seenAt: expect.any(String) as string })
        refused(
            await h.send('Connect', { force: true }, DEVELOPER),
            'Conflict',
            `An old WPAgent listener runs for ${MACHINE} (heartbeat 0 s ago): stop it first`,
        )
        refused(await h.command('MoveChuckWide', DEVELOPER), 'Conflict', /^An old WPAgent listener runs for/)
        ok(await h.command('ShowStatus', DEVELOPER))
        ok(await mock({ action: 'oldAgent', on: false }))
        expect(h.state.oldAgent.active).toBe(false)
        expect(h.state.oldAgent.seenAt).not.toBeNull()
        ok(await h.command('MoveChuckWide', DEVELOPER))
    })

    it('dbDown: db.ok false; sessions, setup, Connect and an unchecked user answer 503; a session that runs keeps working', async () => {
        await connected()
        ok(await mock({ action: 'dbDown', on: true }))
        expect(h.state.db).toEqual(
            { ok: false, lastError: 'The DB agent did not answer within 5000 ms', checkedAt: expect.any(String) as string },
        )
        const noAnswer = 'The DB agent does not answer: The DB agent did not answer within 5000 ms'
        refused(await h.send('Connect', { force: true }, DEVELOPER), 'Unavailable', noAnswer)
        refused(await h.send('SetLoadedWafer', { waferId: 1, orientation: 'West' }, DEVELOPER), 'Unavailable', noAnswer)
        refused(await h.send('CloseSession', {}, DEVELOPER), 'Unavailable', noAnswer)
        refused(await h.send('OpenSession', {}, EXPERT), 'Unavailable', 'The DB agent does not answer: the user 3 cannot be checked')
        ok(await h.command('MoveChuckWide', DEVELOPER))
        ok(await mock({ action: 'dbDown', on: false }))
        expect(h.state.db).toMatchObject({ ok: true, lastError: null })
        refused(await h.send('OpenSession', {}, EXPERT), 'Locked', /^The machine is held by Developer Example/)
    })

    it('dbDown: OpenSession of a free machine answers 503', async () => {
        ok(await h.command('ShowStatus', DEVELOPER))
        ok(await mock({ action: 'dbDown' }))
        refused(
            await h.send('OpenSession', {}, DEVELOPER),
            'Unavailable',
            'The DB agent does not answer: The DB agent did not answer within 5000 ms',
        )
    })

    it('setAddress: the record changes, addressChanged turns true while connected, and the next Connect uses it', async () => {
        await connected()
        ok(await mock({ action: 'setAddress', address: '192.0.2.11' }))
        expect(h.state.machine).toEqual({ id: 9001, address: '192.0.2.11', port: 35555 })
        expect(h.state.connection).toMatchObject({ connected: true, address: '192.0.2.10', addressChanged: true })
        ok(await h.send('Connect', { force: true }, DEVELOPER))
        expect(h.state.connection).toMatchObject({ address: '192.0.2.11', port: 35555, addressChanged: false })
        ok(await mock({ action: 'setAddress', address: ' 192.0.2.11 ', port: 35556 }))
        expect(h.state.connection.addressChanged).toBe(true)
        ok(await mock({ action: 'setAddress', port: 35555 }))
        // Spaces around the host name are no change.
        expect(h.state.connection.addressChanged).toBe(false)
        ok(await mock({ action: 'setAddress', address: '' }))
        refused(await h.send('Connect', {}, DEVELOPER), 'Conflict', `The record of ${MACHINE} has no address`)
        refused(await mock({ action: 'setAddress' }), 'BadRequest', 'setAddress needs address or port')
    })

    it('restore: ends dropConnection, oldAgent and dbDown, and clears a pending failNext and hangNext', async () => {
        await connected()
        ok(await mock({ action: 'oldAgent' }))
        ok(await mock({ action: 'dbDown' }))
        ok(await mock({ action: 'failNext' }))
        ok(await mock({ action: 'hangNext', seconds: 60 }))
        ok(await mock({ action: 'dropConnection' }))
        ok(await mock({ action: 'restore' }))
        expect(h.state.oldAgent.active).toBe(false)
        expect(h.state.db.ok).toBe(true)
        ok(await h.send('Connect', {}, DEVELOPER))
        ok(await h.command('MoveChuckWide', DEVELOPER))
    })

    it('RestartTool: ends a command that hangs with its own 503, starts the tool again, and warns when it was connected', async () => {
        await connected()
        ok(await mock({ action: 'hangNext', seconds: 60 }))
        const running = h.command('MoveChuckWide', DEVELOPER)
        await until(() => h.state.operation !== null)
        refused(await h.command('RestartTool', USER), 'Forbidden',
            'RestartTool needs the role Developer; user 4 has the role User: ask a user with the role Developer or higher')
        // A wrong parameter is the 400 of the parameter check, and the tool keeps running.
        refused(await h.command('RestartTool', DEVELOPER, { force: true }), 'BadRequest', 'Unknown parameter \'force\' for RestartTool')
        expect(h.state.tool).toMatchObject({ running: true, restarts: 0 })
        expect(h.state.operation).toMatchObject({ command: 'MoveChuckWide' })
        const restarted = ok<{ command: string; result: unknown; warnings: string[] }>(await h.command('RestartTool', DEVELOPER))
        expect(restarted).toMatchObject(
            { command: 'RestartTool', result: { message: 'The tool was restarted', toolVersion: '0.1.0' }, warnings: [REMOTE_MODE] },
        )
        refused(await running, 'Unavailable',
            'The tool was restarted during MoveChuckWide: the machine may have carried it out. Read the state (GetState) before you '
            + 'send it again.')
        expect(h.state.tool).toMatchObject({ running: true, restarts: 1, lastExit: { signal: 'SIGTERM' } })
        expect(h.state.connection.connected).toBe(false)
        expect(h.state.lastResult).toMatchObject({ command: 'RestartTool', status: 'Success', warnings: [REMOTE_MODE] })
        expect(ok<{ warnings: string[] }>(await h.command('RestartTool', DEVELOPER)).warnings).toEqual([])
        expect(h.state.tool.restarts).toBe(2)
    })

    it('RestartTool starts a tool that a crash left down at once', async () => {
        const slow = await SvtWpAgentNextMockHarness.start({ users: USERS, env: { SVT_WP_AGENT_NEXT_MOCK_SPEED: '10' } })
        try {
            ok(await slow.command('_Mock', DEVELOPER, { action: 'toolCrash' }))
            expect(slow.state.tool.running).toBe(false)
            const started = Date.now()
            ok(await slow.command('RestartTool', DEVELOPER))
            expect(slow.state.tool).toMatchObject({ running: true, restarts: 1 })
            // 0.5 s times 10, not the 30 s of a crash.
            expect(Date.now() - started).toBeLessThan(10_000)
            expect(slow.problems).toEqual([])
        }
        finally {
            await slow.close()
        }
    }, 15_000)

})
