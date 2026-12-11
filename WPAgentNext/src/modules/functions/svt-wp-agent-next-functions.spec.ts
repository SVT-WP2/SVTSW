// @vitest-environment node
import { Logger } from '@nestjs/common'
import {
    SvtUserRole,
    EPIC_WP_AGENT_FUNCTIONS,
    EpicWpAgentFunction,
    EpicWpAgentHint,
    EpicWpAgentReplyStatus,
    EpicWpAgentRequirement,
    EpicWpAgentStateConnection,
} from 'svt-ts-types'
import { EpicKafkaReplyStatus, SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import { SVT_WP_AGENT_NEXT_FUNCTION_TOOL_COMMANDS, SVT_WP_AGENT_NEXT_PROJECT_CHECKED_BY_TOOL } from '../commands'
import { svtWpAgentNextPipelineCommandList, SvtWpAgentNextPipelineHarness, svtWpAgentNextToolFacts } from '../commands/pipeline/testing'
import { dbReply, fakeUser, fakeWpProject } from '../db/testing'
import { SvtWpAgentNextReply, SvtWpAgentNextRequestError } from '../dispatch'
import { SvtWpAgentNextFunctionsHandlers } from '../handlers/functions'
import describe_ from '../mock/data/wptool-describe.json'
import { toolError, toolSuccess } from '../tool/testing'


import Fn = EpicWpAgentFunction
import R = EpicWpAgentRequirement


const LIST = svtWpAgentNextPipelineCommandList(describe_)
const MACHINE = SvtWpAgentNextPipelineHarness.MACHINE
/** The project of the alignment of the harness (`fakeWpAgentWaferAlignment`), and of the facts of the fake tool. */
const ALIGNED = 'ER2_example_NotchW_ArrowW'
const NO_PROJECT = 'No project is open on the machine, so the heights of the chuck are not known. An Expert opens one by aligning the '
    + 'wafer (AlignLoadedWafer)'
const NOT_CONNECTED: EpicWpAgentStateConnection = {
    connected: false,
    address: null,
    port: null,
    since: null,
    addressChanged: false,
    lastError: null,
}
const REMOTE_MODE_WARNING = 'The tool ended while connected (signal SIGKILL): SENTIO may be left in remote mode. Connect again, or give it '
    + 'back on its own screen.'

function failure(reply: SvtWpAgentNextReply): { status: string; code: number; message: string } {
    return { status: reply.status, code: reply.error.code, message: reply.error.message }
}

function ok(reply: SvtWpAgentNextReply): SvtWpAgentNextKafka.FunctionReplyMessageData {
    if (reply.status !== EpicWpAgentReplyStatus.Success) {
        throw new Error(`Not a success: ${JSON.stringify(reply)}`)
    }
    return reply.data as SvtWpAgentNextKafka.FunctionReplyMessageData
}

/** The `data` that a function needs to pass its own keys. */
function keysOf(name: EpicWpAgentFunction): Record<string, unknown> {
    switch (name) {
        case Fn.AlignLoadedWafer:
            return { wpProjectId: 7 }
        case Fn.MoveToDie:
            return { col: 0, row: -1 }
        default:
            return {}
    }
}

describe('SvtWpAgentNextFunctions (#462)', () => {

    let h: SvtWpAgentNextPipelineHarness

    /** A harness, connected, with the project 7 that fits the loaded wafer, and a tool that answers with SENTIO's `open` project. */
    function make(open: string | null = ALIGNED): SvtWpAgentNextPipelineHarness {
        h = new SvtWpAgentNextPipelineHarness(LIST)
        h.connect()
        h.db.projects.set(7, fakeWpProject())
        answer(open)
        return h
    }

    /** The fake tool answers every request at once; `open` is the project that SENTIO reports. */
    function answer(open: string | null): void {
        h.tool.answer = (command, params) => {
            const facts = svtWpAgentNextToolFacts({ projectName: open })
            switch (command) {
                case 'InitProbing':
                    return toolSuccess({
                        message: 'Aligned',
                        projectName: params['projectName'],
                        alignmentProject: params['alignmentProject'],
                        alignDie: { col: params['align_die_col'], row: params['align_die_row'] },
                        orientationChecked: true,
                        facts: svtWpAgentNextToolFacts({ projectName: params['projectName'] as string }),
                    })
                case 'Initialize':
                    return toolSuccess({ message: 'Initialized mock:0', machine: { address: 'mock', port: 0 }, facts })
                case 'Disconnect':
                    return toolSuccess({ message: 'Disconnected' })
                default:
                    return toolSuccess({ message: `${command} done`, facts })
            }
        }
    }

    beforeAll(() => Logger.overrideLogger(false))
    afterAll(() => Logger.overrideLogger(['error', 'warn', 'log']))

    beforeEach(() => {
        make()
    })

    afterEach(() => {
        expect(h.problems).toEqual([])
    })

    describe('the table and the handlers', () => {

        it('has a handler for every function of the table, and no handler without a row', () => {
            const handlers = new SvtWpAgentNextFunctionsHandlers(h.functions).getHandlerDefinitions()
            expect(handlers.map(({ type }) => type)).toEqual(EPIC_WP_AGENT_FUNCTIONS.map(({ name }) => name))
            expect(handlers.map(({ replyType }) => replyType)).toEqual(EPIC_WP_AGENT_FUNCTIONS.map(({ name }) => `${name}Reply`))
            expect(h.functions.names).toEqual(Object.values(Fn))
            expect([...SvtWpAgentNextKafka.FUNCTION_TYPES]).toEqual(Object.values(Fn))
            for (const name of Object.values(Fn)) {
                expect(SvtWpAgentNextKafka.MessageType[name]).toBe(name)
                expect(SvtWpAgentNextKafka.MessageType[`${name}Reply`]).toBe(`${name}Reply`)
                expect(SvtWpAgentNextKafka.REQUEST_TYPES).toContain(name)
                expect(SVT_WP_AGENT_NEXT_FUNCTION_TOOL_COMMANDS[name]).toEqual(expect.any(String))
            }
        })

        it('starts every requires with user and role, has a check for every key, and names no raw command', () => {
            const raw = LIST.commands.map(({ name }) => name)
            for (const fn of EPIC_WP_AGENT_FUNCTIONS) {
                expect(fn.requires.slice(0, 2)).toEqual([R.User, R.Role])
                expect(fn.requires.filter((key) => !h.requirements.enforced.includes(key))).toEqual([])
                if (fn.name !== Fn.Disconnect) {
                    // Disconnect is the agent command of the same name, one implementation (#462).
                    expect(raw).not.toContain(fn.name)
                }
            }
        })

        it('has the levels, requires, open projects, hints and tool commands of the ticket\'s table, written out here', () => {
            // The table of #462, with `noOldAgent` for Disconnect as the agent command has it (progress.md, #462).
            const MOVE = ['user', 'role', 'session', 'toolRunning', 'idle', 'noOldAgent', 'connected']
            const ON_ALIGNED = [...MOVE, 'waferLoaded', 'aligned']
            const expected: Record<string, unknown> = {
                Connect: [
                    'User', ['user', 'role', 'session', 'toolRunning', 'idle', 'machineRecord', 'noOldAgent'], null, [], 'Initialize',
                ],
                Disconnect: ['User', ['user', 'role', 'session', 'toolRunning', 'idle', 'noOldAgent'], null, [], 'Disconnect'],
                MoveChuckToSeparation: ['User', MOVE, 'any', ['openProject'], 'MoveChuckSeparation'],
                MoveChuckToOffAxis: ['User', MOVE, 'any', ['separation', 'openProject'], 'MoveChuckOffAxis'],
                MoveChuckToSafePosition: ['User', MOVE, 'any', ['separation', 'openProject'], 'MoveChuckSafePosition'],
                AlignLoadedWafer: ['Expert', [...MOVE, 'waferLoaded'], null, [], 'InitProbing'],
                MoveChuckToProbingArea: ['Expert', ON_ALIGNED, 'alignment', ['separation', 'openProject'], 'MoveChuckWide'],
                MoveToDie: ['Expert', ON_ALIGNED, 'alignment', ['separation', 'openProject'], 'MoveChuckRowColumn'],
                Contact: ['Expert', ON_ALIGNED, 'alignment', ['probingArea', 'openProject'], 'MoveChuckContact'],
            }
            const table = Object.fromEntries(EPIC_WP_AGENT_FUNCTIONS.map((fn) => [
                fn.name,
                [fn.level, fn.requires, fn.openProject, fn.hints, SVT_WP_AGENT_NEXT_FUNCTION_TOOL_COMMANDS[fn.name]],
            ]))
            expect(table).toEqual(expected)
            expect(EPIC_WP_AGENT_FUNCTIONS.map(({ name, params }) => [name, params])).toEqual([
                ['Connect', ['force']], ['Disconnect', []], ['MoveChuckToSeparation', []], ['MoveChuckToOffAxis', []],
                ['MoveChuckToSafePosition', []], ['AlignLoadedWafer', ['wpProjectId']], ['MoveChuckToProbingArea', []],
                ['MoveToDie', ['col', 'row', 'label']], ['Contact', []],
            ])
        })

        it('gives Connect and Disconnect the requires of the agent commands Initialize and Disconnect', () => {
            const requires = (name: string) => LIST.commands.find((command) => command.name === name)?.requires
            expect(EPIC_WP_AGENT_FUNCTIONS[0].requires).toEqual(requires('Initialize'))
            expect(EPIC_WP_AGENT_FUNCTIONS[1].requires).toEqual(requires('Disconnect'))
        })

        it('gives the hint openProject to every function that needs an open project, and only to them', () => {
            for (const fn of EPIC_WP_AGENT_FUNCTIONS) {
                expect(fn.hints.includes(EpicWpAgentHint.OpenProject)).toBe(fn.openProject !== null)
            }
            expect(SVT_WP_AGENT_NEXT_PROJECT_CHECKED_BY_TOOL).toEqual([Fn.MoveToDie])
        })

    })

    describe('the frame of a function', () => {

        it('refuses an unknown key (400) before sessionId and the requestId, and sends nothing', async () => {
            for (const fn of EPIC_WP_AGENT_FUNCTIONS) {
                expect(failure(await h.fn(fn.name, { ...keysOf(fn.name), colour: 'red', sessionId: 'x', requestId: 'r-key' }))).toEqual({
                    status: 'BadRequest',
                    code: 400,
                    message: `Unknown parameter 'colour' for ${fn.name}`,
                })
            }
            expect(failure(await h.fn(Fn.Contact, { sessionId: 0, requestId: 'r-key' }))).toEqual({
                status: 'BadRequest',
                code: 400,
                message: 'sessionId must be a positive integer: the id of the session that OpenSession gave',
            })
            expect(failure(await h.fn(Fn.Contact, { requestId: 'a b' })))
                .toMatchObject({ code: 400, message: expect.stringMatching(/^requestId must be 1 to 64/) as string })
            expect(h.tool.requests).toEqual([])
            // Neither took the requestId.
            expect(ok(await h.fn(Fn.Contact, { requestId: 'r-key' })).requestId).toBe('r-key')
        })

        it('takes a requestId once, in one store with ExecuteCommand', async () => {
            ok(await h.fn(Fn.MoveChuckToOffAxis, { requestId: 'r-once' }))
            expect(failure(await h.fn(Fn.MoveChuckToOffAxis, { requestId: 'r-once' })))
                .toEqual({ status: 'Conflict', code: 409, message: 'The request r-once was taken before' })
            expect(failure(await h.send({ command: 'ShowStatus', requestId: 'r-once' })))
                .toEqual({ status: 'Conflict', code: 409, message: 'The request r-once was taken before' })
            ok(await h.send({ command: 'ShowStatus', requestId: 'r-raw' }))
            expect(failure(await h.fn(Fn.Contact, { requestId: 'r-raw' }))).toMatchObject({ code: 409 })
            // A refusal of a check after the requestId was taken keeps it taken (the rule of ExecuteCommand).
            expect(failure(await h.fn(Fn.Contact, { requestId: 'r-refused' }, { userId: undefined }))).toMatchObject({ code: 401 })
            expect(failure(await h.fn(Fn.Contact, { requestId: 'r-refused' }))).toMatchObject({ code: 409 })
        })

        it('follows the sessions of #459: a manual request is refused in an exclusive session, one with its id passes', async () => {
            h.holdSession(12, 90, 'Measurement 1')
            expect(failure(await h.fn(Fn.MoveChuckToSeparation))).toMatchObject({
                status: 'Locked',
                message: expect.stringMatching(/: a request for that session carries its sessionId\. To work by hand/) as string,
            })
            expect(failure(await h.fn(Fn.MoveChuckToSeparation, { sessionId: 91 })))
                .toMatchObject({ status: 'Locked', message: expect.stringMatching(/^Session 91 is not the open session: /) as string })
            expect(h.tool.requests).toEqual([])
            ok(await h.fn(Fn.MoveChuckToSeparation, { sessionId: 90 }))
            expect(h.tool.commands).toEqual(['ShowStatus', 'MoveChuckSeparation'])
        })

        it('sets operation and lastResult with the name of the function, and answers { requestId, result, warnings }', async () => {
            h.tool.answer = () => undefined
            const replying = h.fn(Fn.MoveChuckToOffAxis, { requestId: 'r-op' })
            await h.flush()
            expect(h.state.current.operation).toMatchObject({ requestId: 'r-op', command: 'MoveChuckToOffAxis', userId: 12 })
            h.tool.waiting[0].reply(toolSuccess({ message: 'Tool', facts: svtWpAgentNextToolFacts() }))
            await h.flush()
            expect(h.state.current.operation).toMatchObject({ command: 'MoveChuckToOffAxis' })
            h.tool.waiting[0].reply(toolSuccess({ message: 'Moved off-axis', facts: svtWpAgentNextToolFacts() }))

            const reply = await replying
            expect(Object.keys(reply.data!)).toEqual(['requestId', 'result', 'warnings'])
            expect(ok(reply)).toEqual({
                requestId: 'r-op',
                result: { message: 'Moved off-axis', facts: expect.any(Object) as object },
                warnings: [],
            })
            expect(h.state.current.operation).toBeNull()
            expect(h.state.current.lastResult).toMatchObject({
                requestId: 'r-op',
                command: 'MoveChuckToOffAxis',
                userId: 12,
                status: 'Success',
                code: 0,
                message: 'Moved off-axis',
                warnings: [],
            })
            expect(h.state.current.facts).toMatchObject({ after: 'MoveChuckToOffAxis' })
        })

        it('reads the facts after a failure of the tool (409, 500, 503), as a command that needs the connection', async () => {
            h.tool.answer = (command) => command === 'MoveChuckOffAxis'
                ? toolError(409, 'The chuck is not in separation')
                : toolSuccess({ message: 'Tool', facts: svtWpAgentNextToolFacts() })
            expect(failure(await h.fn(Fn.MoveChuckToOffAxis)))
                .toEqual({ status: 'Conflict', code: 409, message: 'The chuck is not in separation' })
            await h.flush()
            expect(h.tool.commands).toEqual(['ShowStatus', 'MoveChuckOffAxis', 'ShowStatus'])
            expect(h.state.current.lastResult).toMatchObject({ command: 'MoveChuckToOffAxis', code: 409 })
        })

    })

    describe('the table: levels and requires', () => {

        it('runs nothing when the instance lost the partition while the checks ran (503, nothing set)', async () => {
            h.db.holdBack('GetAllUsers')
            const replying = h.fn(Fn.MoveChuckToOffAxis, { requestId: 'r-checks' })
            await vi.waitFor(() => expect(h.db.heldBackCount('GetAllUsers')).toBe(1))
            h.instance.left()
            h.db.release('GetAllUsers')
            expect(failure(await replying)).toEqual({
                status: 'Unavailable',
                code: 503,
                message: 'This agent instance does not serve WPSIM at this moment: send the command again in a few seconds',
            })
            expect(h.tool.requests).toEqual([])
            expect(h.slot.held).toBe(false)
            expect(h.state.current.operation).toBeNull()
            expect(h.state.current.lastResult).toBeNull()
            h.instance.assigned([0])
        })

        it('refuses a User an Expert function (403), and runs the User functions for a User', async () => {
            h.db.setUser(fakeUser({ role: SvtUserRole.User }))
            for (const fn of EPIC_WP_AGENT_FUNCTIONS) {
                const reply = await h.fn(fn.name, keysOf(fn.name))
                if (fn.level === SvtUserRole.Expert) {
                    expect(failure(reply)).toEqual({
                        status: 'Forbidden',
                        code: 403,
                        message: `${fn.name} needs the role Expert; user 12 has the role User`,
                    })
                }
                else {
                    expect(reply.status).toBe('Success')
                    if (fn.name === Fn.Disconnect) {
                        h.connect()
                    }
                }
            }
            expect(h.tool.commands).toEqual([
                'Initialize', 'Disconnect', 'ShowStatus', 'MoveChuckSeparation', 'ShowStatus', 'MoveChuckOffAxis', 'ShowStatus',
                'MoveChuckSafePosition',
            ])
        })

        /** Makes the check of each key fail, from the key `from` on; the expected text of each key's refusal. */
        const BREAK: Readonly<Record<string, { make: (harness: SvtWpAgentNextPipelineHarness) => void; text: RegExp }>> = {
            [R.User]: { make: () => undefined, text: /needs a user: send the header svt_userId$/ },
            [R.Role]: { make: (harness) => harness.db.setUser(fakeUser({ isActive: false })), text: /^User 12 is switched off$/ },
            [R.Session]: { make: (harness) => harness.endSession(), text: /needs a session: take control first \(OpenSession\)$/ },
            [R.ToolRunning]: {
                make: (harness) => {
                    harness.tool.running = false
                },
                text: /^The tool is not running$/,
            },
            [R.Idle]: { make: (harness) => harness.slot.take('SetLoadedWafer'), text: /^SetLoadedWafer is running since / },
            [R.MachineRecord]: { make: (harness) => harness.db.setMachine(MACHINE, null), text: /^The DB has no WP machine named WPSIM$/ },
            [R.NoOldAgent]: {
                make: (harness) => harness.requirements.register(
                    R.NoOldAgent,
                    () => new SvtWpAgentNextRequestError(EpicWpAgentReplyStatus.Conflict, 'An old WPAgent listener runs for WPSIM'),
                ),
                text: /^An old WPAgent listener runs for WPSIM$/,
            },
            [R.Connected]: {
                make: (harness) => harness.state.update({ connection: NOT_CONNECTED }),
                text: /^Not connected to the machine/,
            },
            [R.WaferLoaded]: {
                make: (harness) => harness.state.update({ setup: { wafer: null, probeCard: null } }),
                text: /^No wafer is recorded as loaded on WPSIM/,
            },
            [R.Aligned]: { make: (harness) => harness.state.update({ alignment: null }), text: /^The loaded wafer is not aligned/ },
        }

        for (const fn of EPIC_WP_AGENT_FUNCTIONS) {
            it(`${fn.name}: refuses with each key of its requires, in their order, before anything is sent`, async () => {
                for (let index = 0; index < fn.requires.length; index += 1) {
                    make()
                    for (const key of fn.requires.slice(index)) {
                        BREAK[key].make(h)
                    }
                    const header = index === 0 ? { userId: undefined } : {}
                    const reply = await h.fn(fn.name, keysOf(fn.name), header)
                    expect(reply.error.message, `${fn.name}, ${fn.requires[index]}`).toMatch(BREAK[fn.requires[index]].text)
                    expect(h.tool.requests).toEqual([])
                    expect(h.state.current.lastResult).toBeNull()
                    expect(h.state.current.operation).toBeNull()
                    expect(h.problems).toEqual([])
                }
            })
        }

        it('Contact needs the alignment; the raw MoveChuckContact needs only a recorded wafer', async () => {
            h.state.update({ alignment: null })
            expect(failure(await h.fn(Fn.Contact)))
                .toEqual({ status: 'Conflict', code: 409, message: 'The loaded wafer is not aligned: run InitProbing first' })
            expect((await h.send({ command: 'MoveChuckContact' })).status).toBe('Success')
            expect(h.tool.commands).toEqual(['MoveChuckContact'])
        })

    })

    describe('Connect and Disconnect: the code of Initialize and Disconnect', () => {

        /** How a case is sent: the agent command of ExecuteCommand, or the function; and its name in `lastResult`. */
        type Way = { raw: string; fn: EpicWpAgentFunction; params?: Record<string, unknown> }

        /**
         * One case through ExecuteCommand and through the function, each on a new harness: what the tool got, the reply,
         * and what the state says after must be the same (the times and the name aside).
         */
        async function both(setup: (harness: SvtWpAgentNextPipelineHarness) => void, way: Way): Promise<void> {
            const outcomes = []
            for (const raw of [true, false]) {
                make()
                setup(h)
                const params = way.params ?? {}
                const reply = raw ? await h.send({ command: way.raw, params }) : await h.fn(way.fn, params)
                const { connection, lastResult, facts } = h.state.current
                expect(lastResult?.command).toBe(raw ? way.raw : way.fn)
                outcomes.push({
                    status: reply.status,
                    error: reply.error,
                    result: reply.status === EpicWpAgentReplyStatus.Success ? (reply.data as { result: unknown }).result : null,
                    requests: h.tool.requests.map(({ command, params: sent }) => ({ command, params: sent })),
                    connection: { ...connection, since: connection.since === null ? null : 'set' },
                    lastResult: lastResult && { status: lastResult.status, code: lastResult.code, message: lastResult.message },
                    facts: facts && { projectName: facts.projectName },
                })
            }
            expect(outcomes[1]).toEqual(outcomes[0])
        }

        const connect = (params: Record<string, unknown> = {}): Way => ({ raw: 'Initialize', fn: Fn.Connect, params })
        const disconnect: Way = { raw: 'Disconnect', fn: Fn.Disconnect }

        it('connect from not connected, with the address of the record read now', async () => {
            await both((harness) => {
                harness.state.update({ connection: NOT_CONNECTED })
                harness.setRecord('192.0.2.20', 35556)
            }, connect())
            expect(h.tool.requests[0].params).toEqual({ address: '192.0.2.20', port: 35556, force: false })
            expect(h.state.current.connection).toMatchObject({ connected: true, address: '192.0.2.20', port: 35556, lastError: null })
        })

        it('connect again with force, and without it (since kept)', async () => {
            await both(() => undefined, connect({ force: true }))
            await both(() => undefined, connect({ force: 'no' }))
        })

        it('a failed connect writes its reason, but keeps the warning about remote mode', async () => {
            const fail = (lastError: string | null) => (harness: SvtWpAgentNextPipelineHarness) => {
                harness.state.update({ connection: { ...NOT_CONNECTED, lastError } })
                harness.tool.answer = () => toolError(503, 'The machine at 192.0.2.10:35555 is not reachable')
            }
            await both(fail(null), connect())
            expect(h.state.current.connection.lastError).toBe('The machine at 192.0.2.10:35555 is not reachable')
            await both(fail(REMOTE_MODE_WARNING), connect())
            expect(h.state.current.connection.lastError).toBe(REMOTE_MODE_WARNING)
            // While connected a failed Initialize changes nothing.
            await both((harness) => {
                harness.tool.answer = () => toolError(500, 'SENTIO refused')
            }, connect())
            expect(h.state.current.connection.connected).toBe(true)
        })

        it('disconnect keeps lastError, and a refused force is the same 400', async () => {
            const lastError = 'The machine does not answer since 2026-12-11T10:00:00.000Z'
            await both((harness) => harness.connect({ lastError }), disconnect)
            expect(h.state.current.connection).toEqual({ ...NOT_CONNECTED, lastError })
            expect(failure(await h.fn(Fn.Connect, { force: 5 })))
                .toEqual(failure(await h.send({ command: 'Initialize', params: { force: 5 } })))
        })

    })

    describe('the open project (decision 4)', () => {

        const ANY = Fn.MoveChuckToOffAxis
        const ALIGNMENT = Fn.MoveChuckToProbingArea

        it('reads the machine before the move, and sends the move with a project open', async () => {
            make('ER2_other')
            ok(await h.fn(ANY))
            expect(h.tool.commands).toEqual(['ShowStatus', 'MoveChuckOffAxis'])
            expect(h.tool.requests[0].params).toEqual({})
            make(ALIGNED)
            ok(await h.fn(ALIGNMENT))
            expect(h.tool.commands).toEqual(['ShowStatus', 'MoveChuckWide'])
        })

        it('compares the project of the alignment without case and with .trex, as the tool does', async () => {
            make('er2_example_notchw_arroww.TREX')
            ok(await h.fn(Fn.Contact))
            expect(h.tool.commands).toEqual(['ShowStatus', 'MoveChuckContact'])
        })

        /** One refusal of the open project: nothing moved, the facts of the read in the state, lastResult, the slot free. */
        async function refused(name: EpicWpAgentFunction, expected: { status: string; code: number; message: string }) {
            expect(failure(await h.fn(name, { requestId: `r-${name}` }))).toEqual(expected)
            expect(h.tool.commands).toEqual(['ShowStatus'])
            expect(h.state.current.lastResult).toMatchObject({
                requestId: `r-${name}`,
                command: name,
                status: expected.status,
                code: expected.code,
                message: expected.message,
            })
            expect(h.state.current.operation).toBeNull()
            expect(h.slot.held).toBe(false)
            expect(h.state.current.unmet).not.toContain('idle')
        }

        it('no project open: 409, for an "any" and an "alignment" function, with the facts of the read in the state', async () => {
            for (const name of [ANY, ALIGNMENT]) {
                make('')
                await refused(name, { status: 'Conflict', code: 409, message: NO_PROJECT })
                expect(h.state.current.facts).toMatchObject({ after: 'ShowStatus', projectName: '' })
                expect(h.state.current.hints).toContain(EpicWpAgentHint.OpenProject)
            }
        })

        it('another project than that of the alignment: 409 for an "alignment" function; an "any" function moves', async () => {
            make('ER2_other_NotchW_ArrowW')
            await refused(ALIGNMENT, {
                status: 'Conflict',
                code: 409,
                message: 'The machine has the project ER2_other_NotchW_ArrowW open, not ER2_example_NotchW_ArrowW, the project of the '
                    + 'recorded alignment: align the wafer again (AlignLoadedWafer)',
            })
            make('ER2_other_NotchW_ArrowW')
            ok(await h.fn(ANY))
        })

        it('the project could not be read: 503 with the reason, for both kinds', async () => {
            for (const name of [ANY, ALIGNMENT]) {
                make(null)
                h.tool.answer = () => toolSuccess({
                    message: 'Tool',
                    facts: svtWpAgentNextToolFacts({ projectName: null, errors: ['get_project: SENTIO did not answer'] }),
                })
                await refused(name, {
                    status: 'Unavailable',
                    code: 503,
                    message: 'The open project could not be read from the machine: get_project: SENTIO did not answer. Nothing was moved',
                })
                expect(h.state.current.facts).toMatchObject({ after: 'ShowStatus', projectName: null })
            }
        })

        it('the read failed: 503 with the error of the tool, or when the tool ended during it', async () => {
            h.tool.answer = () => toolError(503, 'No answer from the machine')
            await refused(ANY, {
                status: 'Unavailable',
                code: 503,
                message: 'The open project could not be read from the machine: No answer from the machine. Nothing was moved',
            })
            make()
            h.tool.answer = () => undefined
            const replying = h.fn(ALIGNMENT)
            await h.flush()
            h.tool.end()
            expect(failure(await replying)).toEqual({
                status: 'Unavailable',
                code: 503,
                message: 'The open project could not be read from the machine: The tool ended before the reply to ShowStatus. Nothing was '
                    + 'moved',
            })
            expect(h.tool.commands).toEqual(['ShowStatus'])
            expect(h.state.current.lastResult).toMatchObject({ command: ALIGNMENT, code: 503 })
        })

        it('sends no move when the instance lost the partition, or the tool ended, during the read', async () => {
            const NOT_ACTIVE = 'This agent instance does not serve WPSIM at this moment: send the command again in a few seconds'
            const read = toolSuccess({ message: 'Tool', facts: svtWpAgentNextToolFacts() })
            h.tool.answer = () => undefined
            const lost = h.fn(ANY, { requestId: 'r-lost' })
            await vi.waitFor(() => expect(h.tool.waiting).toHaveLength(1))
            h.instance.left()
            h.tool.waiting[0].reply(read)
            expect(failure(await lost)).toEqual({ status: 'Unavailable', code: 503, message: NOT_ACTIVE })
            expect(h.tool.commands).toEqual(['ShowStatus'])
            expect(h.state.current.lastResult).toMatchObject({ requestId: 'r-lost', command: ANY, code: 503, message: NOT_ACTIVE })
            expect(h.slot.held).toBe(false)
            h.instance.assigned([0])

            make()
            h.tool.answer = () => undefined
            const ended = h.fn(ALIGNMENT)
            await vi.waitFor(() => expect(h.tool.waiting).toHaveLength(1))
            h.tool.waiting[0].reply(read)
            h.tool.running = false
            expect(failure(await ended)).toEqual({ status: 'Unavailable', code: 503, message: 'The tool is not running' })
            expect(h.tool.commands).toEqual(['ShowStatus'])
            expect(h.state.current.lastResult).toMatchObject({ command: ALIGNMENT, code: 503 })
        })

        it('needs no read for Connect, Disconnect, AlignLoadedWafer and MoveToDie', async () => {
            for (const name of [Fn.Connect, Fn.Disconnect, Fn.AlignLoadedWafer, Fn.MoveToDie]) {
                make('')
                const reply = await h.fn(name, keysOf(name))
                expect(reply.status, name).toBe('Success')
                expect(h.tool.commands[0]).toBe(SVT_WP_AGENT_NEXT_FUNCTION_TOOL_COMMANDS[name])
            }
        })

        it('has the hint openProject in the state while connected with facts that name no project', () => {
            h.state.update({ facts: factsOf('') })
            expect(h.state.current.hints).toEqual([EpicWpAgentHint.OpenProject])
            h.state.update({ facts: factsOf(ALIGNED) })
            expect(h.state.current.hints).toEqual([])
            h.state.update({ facts: factsOf(''), connection: NOT_CONNECTED })
            expect(h.state.current.hints).toEqual([])
        })

        function factsOf(projectName: string) {
            return {
                readAt: new Date().toISOString(),
                after: 'ShowStatus',
                x: 0,
                y: 0,
                z: 9800,
                chuckZPositionState: 'In Separation',
                currentWorkingArea: 'Probing',
                cameraMountPoint: 'Probing',
                waferMapDiePosition: null,
                dieIndex: null,
                totalDiesNumber: null,
                projectName,
                errors: [],
            }
        }

    })

    describe('AlignLoadedWafer', () => {

        it('sends InitProbing with the project, its alignment project, its die and the orientations, and records it', async () => {
            const reply = ok(await h.fn(Fn.AlignLoadedWafer, { wpProjectId: 7, requestId: 'r-align' }))
            expect(h.tool.requests.map(({ command, params }) => ({ command, params }))).toEqual([{
                command: 'InitProbing',
                params: {
                    projectName: 'ER2_example_NotchW_ArrowW',
                    alignmentProject: 'ER2_example_align',
                    align_die_col: -1,
                    align_die_row: 1,
                    waferOrientation: 'West',
                    probeCardOrientation: 'West',
                },
            }])
            expect(reply).toMatchObject({ requestId: 'r-align', warnings: [], result: { message: 'Aligned' } })
            // The two reads of the DB agent, without a header.
            expect(h.db.requests.filter(({ type }) => type.startsWith('GetAll') && type !== 'GetAllUsers')).toEqual([
                { type: 'GetAllWaferProbeProjects', data: { filter: { ids: [7] } }, options: {} },
                { type: 'GetAllWafers', data: { filter: { ids: [24] } }, options: {} },
            ])
            expect(h.db.alignments).toEqual([expect.objectContaining({
                waferLoadId: 612,
                projectName: 'ER2_example_NotchW_ArrowW',
                alignmentProject: 'ER2_example_align',
                alignDieCol: -1,
                alignDieRow: 1,
                alignedByUserId: 12,
            })])
            expect(h.state.current.alignment)
                .toMatchObject({ loadId: 612, alignmentProject: 'ER2_example_align', die: { col: -1, row: 1 } })
            expect(h.state.current.lastResult).toMatchObject({ requestId: 'r-align', command: 'AlignLoadedWafer', status: 'Success' })
        })

        it('refuses a wpProjectId that is not a positive integer (400) before anything else', async () => {
            for (const wpProjectId of [undefined, '7', 0, 1.5]) {
                expect(failure(await h.fn(Fn.AlignLoadedWafer, { wpProjectId }))).toEqual({
                    status: 'BadRequest',
                    code: 400,
                    message: 'wpProjectId must be a positive integer: the id of a WP project',
                })
            }
            expect(h.db.requests.filter(({ type }) => type !== 'GetAllUsers')).toEqual([])
        })

        /** A refusal of the fit: nothing is sent to the tool, and the operation ends with lastResult. */
        async function refused(code: number, message: string): Promise<void> {
            await refusedWith(h.fn(Fn.AlignLoadedWafer, { wpProjectId: 7 }), code, message)
        }

        async function refusedWith(reply: Promise<SvtWpAgentNextReply>, code: number, message: string): Promise<void> {
            expect(failure(await reply)).toMatchObject({ code, message })
            expect(h.tool.requests).toEqual([])
            expect(h.db.alignments).toEqual([])
            expect(h.state.current.lastResult).toMatchObject({ command: 'AlignLoadedWafer', code, message })
            expect(h.state.current.operation).toBeNull()
            expect(h.slot.held).toBe(false)
        }

        it('refuses by each row of its table, in its order', async () => {
            const name = 'ER2_example_NotchW_ArrowW'
            h.db.projects.clear()
            await refused(404, 'The DB has no WP project 7')
            make()
            h.db.projects.set(7, fakeWpProject({ wpMachineId: 2, waferTypeId: 5 }))
            h.db.missingWafers.add(24)
            await refused(409, `The project ${name} is of another machine: pick a project of WPSIM`)
            make()
            h.db.projects.set(7, fakeWpProject({ waferTypeId: 5 }))
            h.db.missingWafers.add(24)
            await refused(409, 'The loaded wafer 24 is not in the DB: record the wafer again (SetLoadedWafer)')
            make()
            h.db.projects.set(7, fakeWpProject({ waferTypeId: 5, orientation: 'East' }))
            await refused(409, `The project ${name} is for another wafer type than the loaded wafer: pick a project of its wafer type`)
            make()
            h.db.projects.set(7, fakeWpProject({ orientation: 'East', alignmentDie: '1.1' }))
            await refused(409, `The project ${name} is for the orientation East; the loaded wafer is recorded with West: pick a project of `
                + 'that orientation, or record the wafer again (SetLoadedWafer)')
            make()
            h.db.projects.set(7, fakeWpProject({ alignmentDie: '1.1', alignmentProjectName: null }))
            await refused(409, `The project ${name} has no valid alignment die ("1.1"): correct the project (col,row)`)
            make()
            h.db.projects.set(7, fakeWpProject({ alignmentProjectName: null }))
            await refused(409, `The project ${name} has no alignment project: set it in the project`)
        })

        it('refuses with its own text when the record of the machine went away after the checks (404)', async () => {
            h.db.holdBack('GetAllUsers')
            const replying = h.fn(Fn.AlignLoadedWafer, { wpProjectId: 7 })
            await vi.waitFor(() => expect(h.db.heldBackCount('GetAllUsers')).toBe(1))
            h.state.update({ machine: null })
            h.db.release('GetAllUsers')
            await refusedWith(replying, 404, 'The DB has no record of the WP machine WPSIM any more: nothing was sent. Check the machine '
                + 'in the DB, then align again')
        })

        it('reads the project again at every call: a corrected project counts at once', async () => {
            h.db.projects.set(7, fakeWpProject({ alignmentProjectName: null }))
            await refused(409, 'The project ER2_example_NotchW_ArrowW has no alignment project: set it in the project')
            h.db.projects.set(7, fakeWpProject({ alignmentProjectName: 'ER2_example_NotchW_ArrowW' }))
            ok(await h.fn(Fn.AlignLoadedWafer, { wpProjectId: 7 }))
            expect(h.tool.requests[0].params).toMatchObject({ alignmentProject: 'ER2_example_NotchW_ArrowW' })
        })

        it('answers 503 when the DB agent is away for either read, or answers another status', async () => {
            for (const type of ['GetAllWaferProbeProjects', 'GetAllWafers']) {
                make()
                h.db.answer(type, () => {
                    throw new Error('The DB agent did not answer within 2000 ms')
                })
                await refused(503, 'The DB agent does not answer: The DB agent did not answer within 2000 ms')
                make()
                h.db.answer(type, ({ type: asked }) => dbReply(`${asked}Reply`, EpicKafkaReplyStatus.UnexpectedError, null, 'Boom'))
                await refused(503, 'The DB agent answered UnexpectedError: Boom')
                make()
                h.db.answer(type, ({ type: asked }) => dbReply(`${asked}Reply`, EpicKafkaReplyStatus.Success, { rows: [] }))
                await refused(503, 'The DB agent sent data that the agent cannot read')
            }
        })

        it('records nothing when the tool fails, and reads the facts after it', async () => {
            h.tool.answer = (command) => command === 'InitProbing'
                ? toolError(500, 'InitProbing failed at step 7 of 9 (Align the wafer on die col=-1, row=1): no pattern')
                : toolSuccess({ message: 'Tool', facts: svtWpAgentNextToolFacts() })
            expect(failure(await h.fn(Fn.AlignLoadedWafer, { wpProjectId: 7 }))).toMatchObject({ status: 'UnexpectedError', code: 500 })
            await h.flush()
            expect(h.tool.commands).toEqual(['InitProbing', 'ShowStatus'])
            expect(h.db.alignments).toEqual([])
            expect(h.state.current.lastResult).toMatchObject({ command: 'AlignLoadedWafer', code: 500 })
        })

        it('passes the progress of the tool', async () => {
            h.tool.answer = () => undefined
            const replying = h.fn(Fn.AlignLoadedWafer, { wpProjectId: 7 })
            await vi.waitFor(() => expect(h.tool.waiting).toHaveLength(1))
            h.tool.waiting[0].progress({ step: 2, of: 9, what: 'Open project' })
            expect(h.state.current.operation)
                .toMatchObject({ command: 'AlignLoadedWafer', progress: { step: 2, of: 9, what: 'Open project' } })
            h.tool.waiting[0].reply(toolSuccess({ projectName: 'P', alignmentProject: 'A', alignDie: { col: -1, row: 1 } }))
            ok(await replying)
        })

    })

    describe('MoveToDie', () => {

        it('sends MoveChuckRowColumn with col and row, or the label, and the project of the alignment', async () => {
            ok(await h.fn(Fn.MoveToDie, { col: 0, row: -1 }))
            ok(await h.fn(Fn.MoveToDie, { label: 'SEG3' }))
            expect(h.tool.requests.map(({ command, params }) => ({ command, params }))).toEqual([
                { command: 'MoveChuckRowColumn', params: { col: 0, row: -1, projectName: ALIGNED } },
                { command: 'MoveChuckRowColumn', params: { label: 'SEG3', projectName: ALIGNED } },
            ])
        })

        it('refuses both forms at once, and neither (400)', async () => {
            for (const data of [{}, { col: 0, row: 1, label: 'SEG3' }, { col: 0 }, { label: '' }]) {
                expect(failure(await h.fn(Fn.MoveToDie, data)))
                    .toEqual({ status: 'BadRequest', code: 400, message: 'MoveToDie takes col and row, or a label' })
            }
            expect(h.tool.requests).toEqual([])
        })

        it('passes the 409 of the tool through when SENTIO has another project open', async () => {
            const text = 'projectName \'ER2_example_NotchW_ArrowW\' is not the open project \'ER2_other\': open it first (OpenProject)'
            h.tool.answer = (command) => command === 'MoveChuckRowColumn' ? toolError(409, text) : toolSuccess({ message: 'Tool' })
            expect(failure(await h.fn(Fn.MoveToDie, { col: 0, row: -1 }))).toEqual({ status: 'Conflict', code: 409, message: text })
            expect(h.state.current.lastResult).toMatchObject({ command: 'MoveToDie', code: 409, message: text })
        })

    })

})
