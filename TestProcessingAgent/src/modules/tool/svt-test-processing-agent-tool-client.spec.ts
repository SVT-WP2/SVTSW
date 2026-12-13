// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { SvtTestProcessingAgentToolClient, SvtTestProcessingAgentToolClientOptions } from './svt-test-processing-agent-tool-client'
import { SvtTestProcessingAgentToolEndedError, SvtTestProcessingAgentToolProgress } from './svt-test-processing-agent-tool.models'


const FAKE = resolve(__dirname, '../../../test/fake-test-tool/fake-test-tool.mjs')
const SERVE = ['serve', '--no-log-file', '--log-level', 'INFO', '--abort-at-end-of-input']
const LINUX = process.platform !== 'win32'

function isAlive(pid: number): boolean {
    try {
        process.kill(pid, 0)
        return true
    }
    catch {
        return false
    }
}

/** A tool of a few lines of Node (`node -e <script> serve ...`), for the lines that the fake test tool never writes. */
function script(lines: string[]): string[] {
    return [process.execPath, '-e', lines.join('\n')]
}

/**
 * One run of a test tool in serve mode (#475), with the fake test tool (`test/fake-test-tool/`) and small scripts: the
 * start and its profile, the request with its progress, the abort beside it, the lines, the end of the tool.
 */
