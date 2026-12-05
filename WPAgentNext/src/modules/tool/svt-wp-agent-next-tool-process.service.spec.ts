// @vitest-environment node
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'

import { createSvtWpAgentNextConfig, SvtWpAgentNextConfig } from '../../config'
import { SvtWpAgentNextStateService } from '../state'

import { SvtWpAgentNextToolClient } from './svt-wp-agent-next-tool-client'
import { SvtWpAgentNextToolProcess } from './svt-wp-agent-next-tool-process.service'
import {
    SVT_WP_AGENT_NEXT_TOOL_DEFAULT_SETTINGS,
    SvtWpAgentNextToolEndedError,
    SvtWpAgentNextToolReady,
    SvtWpAgentNextToolSettings,
} from './svt-wp-agent-next-tool.models'
import { svtWpAgentNextFakeToolCommand } from './testing'


/**
 * The tool process against the fake tool (`test/fake-tool/fake-tool.mjs`): the state that it keeps, the restarts, and
 * each step of the stop. The schedule of the restarts runs on a fake client with fake timers. A case that needs a
 * signal runs on Linux only.
 */
const LINUX = process.platform !== 'win32'

/** Short times, so that the cases are quick. */
const QUICK: SvtWpAgentNextToolSettings = {
    ...SVT_WP_AGENT_NEXT_TOOL_DEFAULT_SETTINGS,
    readyTimeoutMs: 5000,
    endWaitMs: 500,
    stopWaitMs: 800,
    termWaitMs: 800,
    killWaitMs: 5000,
    restartDelaysMs: [300, 600],
}

function configService(env: Record<string, string> = {}): ConfigService<SvtWpAgentNextConfig, true> {
    return new ConfigService(createSvtWpAgentNextConfig({
        SVT_WP_AGENT_NEXT_MACHINE_NAME: 'WPSIM',
        SVT_WP_AGENT_NEXT_KAFKA_BROKER: 'localhost:9185',
        SVT_WP_AGENT_NEXT_TOOL_COMMAND: svtWpAgentNextFakeToolCommand(),
        ...env,
    }))
}

const started: SvtWpAgentNextToolProcess[] = []
const folders: string[] = []
const savedEnv = { ...process.env }

/** A tool process with its own state, on the fake tool; `FAKE_TOOL_*` of `fakeEnv` are set for its child processes. */
function toolProcess(fakeEnv: Record<string, string> = {}, env: Record<string, string> = {}, settings = QUICK) {
    Object.assign(process.env, fakeEnv)
    const config = configService(env)
    const state = new SvtWpAgentNextStateService(config)
    const tool = new SvtWpAgentNextToolProcess(config, state, settings)
    started.push(tool)
    return { tool, state }
}

function file(name: string): string {
    const folder = mkdtempSync(join(tmpdir(), 'svt-wp-agent-next-429-'))
    folders.push(folder)
    return join(folder, name)
}

function linesOf<T>(path: string): T[] {
    return readFileSync(path, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as T)
}

async function running(state: SvtWpAgentNextStateService, restarts = 0): Promise<void> {
    await vi.waitFor(() => expect(state.current.tool).toMatchObject({ running: true, restarts }), { timeout: 8000 })
}

