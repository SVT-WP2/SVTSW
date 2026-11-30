// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { SvtWpAgentNextToolClient } from './svt-wp-agent-next-tool-client'
import {
    SvtWpAgentNextToolEndedError,
    SvtWpAgentNextToolProgress,
    SvtWpAgentNextToolReply,
    SvtWpAgentNextToolStatus,
} from './svt-wp-agent-next-tool.models'
import { SvtWpAgentNextRecordingLogger, svtWpAgentNextFakeToolWords } from './testing'


/**
 * The client of the JSON lines against the fake tool (`test/fake-tool/fake-tool.mjs`), a real child process: every rule
 * of #429 has a case. They run on Windows and on Linux; a case that needs a signal runs on Linux only.
 */
const LINUX = process.platform !== 'win32'

type Started = {
    client: SvtWpAgentNextToolClient
    logger: SvtWpAgentNextRecordingLogger
    statuses: { status: SvtWpAgentNextToolStatus; after: string | null }[]
}

const clients: SvtWpAgentNextToolClient[] = []
const folders: string[] = []

function start(env: Record<string, string> = {}, options: { words?: string[]; readyTimeoutMs?: number; endWaitMs?: number } = {}): Started {
    const logger = new SvtWpAgentNextRecordingLogger()
    const client = SvtWpAgentNextToolClient.start({
        words: options.words ?? svtWpAgentNextFakeToolWords(),
        args: ['serve', '--no-log-file', '--log-level', 'INFO'],
        env: { ...process.env, ...env },
        logger,
        readyTimeoutMs: options.readyTimeoutMs ?? 10_000,
        endWaitMs: options.endWaitMs ?? 2_000,
    })
    const statuses: Started['statuses'] = []
    client.onStatus((status, after) => statuses.push({ status, after }))
    clients.push(client)
    return { client, logger, statuses }
}

async function ready(env: Record<string, string> = {}): Promise<Started> {
    const started = start(env)
    await started.client.ready
    return started
}

/** A file where the fake tool writes one line per request that it read. */
function requestsFile(): string {
    const folder = mkdtempSync(join(tmpdir(), 'svt-wp-agent-next-429-'))
    folders.push(folder)
    return join(folder, 'requests.jsonl')
}

function requestsIn(file: string): { command: string; early: boolean }[] {
    return readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { command: string; early: boolean })
}