describe('SvtTestProcessingAgentToolClient', () => {

    let cwd: string
    let lines: string[]
    let clients: SvtTestProcessingAgentToolClient[]

    function start(words: string[], options: Partial<SvtTestProcessingAgentToolClientOptions> = {}): SvtTestProcessingAgentToolClient {
        const client = SvtTestProcessingAgentToolClient.start({
            family: 'Fake',
            words,
            args: SERVE,
            cwd,
            env: process.env,
            logger: {
                log: (message) => lines.push(`log ${message}`),
                warn: (message) => lines.push(`warn ${message}`),
                error: (message) => lines.push(`error ${message}`),
                debug: (message) => lines.push(`debug ${message}`),
            },
            readyTimeoutMs: 2000,
            endWaitMs: 300,
            profile: 'test/0.1',
            ...options,
        })
        clients.push(client)
        return client
    }

    function runTest(config: Record<string, unknown>): Record<string, unknown> {
        return { testType: 'Run', testConfig: JSON.stringify(config), setupConfig: '{}', dut: { name: 'X' }, outputDir: join(cwd, 'out') }
    }

    beforeEach(() => {
        cwd = mkdtempSync(join(tmpdir(), 'svt-tpa-client-'))
        lines = []
        clients = []
    })

    afterEach(async () => {
        for (const client of clients) {
            await client.kill()
            await client.waitForEnd(2000)
        }
        rmSync(cwd, { recursive: true, force: true })
    })

    it('starts <words> serve ... in the folder it is given, and is ready with the ready event of the profile', async () => {
        const client = start([process.execPath, FAKE, '--family=Fake'])

        await expect(client.ready).resolves.toEqual({ tool: 'fake-test-tool', version: '9.9.9', contract: '0.2', profiles: ['test/0.1'] })

        expect(client.isReady).toBe(true)
        const started = JSON.parse(readFileSync(join(cwd, 'fake-start.json'), 'utf8')) as { args: string[]; cwd: string }
        expect(started).toMatchObject({ args: ['--family=Fake', ...SERVE], cwd })
        await new Promise((done) => setTimeout(done, 50))
        expect(lines).toContainEqual('debug [Fake] status: {"event":"status","data":{}}')
    })

    it('fails the start and kills the tool when its ready event has not the profile', async () => {
        const client = start([process.execPath, FAKE, '--ready=no-profile'])

        await expect(client.ready).rejects.toThrow('its ready event does not name the profile test/0.1 (it names none)')
        expect(await client.waitForEnd(2000)).toBe(true)
        expect(client.isReady).toBe(false)
        expect(client.startReason()).toBe('its ready event does not name the profile test/0.1 (it names none)')
        expect(lines).toContainEqual('warn [Fake] The tool did not start: its ready event does not name the profile test/0.1 (it names '
            + 'none). It is killed')
    })

    it('fails the start and kills the tool when no ready event comes in time', async () => {
        const client = start([process.execPath, FAKE, '--ready=none'], { readyTimeoutMs: 300 })

        await expect(client.ready).rejects.toThrow('it sent no ready event within 0.3 s')
        expect(await client.waitForEnd(2000)).toBe(true)
        expect(isAlive(client.pid!)).toBe(false)
    })

    it('says why when the program cannot be found, or ends before it is ready', async () => {
        const missing = start(['/nonexistent/svt-tool'])
        await expect(missing.ready).rejects.toThrow('the program /nonexistent/svt-tool was not found: check '
            + 'SVT_TEST_PROCESSING_AGENT_TOOLS')
        expect(missing.hasEnded).toBe(true)

        const early = start([process.execPath, FAKE, '--ready=exit'])
        await expect(early.ready).rejects.toThrow('it ended before it was ready (exit code 4): its lines in the log of the agent ([Fake]) '
            + 'say why')
        expect(lines).toContainEqual('error [Fake] 2026-12-12 10:00:00,000 ERROR fake-test-tool: exit before ready')
    })

    it('sends one request with the id it is given, gives its progress events to the listener, and resolves with the reply', async () => {
        const client = start([process.execPath, FAKE])
        await client.ready
        const progress: SvtTestProcessingAgentToolProgress[] = []

        const onProgress = (data: SvtTestProcessingAgentToolProgress) => progress.push(data)
        const reply = await client.request('RunTest', runTest({ steps: 3, stepMs: 10 }), { id: 'test-5', onProgress })

        expect(reply).toMatchObject({ status: 'Success', data: { resultStatus: 'SUCCESS', message: 'Run SUCCESS' } })
        expect(progress).toEqual([
            { step: 1, totalSteps: 3, percent: 33.3, message: 'step 1' },
            { step: 2, totalSteps: 3, percent: 66.7, message: 'step 2' },
            { step: 3, totalSteps: 3, percent: 100, message: 'step 3' },
        ])
        expect(lines).toContainEqual('debug [Fake] → RunTest test-5')
        expect(lines).toContainEqual('debug [Fake] ← RunTest test-5 Success')
    })

    it('refuses a second request while one is in flight, and writes the abort at once beside it', async () => {
        const client = start([process.execPath, FAKE])
        await client.ready
        const pending = client.request('RunTest', runTest({ steps: 100, stepMs: 20 }), { id: 'test-6' })

        await expect(client.sendShutdown()).rejects.toThrow('The tool runs RunTest: Shutdown was not sent')
        expect(client.busyWith).toBe('RunTest')
        client.abort('test-6')

        await expect(pending).resolves.toMatchObject({ status: 'Success', data: { resultStatus: 'CANCELLED' } })
        expect(lines).toContainEqual('log [Fake] 2026-12-12 10:00:00,000 INFO fake-test-tool: abort of test-6')
        expect(client.busyWith).toBeNull()
        await expect(client.sendShutdown()).resolves.toMatchObject({ status: 'Success' })
        expect(await client.ended).toMatchObject({ code: 0, signal: null })
    })

    it('rejects the request in flight with the exit of the tool when the tool ends without a reply', async () => {
        const client = start([process.execPath, FAKE])
        await client.ready

        const error: unknown = await client.request('RunTest', runTest({ reply: 'exit', exitAtStep: 1, exitCode: 3 }))
            .catch((caught: unknown) => caught)

        expect(error).toBeInstanceOf(SvtTestProcessingAgentToolEndedError)
        expect(error).toMatchObject({ command: 'RunTest', exit: { code: 3, signal: null }, message: 'The tool ended before the reply to '
            + 'RunTest (exit code 3)' })
        await expect(client.request('RunTest', {})).rejects.toThrow('The tool is not running (it ended: exit code 3)')
    })

    it('logs each line of the error output marked with the family, at the level of the line', async () => {
        const client = start([process.execPath, FAKE])
        await client.ready

        await client.request('RunTest', runTest({ logLine: { level: 'WARNING', text: 'a warning' } }))
        await client.request('RunTest', { ...runTest({ logLine: { level: 'ERROR', text: 'an error' } }), outputDir: join(cwd, 'out2') })

        expect(lines).toContainEqual('warn [Fake] 2026-12-12 10:00:00,000 WARNING fake-test-tool: a warning')
        expect(lines).toContainEqual('error [Fake] 2026-12-12 10:00:00,000 ERROR fake-test-tool: an error')
        const id = lines.find((line) => line.startsWith('debug [Fake] → RunTest'))!.split(' ').pop()!
        expect(lines).toContainEqual(`log [Fake] 2026-12-12 10:00:00,000 INFO fake-test-tool: RunTest ${id}`)
    })

    it('drops lines that are not of the contract, and replies and progress of another request, and reads on', async () => {
        const client = start(script([
            'const out = (line) => process.stdout.write(line + "\\n")',
            'out(JSON.stringify({ event: "ready", tool: "t", version: "1", contract: "0.2", profiles: ["test/0.1"] }))',
            'process.stdin.on("data", (chunk) => {',
            '  const request = JSON.parse(chunk.toString().split("\\n")[0])',
            '  out("not json"); out("[1]"); out(JSON.stringify({ what: 1 })); out(JSON.stringify({ event: "news" }))',
            '  out(JSON.stringify({ id: "other", event: "progress", data: { step: 9 } }))',
            '  out(JSON.stringify({ id: "other", status: "Success", data: {} }))',
            '  const reply = JSON.stringify({ id: request.id, status: "Success", data: { message: "Grüße ✅" } }) + "\\n"',
            '  const bytes = Buffer.from(reply); const cut = bytes.indexOf(Buffer.from("✅")) + 1',
            '  process.stdout.write(bytes.subarray(0, cut)); setTimeout(() => process.stdout.write(bytes.subarray(cut)), 50)',
            '})',
        ]))
        await client.ready
        const progress: unknown[] = []

        const reply = await client.request('RunTest', {}, { id: 'mine', onProgress: (data) => progress.push(data) })

        expect(reply).toEqual({ status: 'Success', data: { message: 'Grüße ✅' } })
        expect(progress).toEqual([])
        expect(lines).toContainEqual('error [Fake] A line of the tool that is not JSON, dropped: not json')
        expect(lines).toContainEqual('error [Fake] A line of the tool that is not a JSON object, dropped: [1]')
        expect(lines).toContainEqual('error [Fake] A line of the tool that is neither an event nor a reply, dropped: {"what":1}')
        expect(lines).toContainEqual('warn [Fake] An event of the tool that the agent does not know, dropped: {"event":"news"}')
        expect(lines).toContainEqual('debug [Fake] A progress event of no request in flight, dropped: '
            + '{"id":"other","event":"progress","data":{"step":9}}')
        expect(lines).toContainEqual('error [Fake] A reply of the tool to no request in flight, dropped: '
            + '{"id":"other","status":"Success","data":{}}')
    })

    it('ends the tool by the end of its input, by SIGTERM to its group, or by the kill of its tree', async () => {
        const byInput = start([process.execPath, FAKE])
        await byInput.ready
        byInput.closeInput()
        expect(await byInput.waitForEnd(2000)).toBe(true)
        expect(await byInput.ended).toMatchObject({ code: 0 })

        const byKill = start([process.execPath, FAKE])
        await byKill.ready
        await byKill.kill()
        expect(await byKill.waitForEnd(2000)).toBe(true)
        expect(isAlive(byKill.pid!)).toBe(false)

        if (LINUX) {
            const byTerm = start([process.execPath, FAKE])
            await byTerm.ready
            expect(byTerm.terminate()).toBe(true)
            expect(await byTerm.ended).toMatchObject({ code: 143 })
        }
    })

    it.skipIf(!LINUX)('kills what the tool started that still runs in its group after its end', async () => {
        const client = start(script([
            'const { spawn } = require("node:child_process")',
            'process.stdout.write(JSON.stringify({ event: "ready", tool: "t", version: "1", contract: "0.2", profiles: ["test/0.1"] }) + '
                + '"\\n")',
            'const child = spawn(process.execPath, ["-e", "setTimeout(() => undefined, 30000)"], { stdio: ["ignore", "inherit", "inherit"] '
                + '})',
            'child.on("spawn", () => { process.stderr.write("child " + child.pid + "\\n"); setTimeout(() => process.exit(5), 100) })',
        ]))
        await client.ready

        const exit = await client.ended

        expect(exit).toMatchObject({ code: 5 })
        const childPid = Number(lines.find((line) => line.startsWith('log [Fake] child '))!.split(' ').pop())
        expect(lines).toContainEqual('warn [Fake] Processes of the tool\'s group still run after its end (exit code 5): they are killed')
        await new Promise((done) => setTimeout(done, 100))
        expect(isAlive(childPid)).toBe(false)
    })

})