async function endedError(promise: Promise<unknown>): Promise<SvtWpAgentNextToolEndedError> {
    try {
        await promise
    }
    catch (error) {
        expect(error).toBeInstanceOf(SvtWpAgentNextToolEndedError)
        return error as SvtWpAgentNextToolEndedError
    }
    throw new Error('The promise did not reject')
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

afterEach(async () => {
    for (const tool of started.splice(0)) {
        await tool.stop()
    }
    for (const key of Object.keys(process.env)) {
        if (!(key in savedEnv)) {
            delete process.env[key]
        }
    }
    for (const folder of folders.splice(0)) {
        rmSync(folder, { recursive: true, force: true })
    }
})

describe('SvtWpAgentNextToolProcess', { timeout: 30_000 }, () => {

    // The process logs every start and end: quiet here.
    beforeAll(() => Logger.overrideLogger(false))
    afterAll(() => Logger.overrideLogger(['error', 'warn', 'log']))

    describe('the start and the state', () => {

        it('starts serve with its options, in the temporary folder, and the state says that it runs, with its version', async () => {
            const start = file('start.jsonl')
            const { tool, state } = toolProcess({ FAKE_TOOL_START: start }, {
                SVT_WP_AGENT_NEXT_TOOL_MOCK: 'true',
                SVT_WP_AGENT_NEXT_TOOL_LOG_LEVEL: 'debug',
                SVT_WP_AGENT_NEXT_TOOL_TESTING: 'true',
            })
            expect(state.current.unmet).toContain('toolRunning')

            tool.start()
            await running(state)

            expect(state.current.tool).toMatchObject({ running: true, version: '9.9.9', restarts: 0, lastExit: null })
            expect(Date.parse(state.current.tool.startedAt ?? '')).not.toBeNaN()
            expect(state.current.unmet).not.toContain('toolRunning')
            expect(tool.running).toBe(true)
            const [first] = linesOf<{ args: string[]; cwd: string; testing: string | null }>(start)
            expect(first.args).toEqual(['serve', '--mock', '--no-log-file', '--log-level', 'DEBUG'])
            expect(realpathSync(first.cwd)).toBe(realpathSync(tmpdir()))
            expect(first.testing).toBe('1')
        })

        it('gives the child no WPTOOL_TESTING and no --mock when they are off', async () => {
            const start = file('start.jsonl')
            const { tool, state } = toolProcess({ FAKE_TOOL_START: start }, { SVT_WP_AGENT_NEXT_TOOL_MOCK: 'false' })

            tool.start()
            await running(state)

            expect(linesOf<{ args: string[]; testing: string | null }>(start)[0]).toMatchObject({
                args: ['serve', '--no-log-file', '--log-level', 'INFO'],
                testing: null,
            })
        })

        it('refuses a request while the tool does not run', async () => {
            const { tool } = toolProcess()

            expect((await endedError(tool.request('ShowStatus'))).message).toBe('The tool is not running')
        })

        it('follows the status events: connected and since; the address of the event only while it is null', async () => {
            const { tool, state } = toolProcess()
            tool.start()
            await running(state)

            await tool.request('Initialize', { address: '192.0.2.10', port: 35555 })
            await vi.waitFor(() => expect(state.current.connection.connected).toBe(true))
            expect(state.current.connection).toMatchObject({ address: '192.0.2.10', port: 35555, addressChanged: false, lastError: null })
            expect(Date.parse(state.current.connection.since ?? '')).not.toBeNaN()
            expect(state.current.unmet).not.toContain('connected')

            await tool.request('Disconnect')
            await vi.waitFor(() => expect(state.current.connection.connected).toBe(false))
            expect(state.current.connection).toEqual({
                connected: false, address: null, port: null, since: null, addressChanged: false, lastError: null,
            })

            // What the agent asked for (#430 sets it with Initialize) stays; the simulator would report mock:0.
            state.update({ connection: { ...state.current.connection, address: '192.0.2.20', port: 35556 } })
            await tool.request('_Status', { connected: true, address: 'mock', port: 0 })
            await vi.waitFor(() => expect(state.current.connection.connected).toBe(true))
            expect(state.current.connection).toMatchObject({ address: '192.0.2.20', port: 35556 })
        })

        it('says that the connection was lost when it ends without Disconnect', async () => {
            const { tool, state } = toolProcess()
            tool.start()
            await running(state)
            await tool.request('Initialize', { address: '192.0.2.10', port: 35555 })

            await expect(tool.request('_Drop')).resolves.toMatchObject({ status: 'Error', error: { code: 503 } })

            await vi.waitFor(() => expect(state.current.connection).toMatchObject({
                connected: false,
                address: null,
                lastError: 'The connection to the machine was lost',
            }))
        })

    })

    describe('an exit that the agent did not ask for', () => {

        it('rejects the requests, says that SENTIO may be left in remote mode when connected, and starts the tool again', async () => {
            const { tool, state } = toolProcess()
            const starts: [string, number][] = []
            tool.onReady((ready, start) => starts.push([ready.version, start]))
            tool.start()
            await running(state)
            await tool.request('Initialize', { address: '192.0.2.10', port: 35555 })

            const error = await endedError(tool.request('_Crash', { code: 3 }))

            expect(error.exit?.code).toBe(3)
            expect(state.current.tool).toMatchObject({ running: false, restarts: 0, lastExit: { code: 3, signal: null } })
            expect(state.current.connection).toMatchObject({
                connected: false,
                lastError: 'The tool ended while connected (exit code 3): SENTIO may be left in remote mode. Connect again, or give it '
                    + 'back on its own screen.',
            })
            expect(state.current.unmet).toEqual(expect.arrayContaining(['toolRunning', 'connected']))
            await running(state, 1)
            expect(state.current.tool.lastExit).toMatchObject({ code: 3 })
            expect(state.current.connection.connected).toBe(false)
            expect(tool.startCount).toBe(2)
            // The number of the start tells the command list to run describe again (start > 1).
            expect(starts).toEqual([['9.9.9', 1], ['9.9.9', 2]])
        })

        it('says only that the tool ended when it was not connected', async () => {
            const { tool, state } = toolProcess()
            tool.start()
            await running(state)

            await endedError(tool.request('_Crash', { code: 3 }))

            expect(state.current.connection.lastError).toBe('The tool ended (exit code 3)')
        })

        it.runIf(LINUX)('names the signal of an exit by a signal', async () => {
            const { tool, state } = toolProcess()
            tool.start()
            await running(state)
            await tool.request('Initialize', { address: '192.0.2.10', port: 35555 })

            await endedError(tool.request('_Crash', { signal: 'SIGKILL' }))

            expect(state.current.tool.lastExit).toMatchObject({ code: null, signal: 'SIGKILL' })
            expect(state.current.connection.lastError).toMatch(/^The tool ended while connected \(signal SIGKILL\): /)
        })

        it('says that a start failed, and tries again', async () => {
            const { tool, state } = toolProcess({ FAKE_TOOL_EXIT_AT_START: '7' })

            tool.start()

            await vi.waitFor(() => expect(state.current.tool.lastExit).toMatchObject({ code: 7 }))
            expect(state.current.tool.running).toBe(false)
            expect(state.current.connection.lastError).toBe(
                'The tool did not start: it ended before it was ready (exit code 7): its lines in the log of the agent ([wptool]) say why',
            )
            delete process.env['FAKE_TOOL_EXIT_AT_START']
            await vi.waitFor(() => expect(state.current.tool.running).toBe(true), { timeout: 8000 })
            expect(state.current.tool.restarts).toBeGreaterThanOrEqual(1)
        })

        it('keeps the warning about remote mode through a failed restart and a second end, until a new connection', async () => {
            const { tool, state } = toolProcess()
            tool.start()
            await running(state)
            await tool.request('Initialize', { address: '192.0.2.10', port: 35555 })
            await endedError(tool.request('_Crash', { code: 3 }))
            const warning = state.current.connection.lastError
            expect(warning).toMatch(/^The tool ended while connected \(exit code 3\): SENTIO may be left in remote mode\./)

            // The restart (after 300 ms) fails.
            process.env['FAKE_TOOL_EXIT_AT_START'] = '7'
            await vi.waitFor(() => expect(state.current.tool.lastExit).toMatchObject({ code: 7 }), { timeout: 8000 })
            expect(state.current.connection.lastError).toBe(warning)
            delete process.env['FAKE_TOOL_EXIT_AT_START']
            await running(state, 2)

            // A second end, while not connected.
            await endedError(tool.request('_Crash', { code: 4 }))
            expect(state.current.tool.lastExit).toMatchObject({ code: 4 })
            expect(state.current.connection.lastError).toBe(warning)
            await running(state, 3)

            // A new connection clears it; an end after Disconnect says only that the tool ended.
            await tool.request('Initialize', { address: '192.0.2.10', port: 35555 })
            await vi.waitFor(() => expect(state.current.connection).toMatchObject({ connected: true, lastError: null }))
            await tool.request('Disconnect')
            await vi.waitFor(() => expect(state.current.connection.connected).toBe(false))
            await endedError(tool.request('_Crash', { code: 5 }))
            expect(state.current.connection.lastError).toBe('The tool ended (exit code 5)')
        })

    })

    describe('the stop', () => {

        it('step 1: an idle tool gets Shutdown and ends with exit code 0, and is not started again', async () => {
            const requests = file('requests.jsonl')
            const { tool, state } = toolProcess({ FAKE_TOOL_REQUESTS: requests })
            tool.start()
            await running(state)
            expect(tool.stopping).toBe(false)

            const stopping = tool.stop()
            // From the first step on: RestartTool (#430) must not start the tool again.
            expect(tool.stopping).toBe(true)
            await stopping

            expect(linesOf<{ command: string }>(requests).map(({ command }) => command)).toEqual(['Shutdown'])
            expect(state.current.tool).toMatchObject({ running: false, lastExit: { code: 0, signal: null } })
            expect(state.current.connection.lastError).toBe('The tool ended (exit code 0)')
            await sleep(QUICK.restartDelaysMs[0] + 300)
            expect(tool.startCount).toBe(1)
            expect(state.current.tool.running).toBe(false)
        })

        it('step 1 while a request runs: the waiting ones are rejected, only the input is closed, the reply comes', async () => {
            const requests = file('requests.jsonl')
            const { tool, state } = toolProcess({ FAKE_TOOL_REQUESTS: requests })
            tool.start()
            await running(state)
            const inFlight = tool.request('_Wait', { ms: 400 })
            const waiting = endedError(tool.request('_Echo'))

            await tool.stop()

            expect((await waiting).message).toBe('The agent stops: _Echo was not sent to the tool')
            await expect(inFlight).resolves.toEqual({ status: 'Success', data: { message: 'Waited 400 ms' } })
            expect(linesOf<{ command: string }>(requests).map(({ command }) => command)).toEqual(['_Wait'])
            expect(state.current.tool.lastExit).toMatchObject({ code: 0, signal: null })
        })

        it(`step 2 and 3: a tool that does not end is ended ${LINUX ? 'by SIGTERM to its group' : 'by taskkill'}`, async () => {
            const { tool, state } = toolProcess()
            tool.start()
            await running(state)
            const hanging = endedError(tool.request('_Hang'))
            const before = Date.now()

            await tool.stop()

            expect(Date.now() - before).toBeGreaterThanOrEqual(QUICK.stopWaitMs - 50)
            expect((await hanging).exit).toMatchObject(LINUX ? { code: 143, signal: null } : { code: 1 })
            expect(state.current.tool.running).toBe(false)
        })

        it('step 4: a tool that ignores SIGTERM is killed', async () => {
            const { tool, state } = toolProcess({ FAKE_TOOL_IGNORE_TERM: '1' })
            tool.start()
            await running(state)
            const hanging = endedError(tool.request('_Hang'))

            await tool.stop()

            expect((await hanging).exit).toMatchObject(LINUX ? { code: null, signal: 'SIGKILL' } : { code: 1 })
            expect(state.current.tool.running).toBe(false)
        })

        it('ends at once when the tool has ended already, and starts nothing that a crash had planned', async () => {
            const { tool, state } = toolProcess()
            tool.start()
            await running(state)
            await endedError(tool.request('_Crash', { code: 3 }))

            await tool.stop()

            await sleep(QUICK.restartDelaysMs[0] + 300)
            expect(tool.startCount).toBe(1)
            expect(state.current.tool.running).toBe(false)
        })

        it('terminate (the way of RestartTool) ends the tool and starts nothing by itself; start starts it again', async () => {
            const { tool, state } = toolProcess()
            tool.start()
            await running(state)

            await tool.terminate()

            expect(state.current.tool.running).toBe(false)
            expect(state.current.tool.lastExit).toMatchObject(LINUX ? { code: 143 } : { code: 1 })
            await sleep(QUICK.restartDelaysMs[0] + 300)
            expect(tool.startCount).toBe(1)
            tool.start()
            await running(state, 1)
        })

    })

    describe('the schedule of the restarts', () => {

        /** A client that the spec drives by hand: it starts, ends and gets ready on request. */
        class FakeClient {

            isReady = false
            hasEnded = false
            readonly pid = 4242
            readonly busyWith = null
            private readyListener?: (ready: SvtWpAgentNextToolReady) => void
            private exitListener?: (exit: { code: number | null; signal: string | null; at: string }) => void

            onReady(listener: (ready: SvtWpAgentNextToolReady) => void): () => void {
                this.readyListener = listener
                return () => undefined
            }

            onStatus(): () => void {
                return () => undefined
            }

            onExit(listener: (exit: { code: number | null; signal: string | null; at: string }) => void): () => void {
                this.exitListener = listener
                return () => undefined
            }

            startReason(): string {
                return 'it ended before it was ready (exit code 1)'
            }

            ready(): void {
                this.isReady = true
                this.readyListener?.({ tool: 'fake', version: '1.0.0', contract: '0.1' })
            }

            exit(): void {
                this.isReady = false
                this.hasEnded = true
                this.exitListener?.({ code: 1, signal: null, at: new Date().toISOString() })
            }

        }

        class ScheduledToolProcess extends SvtWpAgentNextToolProcess {

            readonly clients: FakeClient[] = []

            protected override createClient(): SvtWpAgentNextToolClient {
                const client = new FakeClient()
                this.clients.push(client)
                return client as unknown as SvtWpAgentNextToolClient
            }

        }

        afterEach(() => {
            vi.useRealTimers()
        })

        it('starts the tool again after 1 s, 2 s, 5 s, 10 s, then every 30 s; a run of 60 s starts the schedule again', () => {
            vi.useFakeTimers()
            const config = configService()
            const state = new SvtWpAgentNextStateService(config)
            const tool = new ScheduledToolProcess(config, state, SVT_WP_AGENT_NEXT_TOOL_DEFAULT_SETTINGS)
            const last = () => tool.clients[tool.clients.length - 1]
            const waitsUntilNextStart = (ms: number) => {
                const before = tool.clients.length
                vi.advanceTimersByTime(ms - 1)
                expect(tool.clients, `before ${ms} ms`).toHaveLength(before)
                vi.advanceTimersByTime(1)
                expect(tool.clients, `after ${ms} ms`).toHaveLength(before + 1)
            }

            tool.start()
            last().ready()
            last().exit()
            for (const ms of [1000, 2000, 5000, 10_000, 30_000, 30_000]) {
                waitsUntilNextStart(ms)
                // A start that fails (no ready) counts as one of the row.
                last().exit()
            }
            expect(state.current.tool.restarts).toBe(6)

            waitsUntilNextStart(30_000)
            last().ready()
            vi.advanceTimersByTime(59_999)
            last().exit()
            waitsUntilNextStart(30_000)
            last().ready()
            vi.advanceTimersByTime(60_000)
            last().exit()
            waitsUntilNextStart(1000)
            last().exit()
            waitsUntilNextStart(2000)

            expect(state.current.tool.restarts).toBe(tool.clients.length - 1)
            tool.onApplicationShutdown()
        })

    })

})