function success(reply: SvtWpAgentNextToolReply): Record<string, unknown> {
    if (reply.status !== 'Success') {
        throw new Error(`Not a success: ${JSON.stringify(reply)}`)
    }
    return reply.data as Record<string, unknown>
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

afterEach(async () => {
    for (const client of clients.splice(0)) {
        if (!client.hasEnded) {
            client.closeInput()
            if (!(await client.waitForEnd(2000))) {
                await client.kill()
                await client.waitForEnd(5000)
            }
        }
    }
    for (const folder of folders.splice(0)) {
        rmSync(folder, { recursive: true, force: true })
    }
})

describe('SvtWpAgentNextToolClient', { timeout: 20_000 }, () => {

    describe('the start', () => {

        it('waits for ready, which gives the version, and hears the first status event', async () => {
            const { client, statuses } = start()

            await expect(client.ready).resolves.toEqual({ tool: 'fake-tool', version: '9.9.9', contract: '0.1' })
            expect(client.isReady).toBe(true)
            expect(client.pid).toBeGreaterThan(0)
            await vi.waitFor(() => expect(statuses).toEqual([{ status: { machine: null, proberConnected: false }, after: null }]))
        })

        it('takes a ready that comes late, within the limit', async () => {
            const { client } = start({ FAKE_TOOL_READY_DELAY_MS: '400' }, { readyTimeoutMs: 5000 })

            await expect(client.ready).resolves.toMatchObject({ version: '9.9.9' })
        })

        it('kills the process when ready does not come in time: the start counts as failed', async () => {
            const { client, logger } = start({ FAKE_TOOL_NO_READY: '1' }, { readyTimeoutMs: 500 })

            await expect(client.ready).rejects.toThrow('The tool was not ready within 0.5 s')
            const exit = await client.ended
            expect(client.isReady).toBe(false)
            expect(client.startReason()).toBe('it sent no ready event within 0.5 s')
            expect(logger.of('warn')).toContain('The tool sent no ready event within 0.5 s: it is killed')
            if (LINUX) {
                expect(exit.signal).toBe('SIGKILL')
            }
        })

        it('fails a start that ends before ready, with its exit code, and logs its error output', async () => {
            const { client, logger } = start({ FAKE_TOOL_EXIT_AT_START: '7' })

            await expect(client.ready).rejects.toThrow(
                'The tool did not start: it ended before it was ready (exit code 7): its lines in the log of the agent ([wptool]) say why',
            )
            expect((await client.ended).code).toBe(7)
            expect(logger.of('error')).toContain('[wptool] 2026-11-30 12:00:00,000 ERROR fake-tool: exit at start')
        })

        it('fails the start of a program that cannot run, without a process', async () => {
            const { client } = start({}, { words: ['no-such-program-of-ticket-429'] })

            await expect(client.ready).rejects.toThrow(
                'The tool did not start: the program no-such-program-of-ticket-429 was not found: check SVT_WP_AGENT_NEXT_TOOL_COMMAND',
            )
            await expect(client.ended).resolves.toMatchObject({ code: null, signal: null })
            await expect(endedError(client.request('ShowStatus'))).resolves.toMatchObject({ command: 'ShowStatus' })
        })

        it('refuses a request before ready', async () => {
            const { client } = start({ FAKE_TOOL_READY_DELAY_MS: '500' })

            const error = await endedError(client.request('ShowStatus'))

            expect(error.message).toBe('The tool is not running: it has not started yet')
            await client.ready
        })

    })

    describe('the requests', () => {

        it('resolves with the reply; an Error reply is a value', async () => {
            const { client } = await ready()

            expect(success(await client.request('Initialize', { address: '192.0.2.10', port: 35555 })))
                .toEqual({ message: 'Initialized 192.0.2.10:35555' })
            await expect(client.request('Nope'))
                .resolves.toEqual({ status: 'Error', error: { code: 404, message: 'Unknown command: Nope' } })
        })

        it('writes one request at a time: callers that come early wait, in order', async () => {
            const file = requestsFile()
            const { client } = await ready({ FAKE_TOOL_REQUESTS: file })
            const order: string[] = []
            const send = (command: string, params: Record<string, unknown>) =>
                client.request(command, params).then((reply) => {
                    order.push(`${command} ${JSON.stringify(success(reply)['params'] ?? null)}`)
                })

            await Promise.all([send('_Wait', { ms: 300 }), send('_Echo', { n: 1 }), send('_Echo', { n: 2 })])

            expect(order).toEqual(['_Wait null', '_Echo {"n":1}', '_Echo {"n":2}'])
            expect(requestsIn(file)).toEqual([
                { command: '_Wait', early: false },
                { command: '_Echo', early: false },
                { command: '_Echo', early: false },
            ])
        })

        it('gives a reply without id to the request in flight (the tool could not read it), and the next one works', async () => {
            const { client, logger } = await ready()

            await expect(client.request('_NoId'))
                .resolves.toEqual({ status: 'Error', error: { code: 400, message: 'The line is not JSON: fake' } })

            const unread = /^The tool could not read the request .* \(_NoId\): The line is not JSON: fake$/
            expect(logger.of('error').some((line) => unread.test(line))).toBe(true)
            expect(success(await client.request('_Echo', { n: 1 }))).toMatchObject({ params: { n: 1 } })
        })

        it('drops a reply with another id, and waits for the right one', async () => {
            const { client, logger } = await ready()

            expect(success(await client.request('_WrongId'))).toEqual({ message: 'The right one' })
            const dropped = logger.of('error').filter((line) => line.startsWith('A reply of the tool to no request in flight, dropped:'))
            expect(dropped).toHaveLength(1)
        })

        it('drops the lines that are not protocol lines, and reads on', async () => {
            const { client, logger, statuses } = await ready()

            expect(success(await client.request('_Garbage'))).toEqual({ message: 'Garbage sent' })

            expect(logger.of('error')).toEqual([
                'A line of the tool that is not JSON, dropped: this is not JSON',
                'A line of the tool that is not a JSON object, dropped: [1, 2, 3]',
                'A line of the tool that is not a JSON object, dropped: "a text"',
                'A line of the tool that is neither an event nor a reply, dropped: {"what": "neither an event nor a reply"}',
                'A status event of the tool that the agent cannot read, dropped: {"event": "status", "data": "connected"}',
            ])
            expect(logger.of('warn')).toEqual([
                'An event of the tool that the agent does not know, dropped: {"event": "news", "data": {}}',
                'A second ready event of the tool, dropped: {"event": "ready", "tool": "again", "version": "0", "contract": "0"}',
            ])
            expect(statuses).toHaveLength(1)
            expect(success(await client.request('_Echo'))).toMatchObject({ message: 'Echo' })
        })

        it('gives the progress events of the request in flight to its onProgress, not those of another id', async () => {
            const { client } = await ready()
            const progress: SvtWpAgentNextToolProgress[] = []

            await client.request('_Progress', {}, { onProgress: (data) => progress.push(data) })

            expect(progress).toEqual([{ step: 1, of: 2, what: 'first' }, { step: 2, of: 2, what: 'second' }])
        })

        it('reads a reply that comes in two chunks, cut in a line and in a character of several bytes', async () => {
            const { client } = await ready()

            expect(success(await client.request('_Split', { at: 'line' }))).toEqual({ message: 'Grüße ✅ split' })
            expect(success(await client.request('_Split', { at: 'char' }))).toEqual({ message: 'Grüße ✅ split' })
        })

        it('reads 1 MB of error output while a request waits, line by line into the log with the prefix [wptool]', async () => {
            const { client, logger } = await ready()

            const data = success(await client.request('_Flood', { bytes: 1024 * 1024 }))

            const lines = Number(/Flooded (\d+) lines/.exec(String(data['message']))?.[1])
            expect(lines).toBeGreaterThan(4000)
            // The reply and the error output come through two pipes: the last lines of the error output can come after the
            // reply (Linux in CI: 105 of 4333 lines had come).
            const prefix = '[wptool] 2026-11-30 12:00:00,000 DEBUG fake-tool: xxx'
            const flood = () => logger.of('debug').filter((line) => line.startsWith(prefix))
            await vi.waitFor(() => expect(flood()).toHaveLength(lines), { timeout: 5000 })
        })

        it('writes each line of the tool\'s log at its level', async () => {
            const { client, logger } = await ready()

            await client.request('_Log', { level: 'WARNING', text: 'careful' })
            await client.request('_Log', { level: 'CRITICAL', text: 'broken' })
            await client.request('_Log', { level: 'INFO', text: 'news' })

            // The error output is a pipe of its own: a line of it can come just after the reply.
            await vi.waitFor(() => {
                expect(logger.of('warn')).toContain('[wptool] 2026-11-30 12:00:00,000 WARNING fake-tool: careful')
                expect(logger.of('error')).toContain('[wptool] 2026-11-30 12:00:00,000 CRITICAL fake-tool: broken')
                expect(logger.of('log')).toContain('[wptool] 2026-11-30 12:00:00,000 INFO fake-tool: news')
            })
        })

        it('tells each status event with the command whose reply came before it', async () => {
            const { client, statuses } = await ready()

            await client.request('Initialize', { address: '192.0.2.10', port: 35555 })
            await client.request('Disconnect')
            await client.request('_Drop')

            await vi.waitFor(() => expect(statuses).toEqual([
                { status: { machine: null, proberConnected: false }, after: null },
                { status: { machine: { address: '192.0.2.10', port: 35555 }, proberConnected: true }, after: 'Initialize' },
                { status: { machine: null, proberConnected: false }, after: 'Disconnect' },
                { status: { machine: null, proberConnected: false }, after: '_Drop' },
            ]))
        })

    })

    describe('the end of the tool', () => {

        it('keeps a reply that comes with the exit', async () => {
            const { client } = await ready()

            expect(success(await client.request('_ReplyAndExit', { code: 0 }))).toEqual({ message: 'Bye' })
            await expect(client.ended).resolves.toMatchObject({ code: 0, signal: null })
        })

        it('rejects the request in flight and the waiting ones when the tool crashes, with the command and the exit', async () => {
            const { client } = await ready()

            const errors = await Promise.all([
                endedError(client.request('_Crash', { code: 3 })),
                endedError(client.request('_Echo')),
                endedError(client.request('ShowStatus')),
            ])

            expect(errors.map((error) => [error.command, error.exit?.code, error.message])).toEqual([
                ['_Crash', 3, 'The tool ended before the reply to _Crash (exit code 3)'],
                ['_Echo', 3, 'The tool ended before the reply to _Echo (exit code 3)'],
                ['ShowStatus', 3, 'The tool ended before the reply to ShowStatus (exit code 3)'],
            ])
            expect(client.hasEnded).toBe(true)
            expect((await endedError(client.request('ShowStatus'))).message).toBe('The tool is not running (it ended: exit code 3)')
        })

        it.runIf(LINUX)('names the signal that ended the tool', async () => {
            const { client } = await ready()

            const error = await endedError(client.request('_Crash', { signal: 'SIGKILL' }))

            expect(error.exit).toMatchObject({ code: null, signal: 'SIGKILL' })
            expect(error.message).toBe('The tool ended before the reply to _Crash (signal SIGKILL)')
        })

        it('counts the tool as ended a while after its exit when its output does not end (a child holds it)', async () => {
            const { client } = start({}, { endWaitMs: 300 })
            await client.ready
            const before = Date.now()

            const error = await endedError(client.request('_Orphan', { ms: 4000 }))

            expect(error.exit?.code).toBe(5)
            expect(Date.now() - before).toBeLessThan(3000)
        })

        it.runIf(LINUX)('kills what still runs of its process group after its end', async () => {
            const { client, logger } = start({}, { endWaitMs: 300 })
            await client.ready
            const group = -(client.pid ?? 0)

            await endedError(client.request('_Orphan', { ms: 30_000 }))

            expect(logger.of('warn')).toContain('Processes of the tool\'s group still run after its end (exit code 5): they are killed')
            // The child of the tool would run 30 s more.
            await vi.waitFor(() => expect(() => process.kill(group, 0)).toThrow(), { timeout: 5000 })
        })

        it('does not end the agent on a broken pipe: the request is answered when the tool ends', async () => {
            const { client } = await ready()
            expect(success(await client.request('_CloseInput', { ms: 500 }))).toEqual({ message: 'The input is closed' })

            const error = await endedError(client.request('_Echo'))

            expect(error.message).toBe('The tool ended before the reply to _Echo (exit code 0)')
        })

    })

    describe('the stop', () => {

        it('rejects the waiting requests and refuses later ones, not the one in flight; Shutdown still goes', async () => {
            const file = requestsFile()
            const { client } = await ready({ FAKE_TOOL_REQUESTS: file })
            const inFlight = client.request('_Wait', { ms: 300 })
            const waiting = endedError(client.request('_Echo'))

            client.refuseRequests((command) => `The agent stops: ${command} was not sent to the tool`)

            expect((await waiting).message).toBe('The agent stops: _Echo was not sent to the tool')
            expect((await endedError(client.request('ShowStatus'))).message).toBe('The agent stops: ShowStatus was not sent to the tool')
            expect(success(await inFlight)).toEqual({ message: 'Waited 300 ms' })
            expect(success(await client.sendShutdown())).toEqual({ message: 'Shutting down' })
            await expect(client.ended).resolves.toMatchObject({ code: 0, signal: null })
            expect(requestsIn(file).map(({ command }) => command)).toEqual(['_Wait', 'Shutdown'])
        })

        it('sends no Shutdown while a request runs', async () => {
            const { client } = await ready()
            const inFlight = client.request('_Wait', { ms: 200 })

            expect((await endedError(client.sendShutdown())).message).toBe('The tool runs _Wait: Shutdown was not sent')
            await inFlight
        })

        it('ends after the request that runs when its input is closed, with its reply', async () => {
            const file = requestsFile()
            const { client } = await ready({ FAKE_TOOL_REQUESTS: file })
            const inFlight = client.request('_Wait', { ms: 300 })

            client.closeInput()

            expect(success(await inFlight)).toEqual({ message: 'Waited 300 ms' })
            await expect(client.ended).resolves.toMatchObject({ code: 0, signal: null })
            expect((await endedError(client.request('ShowStatus'))).message).toBe('The tool is not running (it ended: exit code 0)')
            expect(requestsIn(file).map(({ command }) => command)).toEqual(['_Wait'])
        })

        it.runIf(LINUX)('ends a tool that does not end by itself with SIGTERM to its process group', async () => {
            const { client } = await ready()
            const hanging = endedError(client.request('_Hang'))
            client.closeInput()
            expect(await client.waitForEnd(300)).toBe(false)

            expect(client.terminate()).toBe(true)

            expect((await hanging).exit).toMatchObject({ code: 143, signal: null })
        })

        it('kills a tool that ignores SIGTERM and the end of its input', async () => {
            const { client } = await ready({ FAKE_TOOL_IGNORE_TERM: '1' })
            const hanging = endedError(client.request('_Hang'))
            client.closeInput()
            if (LINUX) {
                expect(client.terminate()).toBe(true)
            }
            else {
                expect(client.terminate()).toBe(false)
            }
            expect(await client.waitForEnd(300)).toBe(false)

            await client.kill()

            const exit = (await hanging).exit
            expect(LINUX ? exit?.signal : exit?.code).toBe(LINUX ? 'SIGKILL' : 1)
        })

        /** A tool that runs a child, which holds the output; the end of the tool counts only 15 s after its exit. */
        async function withChild(): Promise<{ client: SvtWpAgentNextToolClient; hanging: Promise<SvtWpAgentNextToolEndedError> }> {
            const { client, logger } = start({}, { endWaitMs: 15_000 })
            await client.ready
            const hanging = endedError(client.request('_Orphan', { ms: 30_000, stay: true }))
            await vi.waitFor(() => expect(logger.of('log').some((line) => line.includes('_Orphan: child'))).toBe(true))
            return { client, hanging }
        }

        it(`kills everything the tool started (${LINUX ? 'SIGKILL to its group' : 'taskkill /T'}): the output ends at once`, async () => {
            const { client, hanging } = await withChild()

            await client.kill()

            // Only the end of the child too closes the output before the 15 s.
            expect(await client.waitForEnd(5000)).toBe(true)
            expect((await hanging).exit).toMatchObject(LINUX ? { signal: 'SIGKILL' } : { code: 1 })
        })

        it.runIf(LINUX)('reaches everything the tool started with SIGTERM to its group', async () => {
            const { client, hanging } = await withChild()

            expect(client.terminate()).toBe(true)

            expect(await client.waitForEnd(5000)).toBe(true)
            expect((await hanging).exit).toMatchObject({ code: 143, signal: null })
        })

    })

})
