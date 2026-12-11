// @vitest-environment node
import { Logger } from '@nestjs/common'
import { SvtUserRole, EpicWpAgentReplyStatus, EpicWpAgentState } from 'svt-ts-types'
import { EpicKafkaReplyStatus, SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import { dbReply, fakeUser, fakeWpMachineOperatingData } from '../../db/testing'
import { SvtWpAgentNextReply } from '../../dispatch'
import describe_ from '../../mock/data/wptool-describe.json'
import { toolError, toolSuccess } from '../../tool/testing'

import { SvtWpAgentNextCommandSettings } from './svt-wp-agent-next-command-settings'
import { svtWpAgentNextPipelineCommandList, SvtWpAgentNextPipelineHarness, svtWpAgentNextToolFacts } from './testing'


const LIST = svtWpAgentNextPipelineCommandList(describe_)
const REMOTE_MODE = 'SENTIO may be left in remote mode: connect again, or give it back on its own screen.'
const TOOL_ENDED_WHILE_CONNECTED = 'The tool ended while connected (signal SIGKILL): SENTIO may be left in remote mode. Connect again, or '
    + 'give it back on its own screen.'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function failure(reply: SvtWpAgentNextReply): { status: string; code: number; message: string } {
    return { status: reply.status, code: reply.error.code, message: reply.error.message }
}

function data(reply: SvtWpAgentNextReply): SvtWpAgentNextKafka.ExecuteCommandReplyMessageData {
    if (reply.status !== 'Success') {
        throw new Error(`Not a success: ${JSON.stringify(reply)}`)
    }
    return reply.data as SvtWpAgentNextKafka.ExecuteCommandReplyMessageData
}

describe('SvtWpAgentNextCommandPipeline (ExecuteCommand)', () => {

    let harness: SvtWpAgentNextPipelineHarness

    function make(settings: Partial<SvtWpAgentNextCommandSettings> = {}): SvtWpAgentNextPipelineHarness {
        harness = new SvtWpAgentNextPipelineHarness(LIST, settings)
        return harness
    }

    /** The state events after the first `from`. */
    function eventsFrom(from: number): EpicWpAgentState[] {
        return harness.events.slice(from)
    }

    beforeAll(() => Logger.overrideLogger(false))
    afterAll(() => Logger.overrideLogger(['error', 'warn', 'log']))

    beforeEach(() => {
        make()
    })

    afterEach(() => {
        expect(harness.problems).toEqual([])
    })

    describe('the data of the request', () => {

        it('refuses a command that is not a text that is not empty, and params that are not an object (400)', async () => {
            for (const command of [undefined, '', '   ', 5, null, ['ShowStatus']]) {
                expect(failure(await harness.send({ command }))).toEqual({
                    status: 'BadRequest',
                    code: 400,
                    message: 'command must be the name of a command: a text that is not empty',
                })
            }
            for (const params of [[], 'x', 5, true]) {
                expect(failure(await harness.send({ command: 'ShowStatus', params }))).toEqual({
                    status: 'BadRequest',
                    code: 400,
                    message: 'params must be an object',
                })
            }
            expect(harness.tool.requests).toEqual([])
        })

        it('takes a requestId of 1 to 64 characters of A-Z a-z 0-9 . _ - and refuses another one (400)', async () => {
            harness.tool.answer = () => toolSuccess({ message: 'Tool: fake-tool 9.9.9' })
            for (const requestId of ['', 'a b', 'x'.repeat(65), 'naïve', 5, '1;2']) {
                expect(failure(await harness.send({ command: 'ShowStatus', requestId }))).toEqual({
                    status: 'BadRequest',
                    code: 400,
                    message: 'requestId must be 1 to 64 characters, each one of A-Z, a-z, 0-9, ".", "_" or "-" (a UUID fits)',
                })
            }

            expect(data(await harness.send({ command: 'ShowStatus', requestId: 'A.b_c-9'.padEnd(64, 'z') })).requestId)
                .toBe('A.b_c-9'.padEnd(64, 'z'))
            expect(data(await harness.send({ command: 'ShowStatus' })).requestId).toMatch(/^[0-9a-f-]{36}$/)
            expect(data(await harness.send({ command: 'ShowStatus', params: null })).command).toBe('ShowStatus')
        })

        it('refuses a command without svt_userId (401, #432), also one that only reads, before anything goes to the tool', async () => {
            for (const command of ['ShowStatus', 'MoveChuckWide', 'RestartTool']) {
                expect(failure(await harness.send({ command }, { userId: undefined }))).toEqual({
                    status: 'Unauthorized',
                    code: 401,
                    message: 'ExecuteCommand needs a user: send the header svt_userId',
                })
            }
            expect(harness.tool.requests).toEqual([])
            expect(harness.tool.terminated).toBe(0)
            expect(harness.state.current.lastResult).toBeNull()
        })

        it('runs a command with the user of the header (userId in operation and lastResult)', async () => {
            const replying = harness.send({ command: 'ShowStatus', requestId: 'r-user' })
            await harness.flush()
            expect(harness.state.current.operation).toMatchObject({ requestId: 'r-user', userId: 12 })

            harness.tool.waiting[0].reply(toolSuccess({ message: 'Tool' }))

            expect(data(await replying).command).toBe('ShowStatus')
            expect(harness.state.current.lastResult).toMatchObject({ requestId: 'r-user', userId: 12, status: 'Success' })
        })

        it('refuses a user that the DB agent does not have (401) before anything goes to the tool', async () => {
            expect(failure(await harness.send({ command: 'ShowStatus' }, { userId: '99' }))).toEqual({
                status: 'Unauthorized',
                code: 401,
                message: 'Unknown user: 99',
            })
            expect(harness.tool.requests).toEqual([])
            expect(harness.state.current.lastResult).toBeNull()
        })

        it('refuses a requestId that was taken before (409), also when its first request was refused', async () => {
            harness.tool.answer = () => toolSuccess({ message: 'ok' })

            expect(failure(await harness.send({ command: 'FlyToTheMoon', requestId: 'r-1' }))).toMatchObject({ code: 404 })
            expect(failure(await harness.send({ command: 'ShowStatus', requestId: 'r-1' }))).toEqual({
                status: 'Conflict',
                code: 409,
                message: 'The request r-1 was taken before',
            })
        })

        it('answers 404 for a name that is not in the list, and never passes it to the tool (Shutdown, an old command)', async () => {
            // Initialize and Disconnect are the functions Connect and Disconnect since #464: unknown commands.
            for (const command of ['FlyToTheMoon', 'Shutdown', 'Initialize', 'Disconnect', 'MoveChuckAsic', '_Mock', 'showstatus']) {
                expect(failure(await harness.send({ command }))).toEqual({
                    status: 'NotFound',
                    code: 404,
                    message: `Unknown command: ${command}`,
                })
            }
            expect(harness.tool.requests).toEqual([])
        })

        it('answers a tool command 503 while the list of the tool is not known; Shutdown, Initialize and Disconnect 404', async () => {
            harness.listKnown = false

            expect(failure(await harness.send({ command: 'ShowStatus' }))).toEqual({
                status: 'Unavailable',
                code: 503,
                message: 'The command list of the tool is not known yet',
            })
            for (const command of ['Shutdown', 'Initialize', 'Disconnect']) {
                expect(failure(await harness.send({ command, params: { force: true } }))).toEqual({
                    status: 'NotFound',
                    code: 404,
                    message: `Unknown command: ${command}`,
                })
            }
            expect(harness.tool.requests).toEqual([])
            expect(harness.state.current.lastResult).toBeNull()
        })

    })

    describe('running a command', () => {

        it('marks the operation, shows its progress, takes the facts, and frees the slot with lastResult: one event each', async () => {
            harness.connect()
            await harness.flush()
            const start = harness.sent.length
            const params = {}

            const replying = harness.send({ command: 'RunPTPA', params, requestId: 'r-init' })
            await harness.flush()

            expect(harness.tool.requests.map(({ command, params: sent }) => ({ command, sent }))).toEqual([
                { command: 'RunPTPA', sent: params },
            ])
            expect(eventsFrom(start)).toHaveLength(1)
            expect(eventsFrom(start)[0]).toMatchObject({
                operation: {
                    requestId: 'r-init',
                    command: 'RunPTPA',
                    userId: 12,
                    startedAt: expect.any(String) as string,
                    progress: null,
                },
                lastResult: null,
                unmet: expect.arrayContaining(['idle']) as string[],
            })

            harness.tool.waiting[0].progress({ step: 1, of: 7, what: 'Go to separation' })
            await harness.flush()
            expect(eventsFrom(start)).toHaveLength(2)
            expect(eventsFrom(start)[1].operation?.progress).toEqual({ step: 1, of: 7, what: 'Go to separation' })
            harness.tool.waiting[0].progress({ step: 2, of: 7 })
            await harness.flush()
            expect(eventsFrom(start)[2].operation?.progress).toEqual({ step: 2, of: 7, what: null })

            const result = { message: 'RunPTPA done', facts: svtWpAgentNextToolFacts() }
            harness.tool.waiting[0].reply(toolSuccess(result))
            const reply = await replying
            await harness.flush()

            expect(data(reply)).toEqual({ requestId: 'r-init', command: 'RunPTPA', result, warnings: [] })
            expect(eventsFrom(start)).toHaveLength(4)
            const last = eventsFrom(start)[3]
            expect(last.operation).toBeNull()
            expect(last.unmet).not.toContain('idle')
            expect(last.lastResult).toEqual({
                requestId: 'r-init',
                command: 'RunPTPA',
                userId: 12,
                status: 'Success',
                code: 0,
                message: 'RunPTPA done',
                warnings: [],
                finishedAt: expect.any(String) as string,
            })
            expect(last.facts).toEqual({
                readAt: expect.any(String) as string,
                after: 'RunPTPA',
                x: 0,
                y: 0,
                z: 9800,
                chuckZPositionState: 'In Separation',
                currentWorkingArea: 'Probing',
                cameraMountPoint: 'Probing',
                waferMapDiePosition: { colIndex: 0, rowIndex: 0 },
                dieIndex: 1,
                totalDiesNumber: 180,
                projectName: 'ER2_example_NotchW_ArrowW',
                errors: [],
            })
            expect(Object.keys(last.facts ?? {})).toEqual([
                'readAt', 'after', 'x', 'y', 'z', 'chuckZPositionState', 'currentWorkingArea', 'cameraMountPoint', 'waferMapDiePosition',
                'dieIndex', 'totalDiesNumber', 'projectName', 'errors',
            ])
            expect(harness.slot.held).toBe(false)
        })

        it('keeps the copy of the facts for a reply without facts (GetChuckXY, Disconnect)', async () => {
            harness.connect()
            const facts = { ...svtWpAgentNextToolFacts(), readAt: 'a', after: 'MoveChuckWide' } as EpicWpAgentState['facts']
            harness.state.update({ facts })
            harness.tool.answer = () => toolSuccess({ message: 'x=0, y=0', x: 0, y: 0 })

            expect(data(await harness.send({ command: 'GetChuckXY' })).result).toEqual({ message: 'x=0, y=0', x: 0, y: 0 })

            expect(harness.state.current.facts?.after).toBe('MoveChuckWide')
        })

        it('passes an Error of the tool on with its code, message and the status of that code; 500 for another code', async () => {
            harness.connect()
            const cases: [number, string][] = [[400, 'BadRequest'], [404, 'NotFound'], [409, 'Conflict'], [500, 'UnexpectedError'],
                [503, 'Unavailable']]
            for (const [code, status] of cases) {
                harness.tool.answer = (command) => command === 'MoveChuckWide' ? toolError(code, `Refused with ${code}`) : undefined
                expect(failure(await harness.send({ command: 'MoveChuckWide' }))).toEqual({ status, code, message: `Refused with ${code}` })
                expect(harness.state.current.lastResult)
                    .toMatchObject({ command: 'MoveChuckWide', status, code, message: `Refused with ${code}` })
                harness.tool.waiting.forEach((request) => request.reply(toolSuccess({ message: 'read' })))
                await harness.flush()
            }

            harness.tool.answer = () => toolError(418, 'A code of no table')
            expect(failure(await harness.send({ command: 'ShowStatus' }))).toEqual({
                status: 'UnexpectedError',
                code: 500,
                message: 'A code of no table',
            })
            expect(harness.state.current.lastResult).toMatchObject({ status: 'UnexpectedError', code: 500, warnings: [] })
            expect(harness.slot.held).toBe(false)
        })

        it('refuses a second command while one runs (409, not queued), and runs the next one after it', async () => {
            harness.connect()
            const first = harness.send({ command: 'MoveChuckWide' })
            await harness.flush()

            const second = await harness.send({ command: 'MoveChuckSeparation' })

            expect(failure(second)).toEqual({
                status: 'Conflict',
                code: 409,
                message: `MoveChuckWide is running since ${harness.slot.holder?.since ?? ''}: wait for it to end`,
            })
            expect(harness.tool.commands).toEqual(['MoveChuckWide'])
            harness.tool.waiting[0].reply(toolSuccess({ message: 'Moved' }))
            await first

            harness.tool.answer = () => toolSuccess({ message: 'Separated' })
            expect(data(await harness.send({ command: 'MoveChuckSeparation' })).result).toEqual({ message: 'Separated' })
        })

        it('sets operation only when every check has passed: not during the read of the record, while the slot is held', async () => {
            let answer!: () => void
            const gate = new Promise<void>((resolve) => {
                answer = resolve
            })
            harness.db.answer('GetWpMachineOperatingData', async () => {
                await gate
                return dbReply('GetWpMachineOperatingDataReply', EpicKafkaReplyStatus.Success, { entity: fakeWpMachineOperatingData() })
            })
            harness.tool.answer = () => toolSuccess({ message: 'Initialized mock:0', machine: { address: 'mock', port: 0 } })

            // The function Connect reads the record after idle (#464: no command of ExecuteCommand has machineRecord now).
            const first = harness.fn('Connect')
            const second = harness.send({ command: 'ShowStatus' })
            expect(failure(await second)).toEqual({
                status: 'Conflict',
                code: 409,
                message: `Connect is running since ${harness.slot.holder?.since ?? ''}: wait for it to end`,
            })
            expect(harness.state.current.operation).toBeNull()
            expect(harness.state.current.unmet).toContain('idle')
            expect(harness.tool.requests).toEqual([])

            answer()
            expect((await first).status).toBe('Success')
            expect(harness.tool.commands).toEqual(['Initialize'])
        })

    })

    describe('the read after a failed command', () => {

        it('reads the facts once after 409, 500 and 503 of a command that needs the connection; the reply does not wait', async () => {
            for (const code of [409, 500, 503]) {
                make()
                harness.connect()
                harness.tool.answer = (command) => command === 'MoveChuckContact'
                    ? toolError(code, 'Contact only in the probing area')
                    : undefined

                expect(failure(await harness.send({ command: 'MoveChuckContact' }))).toMatchObject({ code })

                expect(harness.tool.requests.map(({ command, params }) => ({ command, params }))).toEqual([
                    { command: 'MoveChuckContact', params: {} },
                    { command: 'ShowStatus', params: {} },
                ])
                expect(harness.tool.waiting.map(({ command }) => command)).toEqual(['ShowStatus'])
                expect(harness.ownReads.waiting).toMatchObject({ kind: 'facts' })

                const facts = svtWpAgentNextToolFacts({ currentWorkingArea: 'OffAxis' })
                harness.tool.waiting[0].reply(toolSuccess({ message: 'Tool', facts }))
                await harness.flush()
                expect(harness.state.current.facts).toMatchObject({ after: 'ShowStatus', currentWorkingArea: 'OffAxis' })
                expect(harness.ownReads.waiting).toBeNull()
            }
        })

        it('reads nothing after 400 or 404 (nothing ran), after a command that needs no connection, or while not connected', async () => {
            harness.connect()
            for (const code of [400, 404]) {
                harness.tool.answer = () => toolError(code, 'No')
                await harness.send({ command: 'MoveChuckContact' })
            }
            harness.tool.answer = () => toolError(500, 'No')
            await harness.send({ command: '_Wait' })
            // The tool found the connection dead during the command (its status event comes before the reply is taken).
            harness.tool.answer = () => {
                harness.state.update({ connection: { ...harness.state.current.connection, connected: false } })
                return toolError(503, 'The connection to SENTIO was lost')
            }
            await harness.send({ command: 'MoveChuckContact' })

            expect(harness.tool.commands).toEqual(['MoveChuckContact', 'MoveChuckContact', '_Wait', 'MoveChuckContact'])
        })

    })

    describe('reads of the agent\'s own', () => {

        it('lets a command wait for a read that is fast (the read during a session), then runs it', async () => {
            harness.connect()
            expect(harness.second()).toBe(true)
            expect(harness.tool.commands).toEqual(['ShowStatus'])
            expect(harness.tool.requests[0].params).toEqual({})

            const replying = harness.send({ command: 'MoveChuckWide' })
            await harness.flush()
            expect(harness.state.current.operation).toMatchObject({ command: 'MoveChuckWide' })
            expect(harness.tool.commands).toEqual(['ShowStatus'])

            harness.tool.answer = () => toolSuccess({ message: 'Moved' })
            harness.tool.waiting[0].reply(toolSuccess({ message: 'Tool', proberConnected: true }))

            expect(data(await replying).result).toEqual({ message: 'Moved' })
            expect(harness.tool.commands).toEqual(['ShowStatus', 'MoveChuckWide'])
        })

        it('says after the limit that the machine does not answer, refuses a command (never sent), clears it on the reply', async () => {
            make({ ownReadLimitMs: 150 })
            harness.connect()
            harness.second()
            const sentAt = new Date().toISOString().slice(0, 16)
            const replying = harness.send({ command: 'MoveChuckWide' })

            await sleep(250)

            expect(harness.state.current.connection.lastError).toMatch(/^The machine does not answer since \d{4}-.+Z$/)
            expect(harness.state.current.connection.lastError).toContain(sentAt)
            const refusal = failure(await replying)
            expect(refusal).toMatchObject({ status: 'Unavailable', code: 503 })
            expect(refusal.message).toMatch(/^The machine does not answer \(a read waits since \d{4}-.+Z\): wait, or send RestartTool$/)
            expect(harness.tool.commands).toEqual(['ShowStatus'])
            expect(harness.state.current.lastResult).toMatchObject({ command: 'MoveChuckWide', code: 503, message: refusal.message })
            expect(harness.state.current.operation).toBeNull()
            expect(harness.slot.held).toBe(false)

            // A command that comes later is refused at once.
            const started = Date.now()
            expect(failure(await harness.send({ command: 'MoveChuckWide' }))).toMatchObject({ code: 503 })
            expect(Date.now() - started).toBeLessThan(100)

            harness.tool.waiting[0].reply(toolSuccess({ message: 'Tool', proberConnected: true }))
            await harness.flush()
            expect(harness.state.current.connection.lastError).toBeNull()
        })

        it('says that the machine does not answer at the latest when it refuses a command for it (no race of the timers)', async () => {
            make({ ownReadLimitMs: 500 })
            harness.connect()
            // The read went out 1 s ago by its clock: the command's wait is over at once, before the read's own timer.
            const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() - 1000)
            harness.second()
            clock.mockRestore()

            const refusal = failure(await harness.send({ command: 'MoveChuckWide' }))

            expect(refusal).toMatchObject({ status: 'Unavailable', code: 503 })
            expect(harness.state.current.connection.lastError).toMatch(/^The machine does not answer since \d{4}-.+Z$/)
            expect(harness.tool.commands).toEqual(['ShowStatus'])
            harness.tool.waiting[0].reply(toolSuccess({ message: 'Tool', proberConnected: true }))
            await harness.flush()
            expect(harness.state.current.connection.lastError).toBeNull()
        })

        it('checks the connection at every tick while connected and no session is open; one read at a time', async () => {
            harness.endSession()
            harness.tick()
            expect(harness.tool.requests).toEqual([])

            harness.connect()
            harness.tick()
            harness.tick()
            expect(harness.tool.commands).toEqual(['ShowStatus'])
            harness.tool.waiting[0].reply(toolSuccess({ message: 'Tool', proberConnected: true }))
            await harness.flush()
            harness.tick()
            expect(harness.tool.requests.map(({ params }) => params)).toEqual([{ facts: false }, { facts: false }])

            harness.tool.waiting[0].reply(toolSuccess({ message: 'Tool', proberConnected: true }))
            await harness.flush()
            harness.state.update({
                session: { id: 88, userId: 12, userName: null, process: 'Manual', openedAt: '2026-12-02T13:54:10.000Z' },
            })
            harness.tick()
            expect(harness.tool.requests).toHaveLength(2)
        })

        it('never starts a read of its own while the slot is held', async () => {
            harness.connect()
            const running = harness.send({ command: 'MoveChuckWide' })
            await harness.flush()

            expect(harness.second()).toBe(false)

            expect(harness.tool.commands).toEqual(['MoveChuckWide'])
            harness.tool.waiting[0].reply(toolSuccess({ message: 'Moved' }))
            await running
            expect(harness.second()).toBe(true)
            expect(harness.tool.commands).toEqual(['MoveChuckWide', 'ShowStatus'])
        })

    })

    describe('when the tool ends or is restarted', () => {

        it('answers a command during which the tool ended 503, frees the slot, and runs the next one after the restart', async () => {
            harness.connect()
            const replying = harness.send({ command: '_Wait', requestId: 'r-wait' })
            await harness.flush()

            harness.tool.end()

            const text = 'The tool ended during _Wait: the machine may have carried it out. Read the state (GetState) before you '
                + 'send it again.'
            expect(failure(await replying)).toEqual({ status: 'Unavailable', code: 503, message: text })
            expect(harness.state.current.lastResult).toMatchObject({ requestId: 'r-wait', command: '_Wait', code: 503, message: text })
            expect(harness.state.current.operation).toBeNull()
            expect(harness.slot.held).toBe(false)
            expect(harness.tool.commands).toEqual(['_Wait'])

            expect(failure(await harness.send({ command: 'ShowStatus' }))).toMatchObject({ code: 503, message: 'The tool is not running' })
            harness.tool.ready()
            harness.tool.answer = () => toolSuccess({ message: 'Tool' })
            expect(data(await harness.send({ command: 'ShowStatus' })).command).toBe('ShowStatus')
        })

        it('RestartTool during a command: the command gets its text, RestartTool answers after ready, with the warning', async () => {
            harness.connect()
            const waiting = harness.send({ command: '_Wait' })
            await harness.flush()

            const restarting = harness.send({ command: 'RestartTool', requestId: 'r-restart' })

            const text = 'The tool was restarted during _Wait: the machine may have carried it out. Read the state (GetState) before '
                + 'you send '
                + 'it again.'
            expect(failure(await waiting)).toEqual({ status: 'Unavailable', code: 503, message: text })
            expect(data(await restarting)).toEqual({
                requestId: 'r-restart',
                command: 'RestartTool',
                result: { message: 'The tool was restarted', toolVersion: '9.9.9' },
                warnings: [REMOTE_MODE],
            })
            expect(harness.tool.terminated).toBe(1)
            expect(harness.tool.running).toBe(true)
            expect(harness.state.current.lastResult).toMatchObject({
                requestId: 'r-restart',
                command: 'RestartTool',
                status: 'Success',
                message: 'The tool was restarted',
                warnings: [REMOTE_MODE],
            })
            expect(harness.state.current.operation).toBeNull()
        })

        it('RestartTool needs neither the tool nor the slot; no warning when the tool was not connected', async () => {
            harness.tool.end()
            harness.state.update({
                tool: { ...harness.state.current.tool, running: false },
                connection: { ...harness.state.current.connection, lastError: TOOL_ENDED_WHILE_CONNECTED },
            })

            expect(data(await harness.send({ command: 'RestartTool' }))).toMatchObject({ warnings: [] })
            expect(harness.tool.running).toBe(true)
        })

        it('RestartTool answers 503 when the tool is not ready in time; two at once share one restart', async () => {
            make({ restartReadyMs: 100 })
            harness.tool.readyOnStart = false

            const replies = await Promise.all([harness.send({ command: 'RestartTool' }), harness.send({ command: 'RestartTool' })])

            for (const reply of replies) {
                expect(failure(reply)).toEqual({
                    status: 'Unavailable',
                    code: 503,
                    message: 'The tool did not start again within 0.1 s: the agent keeps starting it, and its log says why',
                })
            }
            expect(harness.tool.terminated).toBe(1)
            expect(harness.state.current.lastResult).toMatchObject({ command: 'RestartTool', code: 503 })
        })

        it('RestartTool does not start the tool again once the stop of the agent began during it (503)', async () => {
            const terminate = harness.tool.terminate.bind(harness.tool)
            const start = vi.spyOn(harness.tool, 'start')
            harness.tool.terminate = async () => {
                // The agent's stop begins while the tool ends.
                harness.tool.stopping = true
                await terminate()
            }

            expect(failure(await harness.send({ command: 'RestartTool' }))).toEqual({
                status: 'Unavailable',
                code: 503,
                message: 'The agent stops: the tool is not started again',
            })
            expect(start).not.toHaveBeenCalled()
            expect(harness.tool.running).toBe(false)
            expect(harness.state.current.lastResult).toMatchObject({ command: 'RestartTool', code: 503 })
        })

        it('refuses a parameter of RestartTool (400)', async () => {
            expect(failure(await harness.send({ command: 'RestartTool', params: { now: true } }))).toEqual({
                status: 'BadRequest',
                code: 400,
                message: 'Unknown parameter \'now\' for RestartTool',
            })
            expect(harness.tool.terminated).toBe(0)
        })

    })

    describe('Connect and Disconnect: the functions that took Initialize and Disconnect out of ExecuteCommand (#464)', () => {

        function result(reply: SvtWpAgentNextReply): Record<string, unknown> {
            if (reply.status !== EpicWpAgentReplyStatus.Success) {
                throw new Error(`Not a success: ${JSON.stringify(reply)}`)
            }
            return (reply.data as SvtWpAgentNextKafka.FunctionReplyMessageData).result
        }

        beforeEach(() => {
            harness.tool.answer = (command) => command === 'Initialize'
                ? toolSuccess({ message: 'Initialized mock:0', machine: { address: 'mock', port: 0 }, facts: svtWpAgentNextToolFacts() })
                : command === 'Disconnect' ? toolSuccess({ message: 'Disconnected from mock:0' }) : undefined
        })

        it('connects to the address of the record read now (trimmed), and the state says what the agent sent', async () => {
            harness.setRecord('  192.0.2.20 ', 35556)

            const reply = await harness.fn('Connect')

            expect(result(reply)).toMatchObject({ message: 'Initialized mock:0' })
            expect(harness.tool.requests.map(({ command, params }) => ({ command, params }))).toEqual([
                { command: 'Initialize', params: { address: '192.0.2.20', port: 35556, force: false } },
            ])
            expect(harness.state.current.connection).toEqual({
                connected: true,
                address: '192.0.2.20',
                port: 35556,
                since: expect.any(String) as string,
                addressChanged: false,
                lastError: null,
            })
            expect(harness.state.current.facts).toMatchObject({ after: 'Connect' })
            expect(harness.state.current.machine).toEqual({ id: 1, address: '  192.0.2.20 ', port: 35556 })

            await harness.reader.read()
            expect(harness.state.current.connection.addressChanged).toBe(false)
        })

        it('shows a changed record as addressChanged with the next read, and connects to it with Connect { force: true }', async () => {
            await harness.fn('Connect')
            const since = harness.state.current.connection.since

            harness.setRecord('192.0.2.30')
            await harness.reader.read()
            expect(harness.state.current.connection).toMatchObject({ connected: true, address: '192.0.2.10', addressChanged: true })
            harness.setRecord('192.0.2.10', 35560)
            await harness.reader.read()
            expect(harness.state.current.connection.addressChanged).toBe(true)
            harness.setRecord('192.0.2.30')

            await sleep(5)
            expect(result(await harness.fn('Connect', { force: true }))).toMatchObject({ message: 'Initialized mock:0' })
            expect(harness.tool.requests[1].params).toEqual({ address: '192.0.2.30', port: 35555, force: true })
            expect(harness.state.current.connection).toMatchObject({ address: '192.0.2.30', port: 35555, addressChanged: false })
            expect(harness.state.current.connection.since).not.toBe(since)
        })

        it('keeps since when Connect finds the same connection without force', async () => {
            await harness.fn('Connect')
            const since = harness.state.current.connection.since
            await sleep(5)

            await harness.fn('Connect')

            expect(harness.state.current.connection.since).toBe(since)
        })

        it('takes force as a boolean (also as the tool takes it: "yes"), and refuses another key or value (400)', async () => {
            await harness.fn('Connect', { force: 'yes' })
            expect(harness.tool.requests[0].params).toMatchObject({ force: true })

            expect(failure(await harness.fn('Connect', { address: '192.0.2.99' }))).toEqual({
                status: 'BadRequest',
                code: 400,
                message: 'Unknown parameter \'address\' for Connect',
            })
            expect(failure(await harness.fn('Connect', { force: 5 }))).toEqual({
                status: 'BadRequest',
                code: 400,
                message: 'Invalid type for \'force\': expected boolean',
            })
            expect(failure(await harness.fn('Disconnect', { force: true }))).toMatchObject({ code: 400 })
            expect(harness.slot.held).toBe(false)
            expect(harness.tool.requests).toHaveLength(1)
        })

        it('writes why a failed Connect did not connect, but keeps the warning about remote mode', async () => {
            const notReachable = 'The machine at 192.0.2.10:35555 is not reachable'
            harness.tool.answer = () => toolError(503, notReachable)

            expect(failure(await harness.fn('Connect')))
                .toEqual({ status: 'Unavailable', code: 503, message: notReachable })
            expect(harness.state.current.connection).toMatchObject({ connected: false, address: null, port: null, lastError: notReachable })
            expect(harness.tool.commands).toEqual(['Initialize'])

            harness.state.update({ connection: { ...harness.state.current.connection, lastError: TOOL_ENDED_WHILE_CONNECTED } })
            await harness.fn('Connect')
            expect(harness.state.current.connection.lastError).toBe(TOOL_ENDED_WHILE_CONNECTED)
        })

        it('answers 404 without a record and 503 when the DB agent does not answer, and sends nothing to the tool', async () => {
            // The user was read before: it counts while the DB agent does not answer.
            await harness.users.find(12)
            harness.db.ready = false
            expect(failure(await harness.fn('Connect'))).toEqual({
                status: 'Unavailable',
                code: 503,
                message: 'The DB agent does not answer: The DB client is not ready',
            })
            harness.db.ready = true
            harness.db.setMachine(SvtWpAgentNextPipelineHarness.MACHINE, null)
            expect(failure(await harness.fn('Connect'))).toEqual({
                status: 'NotFound',
                code: 404,
                message: 'The DB has no WP machine named WPSIM',
            })
            // Without a record there is no session either (#432): the next command needs one.
            expect(harness.state.current.session).toBeNull()
            expect(harness.tool.requests).toEqual([])
            expect(harness.state.current.lastResult).toBeNull()
        })

        it('Disconnect: not connected after the reply, with the lastError that was there', async () => {
            await harness.fn('Connect')
            harness.state.update({ connection: { ...harness.state.current.connection, lastError: 'kept' } })

            expect(result(await harness.fn('Disconnect'))).toEqual({ message: 'Disconnected from mock:0' })

            expect(harness.tool.requests[1]).toMatchObject({ command: 'Disconnect', params: {} })
            expect(harness.state.current.connection).toEqual({
                connected: false,
                address: null,
                port: null,
                since: null,
                addressChanged: false,
                lastError: 'kept',
            })
            expect(harness.state.current.hints).toEqual([])
        })

        it('answers Initialize and Disconnect of ExecuteCommand 404, and sends nothing (#464)', async () => {
            for (const command of ['Initialize', 'Disconnect']) {
                expect(failure(await harness.send({ command }))).toEqual({
                    status: 'NotFound',
                    code: 404,
                    message: `Unknown command: ${command}`,
                })
            }
            expect(harness.tool.requests).toEqual([])
            expect(harness.state.current.connection.connected).toBe(false)
        })

    })

    describe('raw commands only for an Expert (#464)', () => {

        it('refuses a User a raw command that the tool gives the level User (403), before the later checks', async () => {
            harness.db.setUser(fakeUser({ role: SvtUserRole.User }))
            // Every check after `role` would fail too: no session, the tool not running, the slot held, not connected.
            harness.endSession()
            harness.tool.running = false
            const held = harness.slot.take('SetLoadedWafer')
            for (const command of ['MoveChuckSeparation', 'ShowStatus', 'OpenProject']) {
                expect(failure(await harness.send({ command }))).toEqual({
                    status: 'Forbidden',
                    code: 403,
                    message: `${command} needs the role Expert; user 12 has the role User: ask a user with the role Expert or higher`,
                })
            }
            expect(harness.tool.requests).toEqual([])
            expect(harness.state.current.lastResult).toBeNull()
            expect(harness.slot.holder).toEqual(held)
            harness.slot.free(held)
        })

        it('runs OpenProject for an Expert, and keeps a Developer command for a Developer', async () => {
            harness.db.setUser(fakeUser({ role: SvtUserRole.Expert }))
            harness.connect()
            harness.recordSetup()
            harness.tool.answer = (command) => toolSuccess({ message: `${command} done`, orientationChecked: true })

            expect(data(await harness.send({ command: 'OpenProject', params: { projectName: 'ER2_example_NotchW_ArrowW' } })).result)
                .toMatchObject({ message: 'OpenProject done' })
            expect(failure(await harness.send({ command: 'MoveChuckXY', params: { x: 0, y: 0, position: 'Zero' } }))).toEqual({
                status: 'Forbidden',
                code: 403,
                message: 'MoveChuckXY needs the role Developer; user 12 has the role Expert: ask a user with the role Developer or higher',
            })
            expect(harness.tool.commands).toEqual(['OpenProject'])
        })

    })

    describe('standby, the stop, and a restart of the consumer of requests (the owner\'s decision of 2026-12-01)', () => {

        const NOT_ACTIVE = 'This agent instance does not serve WPSIM at this moment: send the command again in a few seconds'

        afterEach(() => {
            vi.useRealTimers()
        })

        /** The timers of the instance are fake; the turns of the event loop (`flush`) stay real. */
        function fakeTimers(): void {
            vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        }

        it('keeps the connection when the consumer is back within 30 s: no Disconnect, and commands run again', async () => {
            fakeTimers()
            harness.connect()

            harness.instance.left()
            vi.advanceTimersByTime(29_000)
            harness.instance.assigned([0])
            vi.advanceTimersByTime(60_000)
            vi.useRealTimers()

            expect(harness.tool.requests).toEqual([])
            expect(harness.state.current.connection.connected).toBe(true)
            harness.tool.answer = () => toolSuccess({ message: 'Moved' })
            expect(data(await harness.send({ command: 'MoveChuckWide' })).command).toBe('MoveChuckWide')
            expect(harness.tool.commands).toEqual(['MoveChuckWide'])
        })

        it('sends one Disconnect when the consumer is not back within 30 s', async () => {
            fakeTimers()
            harness.connect()

            harness.instance.left()
            vi.advanceTimersByTime(29_999)
            expect(harness.tool.requests).toEqual([])

            vi.advanceTimersByTime(1)
            expect(harness.tool.commands).toEqual(['Disconnect'])
            harness.tool.requests[0].reply(toolSuccess({ message: 'Disconnected from mock:0' }))
            await harness.flush()

            // Later standby, or later 30 s: nothing more.
            vi.advanceTimersByTime(60_000)
            harness.instance.assigned([])
            expect(harness.tool.commands).toEqual(['Disconnect'])
        })

        it('answers a command that was in the tool when the consumer left, and keeps the connection when it is back within 30 s',
            async () => {
                fakeTimers()
                harness.connect()
                const running = harness.send({ command: 'MoveChuckWide' })
                await harness.flush()
                expect(harness.tool.commands).toEqual(['MoveChuckWide'])

                harness.instance.left()
                harness.tool.requests[0].reply(toolSuccess({ message: 'Moved' }))
                expect(data(await running).command).toBe('MoveChuckWide')
                expect(harness.state.current.lastResult).toMatchObject({ command: 'MoveChuckWide', status: 'Success' })

                vi.advanceTimersByTime(20_000)
                harness.instance.assigned([0])
                vi.advanceTimersByTime(60_000)
                vi.useRealTimers()

                // The end of the command while the machine was kept gave nothing back.
                expect(harness.tool.commands).toEqual(['MoveChuckWide'])
                expect(harness.state.current.connection.connected).toBe(true)
                harness.tool.answer = () => toolSuccess({ message: 'Moved' })
                expect(data(await harness.send({ command: 'MoveChuckWide' })).command).toBe('MoveChuckWide')
                expect(harness.tool.commands).toEqual(['MoveChuckWide', 'MoveChuckWide'])
            })

        it('sends one Disconnect, after the command in flight, when the consumer is not back within 30 s', async () => {
            fakeTimers()
            harness.connect()
            const running = harness.send({ command: 'MoveChuckWide' })
            await harness.flush()

            harness.instance.left()
            vi.advanceTimersByTime(29_999)
            expect(harness.tool.commands).toEqual(['MoveChuckWide'])
            vi.advanceTimersByTime(1)
            // The tool process queues it behind the command in flight (one request at a time).
            expect(harness.tool.commands).toEqual(['MoveChuckWide', 'Disconnect'])

            harness.tool.requests[0].reply(toolSuccess({ message: 'Moved' }))
            expect(data(await running).command).toBe('MoveChuckWide')
            harness.tool.requests[1].reply(toolSuccess({ message: 'Disconnected from mock:0' }))
            await harness.flush()
            expect(harness.tool.commands).toEqual(['MoveChuckWide', 'Disconnect'])
        })

        it('sends Disconnect at once when the instance becomes standby while connected, after the command in flight', async () => {
            harness.connect()
            const running = harness.send({ command: 'MoveChuckWide' })
            await harness.flush()

            harness.instance.assigned([])

            // The tool process queues it behind the command in flight (one request at a time).
            expect(harness.tool.commands).toEqual(['MoveChuckWide', 'Disconnect'])
            harness.tool.requests[0].reply(toolSuccess({ message: 'Moved' }))
            await running
            // The end of the command after the machine was given up gives it back too: not twice.
            expect(harness.tool.commands).toEqual(['MoveChuckWide', 'Disconnect'])
            harness.tool.requests[1].reply(toolSuccess({ message: 'Disconnected from mock:0' }))
        })

        it('sends Disconnect at once when the agent stops (its consumer leaves)', () => {
            harness.connect()
            harness.instance.stop()
            expect(harness.tool.commands).toEqual(['Disconnect'])
            harness.tool.requests[0].reply(toolSuccess({ message: 'Disconnected from mock:0' }))
        })

        it('gives the machine back after a Connect that was in the tool when the instance became standby', async () => {
            const initializing = harness.fn('Connect')
            await vi.waitFor(() => expect(harness.tool.commands).toEqual(['Initialize']))

            harness.instance.assigned([])
            // Not connected yet: nothing to give back now.
            expect(harness.tool.commands).toEqual(['Initialize'])

            harness.tool.requests[0].reply(toolSuccess({ message: 'Initialized mock:0', machine: { address: 'mock', port: 0 } }))
            expect((await initializing).status).toBe('Success')
            expect(harness.tool.commands).toEqual(['Initialize', 'Disconnect'])
        })

        it('runs no command while not active: one whose checks end then is refused (503) and never sent', async () => {
            // The check of the user reads the DB agent: the command waits there.
            harness.db.holdBack('GetAllUsers')
            const reading = harness.send({ command: 'ShowStatus' })
            await harness.flush()
            expect(harness.db.heldBackCount('GetAllUsers')).toBe(1)

            harness.instance.left()
            harness.db.release('GetAllUsers')

            expect(failure(await reading)).toEqual({ status: 'Unavailable', code: 503, message: NOT_ACTIVE })
            expect(harness.tool.requests).toEqual([])
            expect(harness.slot.held).toBe(false)
            expect(harness.state.current.operation).toBeNull()

            // RestartTool too: nothing runs.
            expect(failure(await harness.send({ command: 'RestartTool' })))
                .toEqual({ status: 'Unavailable', code: 503, message: NOT_ACTIVE })
            expect(harness.tool.terminated).toBe(0)
        })

        it('runs no command while not active: one that waited for a read of the agent\'s own is refused when the read ends', async () => {
            harness.connect()
            harness.second()
            const replying = harness.send({ command: 'MoveChuckWide' })
            await harness.flush()
            expect(harness.state.current.operation).toMatchObject({ command: 'MoveChuckWide' })

            harness.instance.left()
            harness.tool.waiting[0].reply(toolSuccess({ message: 'Tool', proberConnected: true }))

            expect(failure(await replying)).toEqual({ status: 'Unavailable', code: 503, message: NOT_ACTIVE })
            expect(harness.tool.commands).toEqual(['ShowStatus'])
            expect(harness.state.current.lastResult).toMatchObject({ command: 'MoveChuckWide', code: 503, message: NOT_ACTIVE })
            expect(harness.slot.held).toBe(false)
        })

        it('reads nothing of its own while not active: no check of the connection, and it is back once active', async () => {
            harness.endSession()
            harness.connect()
            harness.instance.left()

            harness.tick()
            expect(harness.tool.requests).toEqual([])

            harness.instance.assigned([0])
            harness.tick()
            expect(harness.tool.commands).toEqual(['ShowStatus'])
            harness.tool.waiting[0].reply(toolSuccess({ message: 'Tool', proberConnected: true }))
            await harness.flush()
        })

        it('sends nothing when it was not connected, nor once the stop of the tool began (its stop gives the machine back)', () => {
            harness.instance.assigned([])
            expect(harness.tool.requests).toEqual([])

            harness.instance.assigned([0])
            harness.connect()
            harness.tool.stopping = true
            harness.instance.assigned([])
            expect(harness.tool.requests).toEqual([])
        })

    })

})
