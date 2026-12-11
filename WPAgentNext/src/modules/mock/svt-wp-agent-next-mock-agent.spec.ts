// @vitest-environment node
import { EpicWpAgentCommand, EpicWpAgentState } from 'svt-ts-types'

import { SvtWpAgentNextReply } from '../dispatch'

import { SvtWpAgentNextMockHarness, SvtWpAgentNextMockHarnessUsers } from './testing'


/** Made-up users, one of each role, one switched off. */
const USERS: SvtWpAgentNextMockHarnessUsers = {
    1: { name: 'Admin Example', role: 'Admin' },
    2: { name: 'Developer Example', role: 'Developer' },
    3: { name: 'Expert Example', role: 'Expert' },
    4: { name: 'User Example', role: 'User' },
    5: { name: 'Inactive Example', role: 'Developer', isActive: false },
    6: { name: 'Other Expert', role: 'Expert' },
}
const DEVELOPER = 2
const EXPERT = 3
const USER = 4
const INACTIVE = 5
const OTHER_EXPERT = 6
const MACHINE = SvtWpAgentNextMockHarness.MACHINE
const PROJECT_WEST = 'ER2_example_NotchW_ArrowW'

function ok<T = Record<string, unknown>>(reply: SvtWpAgentNextReply): T {
    expect(reply.error).toEqual({ code: 0, message: '' })
    expect(reply.status).toBe('Success')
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

const until = async (condition: () => boolean, ms = 2000): Promise<void> => {
    const deadline = Date.now() + ms
    while (!condition()) {
        if (Date.now() > deadline) {
            throw new Error('The condition did not come true in time')
        }
        await new Promise((resolve) => setTimeout(resolve, 5))
    }
}

describe('SvtWpAgentNextMockAgent', () => {

    let h: SvtWpAgentNextMockHarness

    beforeEach(async () => {
        h = await SvtWpAgentNextMockHarness.start({ users: USERS })
    })

    afterEach(async () => {
        expect(h.problems).toEqual([])
        await h.close()
    })

    /** A session of the user and a connected tool. */
    async function connected(user = DEVELOPER): Promise<void> {
        ok(await h.send('OpenSession', {}, user))
        ok(await h.send('Connect', {}, user))
    }

    /** A recorded wafer and probe card, both West. */
    async function loaded(user = EXPERT): Promise<void> {
        ok(await h.send('SetLoadedWafer', { waferId: 24, orientation: 'West' }, user))
        ok(await h.send('SetInstalledProbeCard', { probeCardId: 3, orientation: 'West' }, user))
    }

    describe('the state and the command list', () => {

        it('is the mock in the state, with its record and tool, and answers GetState and GetCommands without a user', async () => {
            const state = ok<{ state: EpicWpAgentState }>(await h.send('GetState', {}, 'not a user')).state
            expect(state).toMatchObject({
                wpMachineName: MACHINE,
                agent: { mock: true },
                db: { ok: true, lastError: null },
                machine: { id: 9001, address: '192.0.2.10', port: 35555 },
                tool: { running: true, version: '0.1.0', restarts: 0, lastExit: null },
                connection: { connected: false },
                session: null,
                setup: { wafer: null, probeCard: null },
                alignment: null,
                facts: null,
                unmet: ['connected', 'waferLoaded', 'aligned'],
                hints: [],
            })
            const list = ok<{ toolVersion: string; commands: { name: string; group: string }[] }>(await h.send('GetCommands'))
            expect(list.toolVersion).toBe('0.1.0')
            expect(list.commands.at(-1)).toMatchObject({ name: '_Mock', group: 'Testing' })
            // The 32 commands of describe, without the tool's three, with the agent's RestartTool (#464), and _Mock.
            expect(list.commands).toHaveLength(31)
        })

        it('takes the machine id from SVT_WP_AGENT_NEXT_MOCK_MACHINE_ID', async () => {
            const other = await SvtWpAgentNextMockHarness.start({ env: { SVT_WP_AGENT_NEXT_MOCK_MACHINE_ID: '1' } })
            expect(other.state.machine).toEqual({ id: 1, address: '192.0.2.10', port: 35555 })
            await other.close()
        })

    })

    describe('raw commands only for an Expert (#464)', () => {

        function levelOf(commands: EpicWpAgentCommand[], name: string): string | undefined {
            return commands.find((command) => command.name === name)?.level
        }

        it('lists the tool\'s commands at Expert or higher, RestartTool as the agent\'s command, no Initialize or Disconnect', async () => {
            const { commands } = ok<{ commands: EpicWpAgentCommand[] }>(await h.send('GetCommands'))
            const tool = commands.filter((command) => command.origin === 'tool')
            expect(tool.length).toBeGreaterThan(0)
            for (const command of tool) {
                expect(['Expert', 'Developer']).toContain(command.level)
            }
            // The tool says User for these seven: the floor of a raw command makes them Expert.
            for (const name of [
                'ShowStatus', 'MoveChuckSeparation', 'MoveChuckOffAxis', 'MoveChuckSafePosition', 'MoveChuckContact', 'OpenProject',
                'InitProbing',
            ]) {
                expect(levelOf(commands, name)).toBe('Expert')
            }
            expect(levelOf(commands, 'MoveChuckXY')).toBe('Developer')
            expect(levelOf(commands, 'RestartTool')).toBe('Developer')
            expect(commands.filter((command) => command.origin === 'agent').map(({ name }) => name)).toEqual(['RestartTool', '_Mock'])
            expect(commands.map(({ name }) => name)).not.toContain('Initialize')
            expect(commands.map(({ name }) => name)).not.toContain('Disconnect')
            expect(commands.find(({ name }) => name === 'RestartTool')?.group).toBe('Connection')
        })

        it('refuses a User the raw commands (403), lets an Expert run OpenProject, answers Initialize and Disconnect 404', async () => {
            refused(await h.command('MoveChuckSeparation', USER), 'Forbidden',
                'MoveChuckSeparation needs the role Expert; user 4 has the role User: ask a user with the role Expert or higher')
            refused(await h.command('ShowStatus', USER), 'Forbidden',
                'ShowStatus needs the role Expert; user 4 has the role User: ask a user with the role Expert or higher')
            await connected(EXPERT)
            ok(await h.command('OpenProject', EXPERT, { projectName: PROJECT_WEST }))
            for (const name of ['Initialize', 'Disconnect']) {
                refused(await h.command(name, EXPERT), 'NotFound', `Unknown command: ${name}`)
                refused(await h.command(name, DEVELOPER, { force: true }), 'NotFound', `Unknown command: ${name}`)
            }
            expect(h.state.connection.connected).toBe(true)
        })

        it('lets a User record the probe card (SetInstalledProbeCard needs User)', async () => {
            ok(await h.send('OpenSession', {}, USER))
            ok(await h.send('SetInstalledProbeCard', { probeCardId: 3, orientation: 'West' }, USER))
            expect(h.state.setup?.probeCard).toMatchObject({ id: 3, orientation: 'West' })
        })

    })

    describe('the user and the role (#432)', () => {

        it('needs the header svt_userId, as a positive integer of a known user', async () => {
            refused(await h.command('ShowStatus', undefined), 'Unauthorized', 'ExecuteCommand needs a user: send the header svt_userId')
            refused(await h.send('OpenSession', {}, undefined), 'Unauthorized', 'OpenSession needs a user: send the header svt_userId')
            for (const header of [null, '', '0', '-1', '1.5', 'abc', '01', '2147483648', ' 2']) {
                refused(await h.command('ShowStatus', header), 'Unauthorized', 'The header svt_userId must be a positive integer')
            }
            refused(await h.command('ShowStatus', 99), 'Unauthorized', 'Unknown user: 99')
            ok(await h.command('ShowStatus', EXPERT))
        })

        it('refuses a user that is switched off, and a role below the level', async () => {
            refused(await h.command('ShowStatus', INACTIVE), 'Forbidden', 'User 5 is switched off')
            refused(await h.command('MoveChuckXY', USER, { x: 0, y: 0, position: 'Zero' }), 'Forbidden',
                'MoveChuckXY needs the role Developer; user 4 has the role User: ask a user with the role Developer or higher')
            refused(await h.command('RestartTool', EXPERT), 'Forbidden',
                'RestartTool needs the role Developer; user 3 has the role Expert: ask a user with the role Developer or higher')
            // #459: Expert only for the session of another user.
            ok(await h.send('OpenSession', {}, EXPERT))
            refused(
                await h.send('TakeOverSession', {}, USER),
                'Forbidden',
                'TakeOverSession needs the role Expert; user 4 has the role User: ask a user with the role Expert or higher',
            )
        })

        it('counts every id as an active Developer named User <id> without a users file', async () => {
            const other = await SvtWpAgentNextMockHarness.start()
            const session = ok<{ session: { userName: string } }>(await other.send('OpenSession', {}, 1234))
            expect(session.session.userName).toBe('User 1234')
            ok(await other.send('Connect', {}, 1234))
            ok(await other.command('MoveChuckXY', 1234, { x: 0, y: 0, position: 'Zero' }))
            refused(await other.command('ShowStatus', '0'), 'Unauthorized', 'The header svt_userId must be a positive integer')
            expect(other.problems).toEqual([])
            await other.close()
        })

        it('checks in the order of requires: 401, 403, 423, then 409 of idle before 503 of connected', async () => {
            const move = { x: 0, y: 0, position: 'Zero' }
            // Each step has the requirement that it names and every later one unmet: the first one is the reply.
            // 401 before 403: an unknown user is not asked for its role.
            refused(await h.command('MoveChuckXY', 99, move), 'Unauthorized', 'Unknown user: 99')
            // 403 before 423: no session, and the role is too low.
            refused(await h.command('MoveChuckXY', USER, move), 'Forbidden', /needs the role Developer/)
            // 423 before 503: no session, and not connected.
            refused(
                await h.command('MoveChuckXY', DEVELOPER, move),
                'Locked',
                'MoveChuckXY needs a session: take control first (OpenSession)',
            )
            ok(await h.send('OpenSession', {}, DEVELOPER))
            // 409 of idle before 503 of connected: a command runs (ShowStatus needs no connection), and nothing is connected.
            ok(await h.command('_Mock', DEVELOPER, { action: 'hangNext', seconds: 0.3 }))
            const running = h.command('ShowStatus', DEVELOPER)
            await until(() => h.state.operation !== null)
            expect(h.state.connection.connected).toBe(false)
            refused(await h.command('MoveChuckXY', DEVELOPER, move), 'Conflict', /^ShowStatus is running since \S+: wait for it to end$/)
            ok(await running)
            // 503: not connected, all else met.
            refused(await h.command('MoveChuckXY', DEVELOPER, move), 'Unavailable', 'Not connected to the machine: connect first (Connect)')
            ok(await h.send('Connect', {}, DEVELOPER))
            ok(await h.command('MoveChuckXY', DEVELOPER, move))
            // The 503 of toolRunning before the 409 of idle cannot meet in the mock: the end of the tool frees the slot in the
            // same step. Their order is that of `requires` (the spec of the command list).
        })

    })

    describe('the sessions (#432)', () => {

        it('opens a session with Manual, returns the own session as it is, and refuses another user\'s with who holds it', async () => {
            const opened = ok<{ session: Record<string, unknown> }>(await h.send('OpenSession', {}, DEVELOPER)).session
            expect(opened).toEqual(
                { id: 1, userId: DEVELOPER, userName: 'Developer Example', process: 'Manual', openedAt: expect.any(String) as string },
            )
            expect(h.state.session).toEqual(opened)
            expect(ok<{ session: unknown }>(await h.send('OpenSession', {}, DEVELOPER)).session).toEqual(opened)
            refused(
                await h.send('OpenSession', { process: 'Script' }, DEVELOPER),
                'Locked',
                `The machine is held by Developer Example (Manual) since ${String(opened['openedAt'])}: wait until that session is `
                    + 'closed, or take it over (TakeOverSession)',
            )
            refused(
                await h.send('OpenSession', {}, EXPERT),
                'Locked',
                `The machine is held by Developer Example (Manual) since ${String(opened['openedAt'])}`,
            )
            refused(await h.send('OpenSession', { process: ' ' }, EXPERT), 'BadRequest', 'process must be a text of 1 to 50 characters')
            refused(
                await h.send('OpenSession', { process: 'x'.repeat(51) }, EXPERT),
                'BadRequest',
                'process must be a text of 1 to 50 characters',
            )
        })

        it('closes only the owner\'s session, and none when none is open', async () => {
            refused(await h.send('CloseSession', {}, DEVELOPER), 'Conflict', 'No session is open')
            const opened = ok<{ session: { id: number } }>(await h.send('OpenSession', { process: ' ITS3 ' }, DEVELOPER)).session
            refused(await h.send('CloseSession', {}, EXPERT), 'Locked', /^The machine is held by Developer Example \(ITS3\) since /)
            // ITS3 is exclusive (#459): its close carries its id.
            expect(ok<{ session: unknown }>(await h.send('CloseSession', { sessionId: opened.id }, DEVELOPER)).session).toEqual(opened)
            expect(h.state.session).toBeNull()
            const manual = ok<{ session: unknown }>(await h.send('OpenSession', {}, DEVELOPER)).session
            expect(ok<{ session: unknown }>(await h.send('CloseSession', {}, DEVELOPER)).session).toEqual(manual)
        })

        it('lets an Expert take over: the old owner gets 423, the new owner works; the own session is taken over too (#459)', async () => {
            await connected(DEVELOPER)
            const taken = ok<{ session: { id: number } }>(await h.send('TakeOverSession', { process: 'Repair' }, EXPERT)).session
            expect(taken).toMatchObject({ id: 2, userId: EXPERT, userName: 'Expert Example', process: 'Repair' })
            refused(await h.command('MoveChuckWide', DEVELOPER), 'Locked', /^The machine is held by Expert Example \(Repair\) since /)
            ok(await h.send('ExecuteCommand', { command: 'MoveChuckWide', sessionId: taken.id }, EXPERT))
            const manual = ok<{ session: unknown }>(await h.send('TakeOverSession', {}, EXPERT)).session
            expect(manual).toMatchObject({ id: 3, userId: EXPERT, process: 'Manual' })
            expect(ok<{ session: unknown }>(await h.send('TakeOverSession', {}, EXPERT)).session).toEqual(manual)
            ok(await h.send('CloseSession', {}, EXPERT))
            expect(ok<{ session: { id: number } }>(await h.send('TakeOverSession', {}, OTHER_EXPERT)).session.id).toBe(4)
        })

        it('refuses a take-over and a close while a command runs, and allows them after it', async () => {
            await connected(DEVELOPER)
            ok(await h.command('_Mock', DEVELOPER, { action: 'hangNext', seconds: 0.3 }))
            const running = h.command('MoveChuckWide', DEVELOPER)
            await until(() => h.state.operation !== null)
            refused(await h.send('TakeOverSession', {}, EXPERT), 'Conflict', /^MoveChuckWide is running since /)
            refused(await h.send('CloseSession', {}, DEVELOPER), 'Conflict', /^MoveChuckWide is running since /)
            ok(await running)
            ok(await h.send('TakeOverSession', {}, EXPERT))
        })

        it('answers the session messages 503 while the DB agent does not answer, before their table; the commands go on', async () => {
            await connected(DEVELOPER)
            // The Expert was read once: while the DB agent does not answer, it counts as it was.
            refused(await h.send('OpenSession', {}, EXPERT), 'Locked', /^The machine is held by Developer Example/)
            ok(await h.command('_Mock', DEVELOPER, { action: 'dbDown' }))
            const text = 'The DB agent does not answer: The DB agent did not answer within 5000 ms'

            refused(await h.send('OpenSession', {}, EXPERT), 'Unavailable', text)
            refused(await h.send('OpenSession', {}, DEVELOPER), 'Unavailable', text)
            refused(await h.send('TakeOverSession', {}, EXPERT), 'Unavailable', text)
            refused(await h.send('CloseSession', {}, EXPERT), 'Unavailable', text)
            refused(await h.send('CloseSession', {}, DEVELOPER), 'Unavailable', text)
            ok(await h.command('MoveChuckWide', DEVELOPER))
            ok(await h.command('_Mock', DEVELOPER, { action: 'restore' }))
            ok(await h.send('CloseSession', {}, DEVELOPER))
        })

        it('reads the machine when a session opens while connected', async () => {
            await connected(DEVELOPER)
            ok(await h.send('CloseSession', {}, DEVELOPER))
            const before = h.state.facts?.readAt
            await new Promise((resolve) => setTimeout(resolve, 5))
            ok(await h.send('OpenSession', {}, EXPERT))
            expect(h.state.facts).toMatchObject({ after: 'ShowStatus' })
            expect(h.state.facts?.readAt).not.toBe(before)
        })

        // The mock's users do not change while it runs, so a session whose owner is switched off later cannot happen in it
        // (#432 tests that for the agent). This is what the mock can show: a switched-off user gets 403, also for
        // OpenSession, and an Expert takes over another user's session.
        it('refuses a user that is switched off, also OpenSession, and lets an Expert take over another Expert\'s session', async () => {
            const other = await SvtWpAgentNextMockHarness.start(
                { users: { ...USERS, 7: { name: 'Leaving Example', role: 'Developer', isActive: false } } },
            )
            refused(await other.send('OpenSession', {}, 7), 'Forbidden', 'User 7 is switched off')
            ok(await other.send('OpenSession', {}, EXPERT))
            ok(await other.send('TakeOverSession', {}, OTHER_EXPERT))
            expect(other.problems).toEqual([])
            await other.close()
        })

    })

    describe('manual and exclusive sessions (#459)', () => {

        const BAD_ID = 'sessionId must be a positive integer: the id of the session that OpenSession gave'
        type Session = { id: number; process: string; openedAt: string }
        const open = async (user: number, process?: string) =>
            ok<{ session: Session }>(await h.send('OpenSession', process === undefined ? {} : { process }, user)).session
        const move = (user: number, sessionId?: unknown, more: Record<string, unknown> = {}) =>
            h.send('ExecuteCommand', { command: 'MoveChuckWide', ...(sessionId === undefined ? {} : { sessionId }), ...more }, user)
        const heldBy = (name: string, session: Session) => `The machine is held by ${name} (${session.process}) since ${session.openedAt}`
        const needsId = (session: Session) => `${heldBy('Developer Example', session)}: a request for that session carries its `
            + 'sessionId. To work by hand, take it over (TakeOverSession)'
        const notOpen = (id: number, session: Session) => `Session ${id} is not the open session: the machine is held by Developer `
            + `Example (${session.process}) since ${session.openedAt}`

        /** Connected, with no session (a close disconnects nothing). */
        beforeEach(async () => {
            await connected(DEVELOPER)
            ok(await h.send('CloseSession', {}, DEVELOPER))
        })

        it('refuses a sessionId that is not a session id (400) before the checks; the requestId is not taken', async () => {
            await open(DEVELOPER)
            const lastResult = h.state.lastResult
            for (const sessionId of [0, -1, 1.5, 2147483648, '1', true, {}]) {
                const label = JSON.stringify(sessionId)
                refused(await move(DEVELOPER, sessionId, { requestId: 'r-1' }), 'BadRequest', BAD_ID)
                refused(await h.send('CloseSession', { sessionId }, undefined), 'BadRequest', BAD_ID)
                refused(await h.send('SetLoadedWafer', { waferId: 24, orientation: 'West', sessionId }, DEVELOPER), 'BadRequest', BAD_ID)
                refused(await h.send('SetInstalledProbeCard', { probeCardId: 3, orientation: null, sessionId }, DEVELOPER), 'BadRequest',
                    BAD_ID)
                expect(h.state.lastResult, label).toEqual(lastResult)
            }
            ok(await move(DEVELOPER, null, { requestId: 'r-1' }))
            refused(await move(DEVELOPER, null, { requestId: 'r-1' }), 'Conflict', 'The request r-1 was taken before')
        })

        it('answers ExecuteCommand, the setup and CloseSession by the table of session', async () => {
            const manual = await open(DEVELOPER)
            ok(await move(DEVELOPER))
            ok(await move(DEVELOPER, manual.id))
            refused(await move(DEVELOPER, manual.id + 1), 'Locked', notOpen(manual.id + 1, manual))
            refused(await move(EXPERT, manual.id), 'Locked', heldBy('Developer Example', manual))
            ok(await h.send('CloseSession', {}, DEVELOPER))

            const exclusive = await open(DEVELOPER, 'Measurement 1')
            refused(await move(DEVELOPER), 'Locked', needsId(exclusive))
            refused(await move(DEVELOPER, manual.id), 'Locked', notOpen(manual.id, exclusive))
            ok(await move(DEVELOPER, exclusive.id))
            refused(await h.send('SetLoadedWafer', { waferId: 24, orientation: 'West' }, DEVELOPER), 'Locked', needsId(exclusive))
            refused(await h.send('SetInstalledProbeCard', { probeCardId: 3, orientation: null, sessionId: 9 }, DEVELOPER), 'Locked',
                notOpen(9, exclusive))
            ok(await h.send('SetLoadedWafer', { waferId: 24, orientation: 'West', sessionId: exclusive.id }, DEVELOPER))
            ok(await h.send('SetInstalledProbeCard', { probeCardId: 3, orientation: null, sessionId: exclusive.id }, DEVELOPER))
            // A command that only reads needs no session: no id and another id pass.
            ok(await h.command('ShowStatus', DEVELOPER))
            ok(await h.send('ExecuteCommand', { command: 'ShowStatus', sessionId: 999 }, DEVELOPER))
            refused(await h.send('CloseSession', {}, DEVELOPER), 'Locked', needsId(exclusive))
            refused(await h.send('CloseSession', { sessionId: 9 }, DEVELOPER), 'Locked', notOpen(9, exclusive))
            refused(await h.send('CloseSession', { sessionId: exclusive.id }, EXPERT), 'Locked', heldBy('Developer Example', exclusive))
            expect(ok<{ session: Session }>(await h.send('CloseSession', { sessionId: exclusive.id }, DEVELOPER)).session.id)
                .toBe(exclusive.id)
        })

        it('answers OpenSession by its table: the open session only Manual to Manual', async () => {
            for (const [held, asked] of [['Manual', 'Script'], ['Script', 'Manual'], ['Script', 'Script'], ['manual', 'manual']]) {
                const session = await open(DEVELOPER, held)
                refused(await h.send('OpenSession', { process: asked }, DEVELOPER), 'Locked',
                    `${heldBy('Developer Example', session)}: wait until that session is closed, or take it over (TakeOverSession)`)
                refused(await h.send('OpenSession', { process: asked }, EXPERT), 'Locked', heldBy('Developer Example', session))
                ok(await h.send('CloseSession', { sessionId: session.id }, DEVELOPER))
            }
        })

        it('answers TakeOverSession by its table, with the roles: Expert only for another user\'s session', async () => {
            const opened = ok<{ session: Session }>(await h.send('TakeOverSession', {}, USER)).session
            expect(opened).toMatchObject({ userId: USER, process: 'Manual' })
            expect(ok<{ session: Session }>(await h.send('TakeOverSession', {}, USER)).session).toEqual(opened)
            const script = ok<{ session: Session }>(await h.send('TakeOverSession', { process: 'Script' }, USER)).session
            expect(script).toMatchObject({ id: opened.id + 1, userId: USER, process: 'Script' })
            // The lost reply: the same process again gives a new id; the old one is refused.
            const again = ok<{ session: Session }>(await h.send('TakeOverSession', { process: 'Script' }, USER)).session
            expect(again.id).toBe(script.id + 1)
            refused(await h.send('CloseSession', { sessionId: script.id }, USER), 'Locked',
                `Session ${script.id} is not the open session: the machine is held by User Example (Script) since ${again.openedAt}`)
            ok(await h.send('CloseSession', { sessionId: again.id }, USER))

            await open(DEVELOPER, 'Measurement 1')
            refused(await h.send('TakeOverSession', {}, USER), 'Forbidden',
                'TakeOverSession needs the role Expert; user 4 has the role User: ask a user with the role Expert or higher')
            refused(await h.send('TakeOverSession', {}, INACTIVE), 'Forbidden', 'User 5 is switched off')
            const byHand = ok<{ session: Session }>(await h.send('TakeOverSession', {}, DEVELOPER)).session
            expect(byHand).toMatchObject({ userId: DEVELOPER, process: 'Manual' })
            ok(await move(DEVELOPER))
        })

    })

    describe('the setup (#433)', () => {

        it('needs the session of the sender, and the role Expert for the probe card', async () => {
            refused(await h.send('SetLoadedWafer', { waferId: 24, orientation: 'West' }, USER), 'Locked',
                'SetLoadedWafer needs a session: take control first (OpenSession)')
            ok(await h.send('OpenSession', {}, DEVELOPER))
            refused(
                await h.send('SetLoadedWafer', { waferId: 24, orientation: 'West' }, EXPERT),
                'Locked',
                /^The machine is held by Developer Example/,
            )
        })

        it('records a load with a new load id each time, leaves the alignment behind, and unloads', async () => {
            await connected(EXPERT)
            const first = ok<{ setup: unknown; alignment: unknown }>(
                await h.send('SetLoadedWafer', { waferId: 24, orientation: 'West' }, EXPERT),
            )
            expect(first).toEqual({ setup: { wafer: { id: 24, orientation: 'West', loadId: 1 }, probeCard: null }, alignment: null })
            ok(await h.send('SetInstalledProbeCard', { probeCardId: 3, orientation: 'West' }, EXPERT))
            ok(await h.command('InitProbing', EXPERT, { projectName: PROJECT_WEST, alignmentProject: PROJECT_WEST }))
            expect(h.state.alignment).toMatchObject({ loadId: 1 })
            const again = ok<{ setup: { wafer: unknown }; alignment: unknown }>(
                await h.send('SetLoadedWafer', { waferId: 24, orientation: 'West' }, EXPERT),
            )
            expect(again).toEqual(
                {
                    setup: { wafer: { id: 24, orientation: 'West', loadId: 2 }, probeCard: { id: 3, orientation: 'West' } },
                    alignment: null,
                },
            )
            expect(h.state.alignment).toBeNull()
            expect(h.state.unmet).toContain('aligned')
            const unloaded = ok<{ setup: { wafer: unknown } }>(await h.send('SetLoadedWafer', { waferId: null, orientation: null }, EXPERT))
            expect(unloaded.setup.wafer).toBeNull()
            expect(h.state.unmet).toContain('waferLoaded')
        })

        it('refuses a wrong load with the texts of the agent and of the DB agent', async () => {
            ok(await h.send('OpenSession', {}, EXPERT))
            refused(
                await h.send('SetLoadedWafer', { waferId: null, orientation: null }, EXPERT),
                'BadRequest',
                'No wafer is loaded in wafer probe machine 9001',
            )
            refused(await h.send('SetLoadedWafer', { waferId: 24, orientation: null }, EXPERT), 'BadRequest',
                'orientation is required with a wafer: North, East, South or West')
            refused(
                await h.send('SetLoadedWafer', { waferId: 24, orientation: 'Up' }, EXPERT),
                'BadRequest',
                'Up is not a value of the waferMapOrientation enum',
            )
            refused(await h.send('SetLoadedWafer', { waferId: 0, orientation: 'West' }, EXPERT), 'BadRequest', 'Wafer 0 does not exist')
            refused(
                await h.send('SetLoadedWafer', { waferId: '24', orientation: 'West' }, EXPERT),
                'BadRequest',
                'waferId must be an integer, or null',
            )
            refused(await h.send('SetLoadedWafer', { orientation: 'West' }, EXPERT), 'BadRequest', 'waferId must be an integer, or null')
        })

        it('installs and removes a probe card, also when none is installed', async () => {
            ok(await h.send('OpenSession', {}, EXPERT))
            expect(ok<{ setup: unknown }>(await h.send('SetInstalledProbeCard', { probeCardId: 3, orientation: null }, EXPERT)))
                .toEqual({ setup: { wafer: null, probeCard: { id: 3, orientation: null } } })
            expect(ok<{ setup: unknown }>(await h.send('SetInstalledProbeCard', { probeCardId: null, orientation: null }, EXPERT)))
                .toEqual({ setup: { wafer: null, probeCard: null } })
            ok(await h.send('SetInstalledProbeCard', { probeCardId: null, orientation: 'West' }, EXPERT))
            refused(
                await h.send('SetInstalledProbeCard', { probeCardId: -1, orientation: null }, EXPERT),
                'BadRequest',
                'Probe card -1 does not exist',
            )
        })

        it('refuses a setup message while a command runs', async () => {
            await connected(EXPERT)
            ok(await h.command('_Mock', EXPERT, { action: 'hangNext', seconds: 0.3 }))
            const running = h.command('MoveChuckWide', EXPERT)
            await until(() => h.state.operation !== null)
            refused(
                await h.send('SetLoadedWafer', { waferId: 24, orientation: 'West' }, EXPERT),
                'Conflict',
                /^MoveChuckWide is running since /,
            )
            refused(
                await h.send('SetInstalledProbeCard', { probeCardId: 1, orientation: null }, EXPERT),
                'Conflict',
                /^MoveChuckWide is running since /,
            )
            ok(await running)
        })

    })

    describe('the state rules and the alignment (#433)', () => {

        it('needs a recorded wafer, then its alignment, for a move to a die', async () => {
            await connected(EXPERT)
            refused(await h.command('MoveChuckRowColumn', EXPERT, { col: 1, row: 2 }), 'Conflict',
                `No wafer is recorded as loaded on ${MACHINE}: record it first (SetLoadedWafer)`)
            refused(
                await h.command('InitProbing', EXPERT, { projectName: 'p', alignmentProject: 'p' }),
                'Conflict',
                /^No wafer is recorded/,
            )
            await loaded()
            refused(
                await h.command('MoveChuckRowColumn', EXPERT, { col: 1, row: 2 }),
                'Conflict',
                'The loaded wafer is not aligned: align it first (AlignLoadedWafer)',
            )
            // MoveChuckContact needs a wafer, not an alignment.
            ok(await h.command('MoveChuckWide', EXPERT))
            ok(await h.command('MoveChuckContact', EXPERT))
            ok(await h.command('MoveChuckSeparation', EXPERT))
        })

        it('records the alignment of InitProbing, with its progress in the state and the orientations of the setup', async () => {
            await connected(EXPERT)
            await loaded()
            const progress: unknown[] = []
            const stop = h.stateService.onChange(() => {
                const step = h.state.operation?.progress
                if (step && JSON.stringify(progress.at(-1)) !== JSON.stringify(step)) {
                    progress.push(step)
                }
            })
            const reply = ok<{ requestId: string; result: Record<string, unknown>; warnings: string[] }>(
                await h.command(
                    'InitProbing',
                    EXPERT,
                    { projectName: PROJECT_WEST, alignmentProject: PROJECT_WEST, align_die_col: 0, align_die_row: 3 },
                    'r-init',
                ),
            )
            stop()
            expect(reply).toMatchObject(
                { requestId: 'r-init', result: { orientationChecked: true, alignDie: { col: 0, row: 3 } }, warnings: [] },
            )
            expect(progress).toHaveLength(7)
            expect(progress[0]).toEqual({ step: 1, of: 7, what: 'Go to separation' })
            expect(h.state.alignment).toEqual({
                loadId: 1,
                alignedAt: expect.any(String) as string,
                projectName: PROJECT_WEST,
                alignmentProject: PROJECT_WEST,
                die: { col: 0, row: 3 },
                userId: EXPERT,
            })
            expect(h.state.lastResult).toMatchObject(
                { requestId: 'r-init', command: 'InitProbing', userId: EXPERT, status: 'Success', code: 0 },
            )
            expect(h.state.facts).toMatchObject({ after: 'InitProbing', projectName: PROJECT_WEST })
            ok(await h.command('MoveChuckRowColumn', EXPERT, { col: 1, row: 2 }))
        })

        it('passes the tool\'s orientation mismatch through, and refuses the orientations from a caller', async () => {
            await connected(EXPERT)
            await loaded()
            refused(
                await h.command('OpenProject', EXPERT, { projectName: 'ER2_example_NotchE_ArrowE' }),
                'BadRequest',
                /^Wafer orientation mismatch: Project/,
            )
            refused(await h.command('OpenProject', EXPERT, { projectName: PROJECT_WEST, waferOrientation: 'West' }), 'BadRequest',
                'waferOrientation comes from the machine record: do not send it')
            const init = { projectName: 'p', alignmentProject: 'p', probeCardOrientation: 'West' }
            refused(await h.command('InitProbing', EXPERT, init), 'BadRequest',
                'probeCardOrientation comes from the machine record: do not send it')
        })

        it('warns when the orientation was not checked, with its reason', async () => {
            await connected(EXPERT)
            expect(ok<{ warnings: string[] }>(await h.command('OpenProject', EXPERT, { projectName: PROJECT_WEST })).warnings)
                .toEqual(['The orientation was not checked: the wafer orientation is not recorded'])
            ok(await h.send('SetLoadedWafer', { waferId: 24, orientation: 'West' }, EXPERT))
            expect(ok<{ warnings: string[] }>(await h.command('OpenProject', EXPERT, { projectName: PROJECT_WEST })).warnings)
                .toEqual(['The orientation was not checked: the probe card orientation is not recorded'])
            ok(await h.send('SetInstalledProbeCard', { probeCardId: 3, orientation: 'West' }, EXPERT))
            expect(ok<{ warnings: string[] }>(await h.command('OpenProject', EXPERT, { projectName: 'ER2_example' })).warnings)
                .toEqual(['The orientation was not checked: the project name names no orientation'])
            expect(h.state.lastResult?.warnings).toEqual(['The orientation was not checked: the project name names no orientation'])
        })

        it('records the alignment of AlignWafer and the FindHome after it, each project name from its own reply', async () => {
            await connected(DEVELOPER)
            await loaded(DEVELOPER)
            ok(await h.command('OpenProject', DEVELOPER, { projectName: 'ER2_example_align' }))
            ok(await h.command('AlignWafer', DEVELOPER, { align_die_col: -1, align_die_row: 1 }))
            ok(await h.command('OpenProject', DEVELOPER, { projectName: PROJECT_WEST }))
            expect(h.state.alignment).toBeNull()
            ok(await h.command('FindHome', DEVELOPER))
            expect(h.state.alignment).toMatchObject(
                { projectName: PROJECT_WEST, alignmentProject: 'ER2_example_align', die: { col: -1, row: 1 }, userId: DEVELOPER },
            )
        })

        it('records nothing for a FindHome alone, after a failed AlignWafer, or after a new load', async () => {
            await connected(DEVELOPER)
            await loaded(DEVELOPER)
            ok(await h.command('MoveChuckWide', DEVELOPER))
            ok(await h.command('FindHome', DEVELOPER))
            expect(h.state.alignment).toBeNull()
            ok(await h.command('OpenProject', DEVELOPER, { projectName: 'ER2_example_align' }))
            ok(await h.command('AlignWafer', DEVELOPER, { align_die_col: 0, align_die_row: 0 }))
            refused(
                await h.command('AlignWafer', DEVELOPER, { align_die_col: 9, align_die_row: 0 }),
                'UnexpectedError',
                /^AlignWafer failed: The die \(9, 0\)/,
            )
            ok(await h.command('FindHome', DEVELOPER))
            expect(h.state.alignment).toBeNull()
            ok(await h.command('AlignWafer', DEVELOPER, { align_die_col: 0, align_die_row: 0 }))
            ok(await h.send('SetLoadedWafer', { waferId: 25, orientation: 'West' }, DEVELOPER))
            ok(await h.command('FindHome', DEVELOPER))
            expect(h.state.alignment).toBeNull()
        })

        it('records nothing for a FindHome after an AlignWafer that the end of the tool cut short', async () => {
            await connected(DEVELOPER)
            await loaded(DEVELOPER)
            ok(await h.command('OpenProject', DEVELOPER, { projectName: 'ER2_example_align' }))
            ok(await h.command('AlignWafer', DEVELOPER, { align_die_col: 0, align_die_row: 0 }))
            ok(await h.command('_Mock', DEVELOPER, { action: 'hangNext', seconds: 5 }))
            const cut = h.command('AlignWafer', DEVELOPER, { align_die_col: 0, align_die_row: 0 })
            await until(() => h.state.operation !== null)
            ok(await h.command('_Mock', DEVELOPER, { action: 'toolCrash' }))
            refused(await cut, 'Unavailable', /^The tool ended during AlignWafer: /)
            await until(() => h.state.tool.running)
            ok(await h.send('Connect', {}, DEVELOPER))
            ok(await h.command('OpenProject', DEVELOPER, { projectName: PROJECT_WEST }))
            ok(await h.command('FindHome', DEVELOPER))
            expect(h.state.alignment).toBeNull()
        })

        it('forgets an AlignWafer after an InitProbing: the FindHome after it records nothing of the older AlignWafer', async () => {
            await connected(DEVELOPER)
            await loaded(DEVELOPER)
            ok(await h.command('OpenProject', DEVELOPER, { projectName: 'ER2_example_align' }))
            ok(await h.command('AlignWafer', DEVELOPER, { align_die_col: 0, align_die_row: 0 }))
            const init = { projectName: PROJECT_WEST, alignmentProject: PROJECT_WEST, align_die_col: 0, align_die_row: 3 }
            ok(await h.command('InitProbing', DEVELOPER, init))
            const recorded = h.state.alignment
            expect(recorded).toMatchObject({ alignmentProject: PROJECT_WEST, die: { col: 0, row: 3 } })
            ok(await h.command('FindHome', DEVELOPER))
            expect(h.state.alignment).toEqual(recorded)
            // An InitProbing that fails forgets it too.
            ok(await h.command('OpenProject', DEVELOPER, { projectName: 'ER2_example_align' }))
            ok(await h.command('AlignWafer', DEVELOPER, { align_die_col: 0, align_die_row: 0 }))
            refused(await h.command('InitProbing', DEVELOPER, { ...init, align_die_col: 9 }), 'UnexpectedError', /^InitProbing failed/)
            ok(await h.command('FindHome', DEVELOPER))
            expect(h.state.alignment).toEqual(recorded)
        })

        it('refuses a setup message without the key orientation (the contract requires it; its value may be null)', async () => {
            ok(await h.send('OpenSession', {}, EXPERT))
            const text = 'orientation must be a text (North, East, South or West), or null'
            refused(await h.send('SetLoadedWafer', { waferId: 24 }, EXPERT), 'BadRequest', text)
            refused(await h.send('SetLoadedWafer', { waferId: null }, EXPERT), 'BadRequest', text)
            refused(await h.send('SetInstalledProbeCard', { probeCardId: 3 }, EXPERT), 'BadRequest', text)
            expect(h.state.setup).toEqual({ wafer: null, probeCard: null })
        })

        it('warns when SENTIO reported no project for the alignment of AlignWafer', async () => {
            await connected(DEVELOPER)
            await loaded(DEVELOPER)
            ok(await h.command('AlignWafer', DEVELOPER, { align_die_col: 0, align_die_row: 0 }))
            expect(ok<{ warnings: string[] }>(await h.command('FindHome', DEVELOPER)).warnings)
                .toEqual([
                    'The alignment was not recorded: SENTIO did not report the open project. Align the wafer again (AlignLoadedWafer).',
                ])
            expect(h.state.alignment).toBeNull()
        })

        it('keeps the command a success when the alignment is not written, with the warnings in the reply and lastResult', async () => {
            await connected(EXPERT)
            await loaded()
            ok(await h.command('_Mock', EXPERT, { action: 'dbDown' }))
            const first = ok<{ warnings: string[] }>(
                await h.command('InitProbing', EXPERT, { projectName: PROJECT_WEST, alignmentProject: PROJECT_WEST }),
            )
            expect(first.warnings).toEqual([
                'The alignment was not recorded: The DB agent did not answer within 5000 ms.',
                'The wafer counts as not aligned: run the alignment again.',
            ])
            expect(h.state.lastResult).toMatchObject({ status: 'Success', warnings: first.warnings })
            expect(h.state.alignment).toBeNull()
            ok(await h.command('_Mock', EXPERT, { action: 'dbDown', on: false }))
            ok(await h.command('InitProbing', EXPERT, { projectName: PROJECT_WEST, alignmentProject: PROJECT_WEST }))
            ok(await h.command('_Mock', EXPERT, { action: 'dbDown', on: true }))
            const second = ok<{ warnings: string[] }>(
                await h.command('InitProbing', EXPERT, { projectName: PROJECT_WEST, alignmentProject: PROJECT_WEST }),
            )
            expect(second.warnings).toEqual(['The alignment was not recorded: The DB agent did not answer within 5000 ms.'])
            expect(h.state.alignment).not.toBeNull()
        })

    })

    describe('ExecuteCommand (#430)', () => {

        it('refuses a wrong request, an unknown command and a requestId that was taken', async () => {
            refused(
                await h.send('ExecuteCommand', {}, DEVELOPER),
                'BadRequest',
                'command must be the name of a command: a text that is not empty',
            )
            refused(
                await h.send('ExecuteCommand', { command: '  ' }, DEVELOPER),
                'BadRequest',
                'command must be the name of a command: a text that is not empty',
            )
            refused(
                await h.send('ExecuteCommand', { command: 'ShowStatus', params: [] }, DEVELOPER),
                'BadRequest',
                'params must be an object',
            )
            const wrongRequestId = 'requestId must be 1 to 64 characters, each one of A-Z, a-z, 0-9, ".", "_" or "-" (a UUID fits)'
            for (const requestId of ['x'.repeat(65), '', 'r 1', 'r:1', 'r/1', 'é', 7]) {
                refused(await h.send('ExecuteCommand', { command: 'ShowStatus', requestId }, DEVELOPER), 'BadRequest', wrongRequestId)
            }
            // The characters of #430: a UUID, and 64 of the set.
            ok(await h.command('ShowStatus', DEVELOPER, {}, 'A-z_0.9'))
            ok(await h.command('ShowStatus', DEVELOPER, {}, '6f1c0e2a-1b2c-4d5e-8f90-a1b2c3d4e5f6'))
            ok(await h.command('ShowStatus', DEVELOPER, {}, 'x'.repeat(64)))
            refused(await h.command('Shutdown', DEVELOPER), 'NotFound', 'Unknown command: Shutdown')
            refused(await h.command('ConnectMachine', DEVELOPER), 'NotFound', 'Unknown command: ConnectMachine')
            ok(await h.command('ShowStatus', DEVELOPER, {}, 'r-1'))
            refused(await h.command('ShowStatus', DEVELOPER, {}, 'r-1'), 'Conflict', 'The request r-1 was taken before')
            const made = ok<{ requestId: string }>(await h.command('ShowStatus', DEVELOPER))
            expect(made.requestId).toMatch(/^[0-9a-f-]{36}$/)
        })

        it('passes the code and the text of the tool through, with the status of the code', async () => {
            await connected()
            refused(await h.command('MoveChuckXY', DEVELOPER, { x: 1 }), 'BadRequest', 'Missing required parameter \'y\' for MoveChuckXY')
            refused(
                await h.send('Connect', { force: 'often' }, DEVELOPER),
                'BadRequest',
                'Invalid type for \'force\': expected boolean',
            )
            refused(
                await h.send('Connect', { address: '192.0.2.99' }, DEVELOPER),
                'BadRequest',
                'Unknown parameter \'address\' for Connect',
            )
            refused(await h.command('MoveChuckContact', DEVELOPER), 'Conflict', /^No wafer is recorded/)
            await loaded(DEVELOPER)
            refused(
                await h.command('MoveChuckContact', DEVELOPER),
                'Conflict',
                'Contact only in the probing area (SENTIO reports \'OffAxisCamera\'): run MoveChuckWide first',
            )
            expect(h.state.lastResult).toMatchObject({ command: 'MoveChuckContact', status: 'Conflict', code: 409 })
        })

        it('shows the command in operation while it runs, then its result in lastResult and its facts', async () => {
            await connected()
            ok(await h.command('_Mock', DEVELOPER, { action: 'hangNext', seconds: 0.2 }))
            const running = h.command('MoveChuckWide', DEVELOPER, {}, 'r-wide')
            await until(() => h.state.operation !== null)
            expect(h.state.operation).toEqual(
                {
                    requestId: 'r-wide',
                    command: 'MoveChuckWide',
                    userId: DEVELOPER,
                    startedAt: expect.any(String) as string,
                    progress: null,
                },
            )
            expect(h.state.unmet).toContain('idle')
            expect(ok<{ result: Record<string, unknown> }>(await running).result).toMatchObject(
                { message: 'Probe station is in wide position' },
            )
            expect(h.state.operation).toBeNull()
            expect(h.state.lastResult).toMatchObject(
                { requestId: 'r-wide', status: 'Success', code: 0, message: 'Probe station is in wide position', warnings: [] },
            )
            expect(h.state.facts).toMatchObject({ after: 'MoveChuckWide', currentWorkingArea: 'Probing' })
            expect(h.state.unmet).not.toContain('idle')
        })

        it('keeps the copy of the facts for a command that brings none', async () => {
            await connected()
            const before = h.state.facts
            ok(await h.command('GetChuckXY', DEVELOPER))
            ok(await h.command('GetChuckPosition', DEVELOPER))
            expect(h.state.facts).toEqual(before)
        })

        it('sets the connection with Connect and Disconnect, and the hints follow the facts', async () => {
            await connected()
            expect(h.state.connection).toEqual({
                connected: true,
                address: '192.0.2.10',
                port: 35555,
                since: expect.any(String) as string,
                addressChanged: false,
                lastError: null,
            })
            // The machine of the mock starts with no project open (#462: the hint openProject).
            expect(h.state.hints).toEqual(['probingArea', 'openProject'])
            ok(await h.command('MoveChuckWide', DEVELOPER))
            expect(h.state.hints).toEqual(['openProject'])
            await loaded(DEVELOPER)
            ok(await h.command('MoveChuckContact', DEVELOPER))
            expect(h.state.hints).toEqual(['separation', 'openProject'])
            const disconnected = ok<{ result: Record<string, unknown> }>(await h.send('Disconnect', {}, DEVELOPER))
            expect(disconnected.result).toEqual({ message: 'Disconnected from 192.0.2.10:35555' })
            expect(h.state.connection).toEqual(
                { connected: false, address: null, port: null, since: null, addressChanged: false, lastError: null },
            )
            expect(h.state.hints).toEqual([])
            expect(h.state.unmet).toEqual(['connected', 'aligned'])
        })

        it('reads the machine during a session, and not without one', async () => {
            const fast = await SvtWpAgentNextMockHarness.start({ users: USERS, env: { SVT_WP_AGENT_NEXT_STATE_INTERVAL_MS: '1000' } })
            try {
                fast.publisher.start()
                ok(await fast.send('OpenSession', {}, DEVELOPER))
                ok(await fast.send('Connect', {}, DEVELOPER))
                const first = fast.state.facts?.readAt
                await until(() => fast.state.facts?.readAt !== first, 3000)
                expect(fast.state.facts?.after).toBe('ShowStatus')
                ok(await fast.send('CloseSession', {}, DEVELOPER))
                const last = fast.state.facts?.readAt
                await new Promise((resolve) => setTimeout(resolve, 1300))
                expect(fast.state.facts?.readAt).toBe(last)
                expect(fast.problems).toEqual([])
            }
            finally {
                fast.publisher.stop()
                await fast.close()
            }
        })

    })

    it('sends state events that fit the contract, one for the activation and more after changes', async () => {
        await connected()
        await new Promise((resolve) => setImmediate(resolve))
        expect(h.events.length).toBeGreaterThan(1)
        expect(h.events.at(-1)).toMatchObject({ wpMachineName: MACHINE, connection: { connected: true } })
    })

})
