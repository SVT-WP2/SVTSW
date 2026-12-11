import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'

import { EpicWpAgentCommand, SvtUserRole } from 'svt-ts-types'
import { SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import { svtWpAgentNextToolCommandWords } from '../../src/config'
import { svtWpAgentNextReplyProblems } from '../../src/modules/contract'
import { SvtWpAgentNextFakeDbClient } from '../../src/modules/db/testing'
import mockDescribe from '../../src/modules/mock/data/wptool-describe.json'
import { SvtWpAgentNextToolReply, SvtWpAgentNextToolStatus } from '../../src/modules/tool'
import { SvtWpAgentNextTestAgent } from '../utils'


/**
 * The agent with the real tool (#429): `python -m wptool serve --mock` with `SVT_WP_AGENT_NEXT_TOOL_TESTING=true`, in an
 * agent on the broker of `.env.test` (`SVT_WP_AGENT_NEXT_E2E_KAFKA=1`, as the other specs). It needs Python 3.12 with the
 * tool installed: `cd WPTool && python -m pip install -r requirements.txt`. `SVT_WP_AGENT_NEXT_E2E_TOOL_COMMAND` names
 * another program, as `SVT_WP_AGENT_NEXT_TOOL_COMMAND` does (a JSON list for a path with a space: a venv on Windows).
 *
 * When the tool cannot be started the spec is skipped with a message; when `CI` is set it fails instead, so that it
 * never passes in CI without running.
 */
const TOOL_COMMAND = process.env['SVT_WP_AGENT_NEXT_E2E_TOOL_COMMAND'] ?? '["python", "-m", "wptool"]'
const WORDS = svtWpAgentNextToolCommandWords(TOOL_COMMAND)
const LINUX = process.platform !== 'win32'

type Describe = { version: string; commands: { name: string }[] }

/** `<tool> describe`, run here as the agent runs it: the JSON, or why it failed. */
function describeOfTool(testing: boolean): { describe: Describe } | { error: string } {
    const run = spawnSync(WORDS[0], [...WORDS.slice(1), 'describe'], {
        encoding: 'utf8',
        timeout: 60_000,
        windowsHide: true,
        env: { ...process.env, WPTOOL_TESTING: testing ? '1' : '0' },
    })
    if (run.error) {
        return { error: run.error.message }
    }
    if (run.status !== 0) {
        return { error: `exit code ${String(run.status)}: ${run.stderr.trim().split(/\r?\n/).pop() ?? ''}` }
    }
    try {
        return { describe: JSON.parse(run.stdout) as Describe }
    }
    catch {
        return { error: 'it printed no JSON' }
    }
}

const withBroker = process.env['SVT_WP_AGENT_NEXT_E2E_KAFKA'] === '1'
const probe = withBroker ? describeOfTool(false) : null
if (probe && 'error' in probe) {
    const message = `The tool spec needs the tool: "${WORDS.join(' ')} describe" failed (${probe.error}). Install it with Python 3.12: `
        + 'cd WPTool && python -m pip install -r requirements.txt; or name its program in SVT_WP_AGENT_NEXT_E2E_TOOL_COMMAND.'
    if (process.env['CI']) {
        throw new Error(message)
    }
    console.warn(`The tool spec is SKIPPED. ${message}`)
}
const describeWithTool = probe && !('error' in probe) ? describe : describe.skip

const RUN = randomUUID().slice(0, 6).toUpperCase()
const TOOL_ENV = {
    SVT_WP_AGENT_NEXT_TOOL_COMMAND: TOOL_COMMAND,
    SVT_WP_AGENT_NEXT_TOOL_MOCK: 'true',
    SVT_WP_AGENT_NEXT_TOOL_TESTING: 'true',
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function data(reply: SvtWpAgentNextToolReply): Record<string, unknown> {
    if (reply.status !== 'Success') {
        throw new Error(`Not a success: ${JSON.stringify(reply)}`)
    }
    return reply.data as Record<string, unknown>
}

describeWithTool('the agent with the real tool (e2e: wptool serve --mock, a real broker)', { timeout: 90_000 }, () => {

    const machineName = `WPE2E-TOOL-${RUN}`
    const statuses: { status: SvtWpAgentNextToolStatus; after: string | null }[] = []
    let agent: SvtWpAgentNextTestAgent

    async function running(restarts: number): Promise<void> {
        await vi.waitFor(
            () => expect(agent.state.current.tool).toMatchObject({ running: true, restarts }),
            { timeout: 30_000, interval: 100 },
        )
    }

    async function connected(value: boolean): Promise<void> {
        await vi.waitFor(() => expect(agent.state.current.connection.connected).toBe(value), { timeout: 10_000, interval: 50 })
    }

    beforeAll(async () => {
        agent = await SvtWpAgentNextTestAgent.start(machineName, new SvtWpAgentNextFakeDbClient(), TOOL_ENV)
        agent.tool.onStatus((status, after) => statuses.push({ status, after }))
        await running(0)
    }, 120_000)

    afterAll(async () => {
        await agent?.stop().catch(() => undefined)
    })

    it('starts the tool: ready with its version, then a status event that it is not connected', async () => {
        expect(agent.state.current.tool.version).toMatch(/^\d+\.\d+\.\d+/)
        expect(agent.state.current.tool.version).toBe(probe && 'describe' in probe ? probe.describe.version : null)
        await vi.waitFor(() => expect(statuses[0]).toEqual({ status: { machine: null, proberConnected: false }, after: null }))
        expect(agent.state.current.connection.connected).toBe(false)
    })

    it('answers GetCommands through the dispatcher: describe without the three, the three of the agent, the test commands', async () => {
        await vi.waitFor(() => expect(agent.commands.everWorked).toBe(true), { timeout: 30_000 })
        const testing = describeOfTool(true)
        if ('error' in testing) {
            throw new Error(testing.error)
        }

        const reply = await agent.dispatcher.handle({
            type: SvtWpAgentNextKafka.MessageType.GetCommands,
            data: { wpMachineName: machineName },
            userId: undefined,
            correlationId: null,
            receivedAt: new Date(),
        })

        expect(svtWpAgentNextReplyProblems(SvtWpAgentNextKafka.MessageType.GetCommands, reply)).toEqual([])
        const list = reply.data as SvtWpAgentNextKafka.GetCommandsReplyMessageData
        expect(list.toolVersion).toBe(testing.describe.version)
        const expected = testing.describe.commands.map(({ name }) => name)
            .filter((name) => !['Shutdown', 'Initialize', 'Disconnect'].includes(name))
        expect(list.commands.filter(({ origin }) => origin === 'tool').map(({ name }) => name).sort()).toEqual(expected.sort())
        expect(list.commands.filter(({ origin }) => origin === 'agent').map(({ name }) => name)).toEqual(['RestartTool'])
        // The real tool's levels: a raw command needs at least Expert in the list (#464).
        expect(list.commands.filter(({ origin, level }) => origin === 'tool' && level === SvtUserRole.User)).toEqual([])
        const testCommands = list.commands.filter(({ name }) => name.startsWith('_'))
        expect(testCommands.map(({ name }) => name)).toEqual(expect.arrayContaining(['_Sim', '_Wait']))
        expect(new Set(testCommands.map(({ group }: EpicWpAgentCommand) => group))).toEqual(new Set(['Testing']))
    })

    it('has the mock\'s copy of describe equal to the describe of this tool, so that the copy does not fall behind', () => {
        expect(probe && 'describe' in probe ? probe.describe : null).toEqual(mockDescribe)
    })

    it('runs ShowStatus, connects with Initialize (status event), moves, and disconnects', async () => {
        expect(data(await agent.tool.request('ShowStatus'))).toMatchObject({ proberConnected: false })

        expect(data(await agent.tool.request('Initialize'))).toMatchObject({ message: 'Initialized mock:0' })
        await connected(true)
        expect(statuses[statuses.length - 1])
            .toEqual({ status: { machine: { address: 'mock', port: 0 }, proberConnected: true }, after: 'Initialize' })
        expect(agent.state.current.connection).toMatchObject({ address: 'mock', port: 0, lastError: null })

        expect(data(await agent.tool.request('MoveChuckSeparation'))).toHaveProperty('facts')
        expect(data(await agent.tool.request('MoveChuckXY', { x: 10, y: 10, position: 'Relative' }))).toMatchObject({
            message: 'Moved chuck to x=10.0, y=10.0',
        })

        await agent.tool.request('Disconnect')
        await connected(false)
        expect(agent.state.current.connection).toMatchObject({ address: null, lastError: null })
        expect(statuses[statuses.length - 1].after).toBe('Disconnect')
    })

    it('passes a wrong parameter on as an Error reply with 400, and the next request works', async () => {
        await expect(agent.tool.request('MoveChuckXY', { x: 'far', y: 0, position: 'Relative' })).resolves.toEqual({
            status: 'Error',
            error: { code: 400, message: 'Invalid type for \'x\': expected number' },
        })

        expect(data(await agent.tool.request('ShowStatus', { facts: false }))).toHaveProperty('proberConnected')
    })

    it('says that the connection was lost when ShowStatus finds it dead (_Sim dropConnection), and connects again', async () => {
        await agent.tool.request('Initialize')
        await connected(true)

        expect(data(await agent.tool.request('_Sim', { action: 'dropConnection' }))).toHaveProperty('message')
        expect(data(await agent.tool.request('ShowStatus'))).toMatchObject({ proberConnected: false })

        await connected(false)
        expect(agent.state.current.connection.lastError).toBe('The connection to the machine was lost')
        expect(statuses[statuses.length - 1])
            .toEqual({ status: { machine: { address: 'mock', port: 0 }, proberConnected: false }, after: 'ShowStatus' })

        await agent.tool.request('_Sim', { action: 'restore' })
        await agent.tool.request('Initialize')
        await connected(true)
        expect(agent.state.current.connection.lastError).toBeNull()
    })

    it('shows a tool that was killed, starts it again, and Initialize works', async () => {
        const pid = agent.tool.pid
        expect(pid).toBeGreaterThan(0)

        process.kill(pid ?? 0, 'SIGKILL')

        await vi.waitFor(() => expect(agent.state.current.tool.running).toBe(false), { timeout: 10_000, interval: 20 })
        expect(agent.state.current.tool.lastExit).toMatchObject(LINUX ? { code: null, signal: 'SIGKILL' } : { signal: null })
        expect(agent.state.current.connection.connected).toBe(false)
        expect(agent.state.current.connection.lastError)
            .toMatch(/^The tool ended while connected \(.+\): SENTIO may be left in remote mode\./)
        expect(agent.state.current.unmet).toEqual(expect.arrayContaining(['toolRunning', 'connected']))

        await running(1)
        expect(data(await agent.tool.request('Initialize'))).toMatchObject({ message: 'Initialized mock:0' })
        await connected(true)
    })

    it('lets a command end when the agent stops during it: its reply comes, then the tool ends with exit code 0', async () => {
        const waiting = agent.tool.request('_Wait', { seconds: 2 })
        await sleep(500)

        const stopping = agent.stop()

        // The tool writes the seconds as a float: `Waited 2.0 s`.
        const waited = expect.stringMatching(/^Waited 2(\.0)? s$/) as string
        await expect(waiting).resolves.toEqual({ status: 'Success', data: { message: waited } })
        await stopping
        expect(agent.state.current.tool).toMatchObject({ running: false, lastExit: { code: 0, signal: null } })
    })

    it('stops an idle tool with exit code 0', async () => {
        const idle = await SvtWpAgentNextTestAgent.start(`${machineName}-IDLE`, new SvtWpAgentNextFakeDbClient(), TOOL_ENV)
        try {
            await vi.waitFor(() => expect(idle.state.current.tool.running).toBe(true), { timeout: 30_000, interval: 100 })
        }
        finally {
            await idle.stop()
        }

        expect(idle.state.current.tool).toMatchObject({ running: false, restarts: 0, lastExit: { code: 0, signal: null } })
        expect(idle.state.current.connection.lastError).toBe('The tool ended (exit code 0)')
    })

})
