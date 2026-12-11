import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { EpicWpAgentState, EpicWpAgentStateOperationProgress } from 'svt-ts-types'
import { SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import { svtWpAgentNextToolCommandWords } from '../../src/config'
import { svtWpAgentNextReplyProblems } from '../../src/modules/contract'
import { fakeUser, fakeWpMachine, fakeWpMachineOperatingData, SvtWpAgentNextFakeDbClient } from '../../src/modules/db/testing'
import { SvtWpAgentNextReply } from '../../src/modules/dispatch'
import { SvtWpAgentNextTestAgent } from '../utils'


/**
 * The commands of the agent with the real tool (#430): `python -m wptool serve --mock` with the test commands, in an
 * agent on the broker of `.env.test` (`SVT_WP_AGENT_NEXT_E2E_KAFKA=1`), its dispatcher called directly, the fake client
 * of the DB agent; the user 12 holds a session (#432), and the wafer 24 (load 612) and the probe card 3 are recorded, both
 * `West` (#433: the commands of the table of `waferLoaded` need it). The rules of the tool spec of #429: it needs Python 3.12 with the
 * tool (`cd WPTool && python -m pip install -r requirements.txt`), `SVT_WP_AGENT_NEXT_E2E_TOOL_COMMAND` names another
 * program; without the tool it is skipped with a message, and in CI (`CI` set) it fails instead.
 */
const TOOL_COMMAND = process.env['SVT_WP_AGENT_NEXT_E2E_TOOL_COMMAND'] ?? '["python", "-m", "wptool"]'
const WORDS = svtWpAgentNextToolCommandWords(TOOL_COMMAND)

function toolProblem(): string | null {
    const run = spawnSync(WORDS[0], [...WORDS.slice(1), 'describe'], { encoding: 'utf8', timeout: 60_000, windowsHide: true })
    if (run.error) {
        return run.error.message
    }
    return run.status === 0 ? null : `exit code ${String(run.status)}: ${run.stderr.trim().split(/\r?\n/).pop() ?? ''}`
}

const withBroker = process.env['SVT_WP_AGENT_NEXT_E2E_KAFKA'] === '1'
const problem = withBroker ? toolProblem() : null
if (problem) {
    const message = `The spec of the commands needs the tool: "${WORDS.join(' ')} describe" failed (${problem}). Install it with `
        + 'Python 3.12: cd WPTool && python -m pip install -r requirements.txt; or name its program in SVT_WP_AGENT_NEXT_E2E_TOOL_COMMAND.'
    if (process.env['CI']) {
        throw new Error(message)
    }
    console.warn(`The spec of the commands is SKIPPED. ${message}`)
}
const describeWithTool = withBroker && !problem ? describe : describe.skip

const RUN = randomUUID().slice(0, 6).toUpperCase()
const USER = '12'
const TOOL_ENV = {
    SVT_WP_AGENT_NEXT_TOOL_COMMAND: TOOL_COMMAND,
    SVT_WP_AGENT_NEXT_TOOL_MOCK: 'true',
    SVT_WP_AGENT_NEXT_TOOL_TESTING: 'true',
}
const PROJECT = 'ER2_babyMOSAIX_Vertical_V0_NotchW_ArrowW'
/** The record of the machine with a wafer (load 612) and a probe card, both West, as the project asks for (#433). */
const WITH_WAFER = () => fakeWpMachineOperatingData({
    machine: fakeWpMachine({
        loadedWaferId: 24,
        loadedWaferOrientation: 'West',
        installedProbeCardId: 3,
        installedProbeCardOrientation: 'West',
    }),
    loadedWaferLoadId: 612,
})
const NOT_CONNECTED = 'Not connected to the machine: connect first (Connect)'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

type Failure = { status: string; code: number; message: string }

function failure(reply: SvtWpAgentNextReply): Failure {
    return { status: reply.status, code: reply.error.code, message: reply.error.message }
}

function result(reply: SvtWpAgentNextReply): Record<string, unknown> {
    if (reply.status !== 'Success') {
        throw new Error(`Not a success: ${JSON.stringify(reply)}`)
    }
    return (reply.data as SvtWpAgentNextKafka.ExecuteCommandReplyMessageData).result
}

/** A TCP listener of the test on 127.0.0.1, as a machine whose address the tool checks (`WPTOOL_TEST_MACHINE=sim-over-tcp`). */
async function listener(): Promise<{ server: Server; port: number }> {
    const server = createServer((socket) => socket.destroy())
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    return { server, port: typeof address === 'object' && address ? address.port : 0 }
}

describeWithTool('the commands of the agent with the real tool (e2e: wptool serve --mock, a real broker)', { timeout: 120_000 }, () => {

    const db = new SvtWpAgentNextFakeDbClient()
    const machineName = `WPE2E-CMD-${RUN}`
    /** Every state of the agent at a change, to see what the events carry. */
    const changes: EpicWpAgentState[] = []
    let agent: SvtWpAgentNextTestAgent

    async function command(name: string, params?: Record<string, unknown>, on = agent): Promise<SvtWpAgentNextReply> {
        const reply = await on.dispatcher.handle({
            type: SvtWpAgentNextKafka.MessageType.ExecuteCommand,
            data: { wpMachineName: on.machineName, command: name, ...(params ? { params } : {}) },
            userId: USER,
            correlationId: null,
            receivedAt: new Date(),
        })
        expect(svtWpAgentNextReplyProblems(SvtWpAgentNextKafka.MessageType.ExecuteCommand, reply)).toEqual([])
        return reply
    }

    /** A function (#462) through the dispatcher: since #464 the way to connect and to disconnect. */
    async function fn(type: string, data: Record<string, unknown> = {}, on = agent): Promise<SvtWpAgentNextReply> {
        const reply = await on.dispatcher.handle({
            type,
            data: { wpMachineName: on.machineName, ...data },
            userId: USER,
            correlationId: null,
            receivedAt: new Date(),
        })
        expect(svtWpAgentNextReplyProblems(type, reply)).toEqual([])
        return reply
    }

    async function ready(on = agent): Promise<void> {
        await vi.waitFor(() => {
            expect(on.state.current.tool.running).toBe(true)
            expect(on.commands.everWorked).toBe(true)
        }, { timeout: 30_000, interval: 100 })
    }

    async function connected(value: boolean, on = agent, timeout = 10_000): Promise<void> {
        await vi.waitFor(() => expect(on.state.current.connection.connected).toBe(value), { timeout, interval: 50 })
    }

    /** After a step: its lastResult, and (when it reads them) the facts read after it. */
    function expectStep(name: string, facts = true): void {
        const state = agent.state.current
        expect(state.lastResult).toMatchObject({ command: name, status: 'Success', code: 0, userId: 12, warnings: [] })
        expect(state.operation).toBeNull()
        if (facts) {
            expect(state.facts).toMatchObject({ after: name, errors: [] })
        }
    }

    beforeAll(async () => {
        db.setMachine(machineName, WITH_WAFER())
        db.setUser(fakeUser())
        agent = await SvtWpAgentNextTestAgent.start(machineName, db, TOOL_ENV)
        agent.state.onChange(() => changes.push(agent.state.snapshot()))
        await ready()
        await agent.openSession()
    }, 120_000)

    afterAll(async () => {
        await agent?.stop().catch(() => undefined)
    })

    it('before Connect: a command that needs the connection gets 503 Not connected, ShowStatus runs', async () => {
        expect(failure(await command('MoveChuckWide'))).toEqual({ status: 'Unavailable', code: 503, message: NOT_CONNECTED })
        expect(result(await command('ShowStatus'))).toMatchObject({ proberConnected: false })
        expect(agent.state.current.lastResult).toMatchObject({ command: 'ShowStatus', status: 'Success' })
    })

    it('answers Initialize and Disconnect of ExecuteCommand 404, and sends nothing to the tool (#464)', async () => {
        const request = vi.spyOn(agent.tool, 'request')
        try {
            for (const name of ['Initialize', 'Disconnect']) {
                expect(failure(await command(name, { force: true })))
                    .toEqual({ status: 'NotFound', code: 404, message: `Unknown command: ${name}` })
            }
            expect(request.mock.calls.map(([name]) => name).filter((name) => name !== 'ShowStatus')).toEqual([])
            expect(agent.state.current.connection.connected).toBe(false)
        }
        finally {
            request.mockRestore()
        }
    })

    it('runs the flow: each step shows in lastResult and facts, InitProbing its progress in operation.progress', async () => {
        expect(result(await fn('Connect'))).toMatchObject({ message: 'Initialized mock:0' })
        expectStep('Connect')
        expect(agent.state.current.connection).toMatchObject({
            connected: true,
            address: '192.0.2.10',
            port: 35555,
            addressChanged: false,
            lastError: null,
        })

        expect(result(await command('OpenProject', { projectName: PROJECT }))).toMatchObject({ projectName: PROJECT })
        expectStep('OpenProject')
        expect(agent.state.current.facts?.projectName).toBe(PROJECT)

        const from = changes.length
        expect(result(await command('InitProbing', { projectName: PROJECT, alignmentProject: PROJECT }))).toMatchObject({
            projectName: PROJECT,
            alignmentProject: PROJECT,
        })
        expectStep('InitProbing')
        // The alignment is recorded for the load (#433): the move to a die needs it.
        expect(agent.state.current.alignment).toMatchObject({ loadId: 612, projectName: PROJECT, alignmentProject: PROJECT })
        const progress = changes.slice(from).map(({ operation }) => operation?.progress)
            .filter((step): step is EpicWpAgentStateOperationProgress => !!step)
        expect(progress.map(({ step, of }) => `${step}/${of}`)).toEqual(['1/7', '2/7', '3/7', '4/7', '5/7', '6/7', '7/7'])
        expect(progress[0].what).toEqual(expect.any(String))

        for (const [name, params] of [
            ['MoveChuckRowColumn', { col: 0, row: -1 }],
            ['RunPTPA', {}],
            ['MoveChuckWide', {}],
        ] as const) {
            result(await command(name, params))
            expectStep(name)
        }
        expect(agent.state.current.facts).toMatchObject({ currentWorkingArea: 'Probing', chuckZPositionState: 'In Separation' })
        expect(agent.state.current.hints).toEqual([])

        result(await command('MoveChuckContact'))
        expectStep('MoveChuckContact')
        expect(agent.state.current.facts?.chuckZPositionState).toBe('In Contact')
        expect(agent.state.current.hints).toEqual(['separation'])

        result(await command('MoveChuckSeparation'))
        expectStep('MoveChuckSeparation')
        expect(agent.state.current.facts?.chuckZPositionState).toBe('In Separation')

        const facts = agent.state.current.facts
        expect(result(await fn('Disconnect'))).toEqual({ message: 'Disconnected from mock:0' })
        expectStep('Disconnect', false)
        expect(agent.state.current.facts).toEqual(facts)
        expect(agent.state.current.connection).toMatchObject({ connected: false, address: null, port: null })
        expect(agent.state.current.hints).toEqual([])
    })

    it('passes _Fail on with each code and the status of that code; the next command runs', async () => {
        const statuses: Record<number, string> = {
            400: 'BadRequest', 404: 'NotFound', 409: 'Conflict', 500: 'UnexpectedError', 503: 'Unavailable',
        }
        for (const code of [400, 404, 409, 500, 503]) {
            expect(failure(await command('_Fail', { code })))
                .toEqual({ status: statuses[code], code, message: `Refused on purpose with ${code}` })
            expect(agent.state.current.lastResult).toMatchObject({ command: '_Fail', status: statuses[code], code })
            expect(result(await command('ShowStatus'))).toHaveProperty('message')
        }
    })

    it('passes a refusal of the tool on (a move at contact: 409), and reads the facts once after it', async () => {
        await fn('Connect')
        await command('MoveChuckWide')
        await command('MoveChuckContact')
        const request = vi.spyOn(agent.tool, 'request')
        try {
            const refusal = failure(await command('MoveChuckXY', { x: 10, y: 0, position: 'Relative' }))

            expect(refusal).toEqual({
                status: 'Conflict',
                code: 409,
                message: 'The chuck is not in separation (SENTIO reports \'In Contact\'): run MoveChuckSeparation first',
            })
            await vi.waitFor(() => expect(agent.state.current.facts?.after).toBe('ShowStatus'), { timeout: 5000, interval: 20 })
            const calls = request.mock.calls.map(([name, params]) => `${name} ${JSON.stringify(params)}`)
            expect(calls.filter((call) => !call.includes('facts')))
                .toEqual(['MoveChuckXY {"x":10,"y":0,"position":"Relative"}', 'ShowStatus {}'])
        }
        finally {
            request.mockRestore()
        }
        await command('MoveChuckSeparation')
    })

    it('refuses a second command while _Wait of 2 s runs (409), and runs it after', async () => {
        const waiting = command('_Wait', { seconds: 2 })
        await vi.waitFor(() => expect(agent.state.current.operation?.command).toBe('_Wait'), { timeout: 2000, interval: 10 })

        expect(failure(await command('ShowStatus'))).toMatchObject({ status: 'Conflict', code: 409 })
        expect(failure(await command('ShowStatus')).message).toMatch(/^_Wait is running since .+: wait for it to end$/)

        expect(result(await waiting).message).toMatch(/^Waited 2(\.0)? s$/)
        expect(result(await command('ShowStatus'))).toMatchObject({ proberConnected: true })
    })

    it('answers 503 when the tool process is killed during _Wait, shows it, and Connect works after the restart', async () => {
        const restarts = agent.state.current.tool.restarts
        const waiting = command('_Wait', { seconds: 30 })
        await vi.waitFor(() => expect(agent.state.current.operation?.command).toBe('_Wait'), { timeout: 2000, interval: 10 })
        await sleep(300)

        process.kill(agent.tool.pid ?? 0, 'SIGKILL')

        expect(failure(await waiting)).toEqual({
            status: 'Unavailable',
            code: 503,
            message: 'The tool ended during _Wait: the machine may have carried it out. Read the state (GetState) before you send it '
                + 'again.',
        })
        expect(agent.state.current).toMatchObject({
            operation: null,
            lastResult: { command: '_Wait', code: 503 },
            tool: { running: false },
            connection: { connected: false },
        })
        expect(agent.state.current.connection.lastError)
            .toMatch(/^The tool ended while connected (.+): SENTIO may be left in remote mode./)
        expect(failure(await command('ShowStatus'))).toMatchObject({ code: 503 })

        await vi.waitFor(() => expect(agent.state.current.tool).toMatchObject({ running: true, restarts: restarts + 1 }), {
            timeout: 30_000,
            interval: 100,
        })
        expect(result(await fn('Connect'))).toMatchObject({ message: 'Initialized mock:0' })
        expect(agent.state.current.connection).toMatchObject({ connected: true, lastError: null })
    })

    it('finds a lost machine by the check of the connection (no session), and connects again after _Sim restore', async () => {
        await connected(true)
        expect(result(await command('_Sim', { action: 'dropConnection' }))).toHaveProperty('message')
        // The check of the connection runs while no session is open (#432: during a session, the read of the machine).
        expect((await agent.session('CloseSession')).status).toBe('Success')

        // The check of the connection goes every period of the state (1 s here): within two periods.
        await connected(false, agent, 2500)
        expect(agent.state.current.connection.lastError).toBe('The connection to the machine was lost')
        await agent.openSession()

        expect(failure(await fn('Connect'))).toEqual({
            status: 'Unavailable',
            code: 503,
            message: 'The machine at mock:0 is not reachable',
        })
        expect(agent.state.current.connection).toMatchObject({ connected: false, lastError: 'The machine at mock:0 is not reachable' })

        await command('_Sim', { action: 'restore' })
        result(await fn('Connect'))
        await connected(true)
    })

    it('says that the machine does not answer when a read of its own hangs, refuses a command, and RestartTool ends it', async () => {
        await connected(true)
        await command('MoveChuckOffAxis')
        // The read of the facts takes 60 s more from here on; the check of the connection reads nothing.
        result(await command('_Sim', { action: 'delay', method: 'get_current_index', seconds: 60 }))

        // A failed command that needs the connection (contact outside the probing area): the agent reads the facts.
        expect(failure(await command('MoveChuckContact'))).toMatchObject({ code: 409 })
        const startedAt = Date.now()
        const refusal = failure(await command('MoveChuckSeparation'))

        expect(Date.now() - startedAt).toBeGreaterThan(25_000)
        expect(refusal.code).toBe(503)
        expect(refusal.message).toMatch(/^The machine does not answer \(a read waits since .+\): wait, or send RestartTool$/)
        expect(agent.state.current.connection.lastError).toMatch(/^The machine does not answer since .+Z$/)
        expect(agent.state.current.lastResult).toMatchObject({ command: 'MoveChuckSeparation', code: 503 })

        const restart = await command('RestartTool')
        expect(restart.data).toMatchObject({
            command: 'RestartTool',
            result: { message: 'The tool was restarted', toolVersion: expect.any(String) as string },
            warnings: ['SENTIO may be left in remote mode: connect again, or give it back on its own screen.'],
        })
        expect(agent.state.current.tool.running).toBe(true)
        result(await fn('Connect'))
        expect(agent.state.current.connection).toMatchObject({ connected: true, lastError: null })
    })

    it('answers Connect 503 when the DB client fails, and 404 without a record of the machine', async () => {
        try {
            db.ready = false
            expect(failure(await fn('Connect'))).toEqual({
                status: 'Unavailable',
                code: 503,
                message: 'The DB agent does not answer: The DB client is not ready',
            })
            db.ready = true
            db.setMachine(machineName, null)
            expect(failure(await fn('Connect'))).toEqual({
                status: 'NotFound',
                code: 404,
                message: `The DB has no WP machine named ${machineName}`,
            })
            // Without a record there is no session either (#432).
            expect(agent.state.current.session).toBeNull()
        }
        finally {
            db.ready = true
            db.setMachine(machineName, WITH_WAFER())
        }
        await agent.openSession()
    })

    describe('the address of the record (WPTOOL_TEST_MACHINE=sim-over-tcp)', () => {

        const saved = { machine: process.env['WPTOOL_TEST_MACHINE'], lockDir: process.env['WPTOOL_TEST_LOCK_DIR'] }
        const tcpName = `WPE2E-TCP-${RUN}`
        const tcpDb = new SvtWpAgentNextFakeDbClient()
        let lockDir: string
        let first: { server: Server; port: number }
        let second: { server: Server; port: number }
        let tcp: SvtWpAgentNextTestAgent | undefined

        function record(port: number): void {
            const machine = fakeWpMachine({ hostName: '127.0.0.1', connectionPort: port })
            tcpDb.setMachine(tcpName, fakeWpMachineOperatingData({ machine, session: tcpDb.openSession(tcpName) }))
        }

        beforeAll(async () => {
            first = await listener()
            second = await listener()
            lockDir = mkdtempSync(join(tmpdir(), 'svt-wp-agent-next-430-lock-'))
            // The tool gets the environment of the agent, which is this process's.
            process.env['WPTOOL_TEST_MACHINE'] = 'sim-over-tcp'
            process.env['WPTOOL_TEST_LOCK_DIR'] = lockDir
            record(first.port)
            tcpDb.setUser(fakeUser())
            tcp = await SvtWpAgentNextTestAgent.start(tcpName, tcpDb, { ...TOOL_ENV, SVT_WP_AGENT_NEXT_TOOL_MOCK: 'false' })
            await ready(tcp)
            await vi.waitFor(() => expect(tcp?.role).toBe('active'), { timeout: 30_000, interval: 100 })
            await tcp.openSession()
        }, 120_000)

        afterAll(async () => {
            await tcp?.stop().catch(() => undefined)
            first?.server.close()
            second?.server.close()
            for (const [key, value] of [['WPTOOL_TEST_MACHINE', saved.machine], ['WPTOOL_TEST_LOCK_DIR', saved.lockDir]] as const) {
                if (value === undefined) {
                    delete process.env[key]
                }
                else {
                    process.env[key] = value
                }
            }
            rmSync(lockDir, { recursive: true, force: true })
        })

        it('connects to the record, shows a changed record as addressChanged, and connects to it with force; no restart', async () => {
            const on = tcp!
            expect(result(await fn('Connect', {}, on)))
                .toMatchObject({ machine: { address: '127.0.0.1', port: first.port } })
            expect(on.state.current.connection)
                .toMatchObject({ connected: true, address: '127.0.0.1', port: first.port, addressChanged: false })

            record(second.port)
            await vi.waitFor(() => expect(on.state.current.connection.addressChanged).toBe(true), { timeout: 5000, interval: 50 })
            expect(on.state.current.machine).toMatchObject({ address: '127.0.0.1', port: second.port })
            expect(on.state.current.connection.port).toBe(first.port)

            expect(result(await fn('Connect', { force: true }, on)))
                .toMatchObject({ machine: { address: '127.0.0.1', port: second.port } })
            expect(on.state.current.connection)
                .toMatchObject({ connected: true, address: '127.0.0.1', port: second.port, addressChanged: false })
            expect(on.state.current.tool.restarts).toBe(0)
            await fn('Disconnect', {}, on)
        })

    })

})
