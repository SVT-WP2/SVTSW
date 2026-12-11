import { EpicWpAgentMock } from 'epic-ui/api/__mock__'
import {
    SvtAuthUser,
    SvtUserRole,
    EpicWpAgentCommand,
    EpicWpAgentMachineState,
    EpicWpAgentReplyStatus,
    EpicWpAgentRequirement,
    EpicWpAgentState,
    EpicWpAgentStateRequirement,
    EpicWpAgentStateSession,
} from 'svt-ts-types'

import { EpicWpMachineAgent } from './epic-wp-machine-agent.models'

import Agent = EpicWpMachineAgent
import Key = EpicWpAgentRequirement


const T0 = '2026-12-01T10:00:00.000Z'
const ME: SvtAuthUser = { id: 4, login: 'user', name: 'Mock User', role: SvtUserRole.User }
const EXPERT: SvtAuthUser = { id: 3, login: 'expert', name: 'Mock Expert', role: SvtUserRole.Expert }
const OTHERS: EpicWpAgentStateSession = { id: 7, userId: 99, userName: 'Mock Operator', process: 'Manual', openedAt: T0 }
const MINE: EpicWpAgentStateSession = { id: 8, userId: ME.id, userName: ME.name, process: 'Manual', openedAt: T0 }
/** An exclusive session of a program of my user (#459). */
const MY_PROCESS: EpicWpAgentStateSession = { id: 9, userId: ME.id, userName: ME.name, process: 'Measurement 1', openedAt: T0 }

function state(change: Partial<EpicWpAgentState> = {}): EpicWpAgentState {
    return EpicWpAgentMock.newState({ unmet: [], ...change }, T0)
}

function online(change: Partial<EpicWpAgentState> = {}): EpicWpAgentMachineState {
    return { online: true, receivedAt: T0, state: state(change) }
}

/** A command that requires `keys` (after `user` and `role`), of the level `User`. */
function command(keys: string[], level = SvtUserRole.User): Pick<EpicWpAgentCommand, 'level' | 'requires'> {
    return { level: level as EpicWpAgentCommand['level'], requires: [Key.User, Key.Role, ...keys] as EpicWpAgentRequirement[] }
}

const ALL = [Key.Session, Key.ToolRunning, Key.Idle, Key.NoOldAgent, Key.Connected, Key.WaferLoaded, Key.Aligned]
const unmet = (...keys: EpicWpAgentStateRequirement[]) => keys

describe('EpicWpMachineAgent.whyCommandCannotRun', () => {

    const why = Agent.whyCommandCannotRun

    it('1: the agent is offline (also before the first state)', () => {
        expect(why(command(ALL), { ...online(), online: false }, ME)).toBe('The agent is not running')
        expect(why(command(ALL), null, ME)).toBe('The agent is not running')
        expect(why(command(ALL), { online: true, receivedAt: T0, state: null }, ME)).toBe('The agent is not running')
    })

    it('2: my role is below the level of the command', () => {
        expect(why(command([], SvtUserRole.Expert), online(), ME)).toBe('Needs the role Expert')
        expect(why(command([], SvtUserRole.Expert), online(), EXPERT)).toBeNull()
        expect(why(command([], SvtUserRole.Developer), online(), null)).toBe('Needs the role Developer')
    })

    it('3: another user holds the machine and the command needs a session', () => {
        expect(why(command([Key.Session]), online({ session: OTHERS }), ME)).toBe('Held by Mock Operator')
        expect(why(command([Key.Session]), online({ session: { ...OTHERS, userName: null } }), ME)).toBe('Held by user 99')
        expect(why(command([]), online({ session: OTHERS }), ME)).toBeNull()
    })

    it('3: a process of my own user holds the machine and the command needs a session (#459)', () => {
        expect(why(command([Key.Session]), online({ session: MY_PROCESS }), ME)).toBe('Held by your process Measurement 1')
        expect(why(command([Key.Session]), online({ session: { ...MINE, process: 'manual' } }), ME)).toBe('Held by your process manual')
        expect(why(command([]), online({ session: MY_PROCESS }), ME)).toBeNull()
        expect(why(command([Key.Session]), online({ session: MINE }), ME)).toBeNull()
    })

    it('4: the tool is not running', () => {
        expect(why(command([Key.ToolRunning]), online({ unmet: unmet(Key.ToolRunning) }), ME)).toBe('The tool is not running')
    })

    it('5: a command is running: its name, or "A command is running" while a session message holds the slot', () => {
        const operation = { requestId: 'r1', command: 'RunPTPA', userId: 99, startedAt: T0, progress: null }
        expect(why(command([Key.Idle]), online({ operation, unmet: unmet(Key.Idle) }), ME)).toBe('RunPTPA is running')
        expect(why(command([Key.Idle]), online({ unmet: unmet(Key.Idle) }), ME)).toBe('A command is running')
    })

    it('6: an old WPAgent runs for this machine', () => {
        const agent = online({ oldAgent: { active: true, seenAt: T0 } })
        expect(why(command([Key.NoOldAgent]), agent, ME)).toBe('An old WPAgent runs for this machine')
        expect(why(command([]), agent, ME)).toBeNull()
    })

    it('7: not connected', () => {
        expect(why(command([Key.Connected]), online({ unmet: unmet(Key.Connected) }), ME)).toBe('Not connected: press Connect')
    })

    it('8: no wafer is recorded as loaded', () => {
        expect(why(command([Key.WaferLoaded]), online({ unmet: unmet(Key.WaferLoaded) }), ME)).toBe('No wafer is recorded as loaded')
    })

    it('9: the wafer is not aligned', () => {
        expect(why(command([Key.Aligned]), online({ unmet: unmet(Key.Aligned) }), ME)).toBe('The wafer is not aligned: align it first')
    })

    it('gives the first reason in the order of the agent when two apply', () => {
        const everything = online({
            session: OTHERS,
            oldAgent: { active: true, seenAt: T0 },
            unmet: unmet(Key.ToolRunning, Key.Connected, Key.Idle, Key.WaferLoaded, Key.Aligned),
        })
        expect(why(command(ALL, SvtUserRole.Expert), { ...everything, online: false }, ME)).toBe('The agent is not running')
        expect(why(command(ALL, SvtUserRole.Expert), everything, ME)).toBe('Needs the role Expert')
        expect(why(command(ALL), everything, ME)).toBe('Held by Mock Operator')
        expect(why(command(ALL), online({ ...everything.state, session: null }), ME)).toBe('The tool is not running')
        const toolAndIdle = online({ unmet: unmet(Key.Idle, Key.ToolRunning) })
        expect(why(command([Key.Idle, Key.ToolRunning]), toolAndIdle, ME)).toBe('The tool is not running')
        const connectedAndWafer = online({ unmet: unmet(Key.Connected, Key.WaferLoaded, Key.Aligned) })
        expect(why(command([Key.Aligned, Key.WaferLoaded, Key.Connected]), connectedAndWafer, ME)).toBe('Not connected: press Connect')
        expect(why(command([Key.Aligned, Key.WaferLoaded]), connectedAndWafer, ME)).toBe('No wafer is recorded as loaded')
    })

    it('checks an old WPAgent after the tool and a running command, before the connection, as the agent does', () => {
        const oldAgent = { active: true, seenAt: T0 }
        const operation = { requestId: 'r1', command: 'RunPTPA', userId: 99, startedAt: T0, progress: null }
        const keys = [Key.Session, Key.ToolRunning, Key.Idle, Key.NoOldAgent, Key.Connected]
        expect(why(command(keys), online({ oldAgent, unmet: unmet(Key.ToolRunning, Key.Connected) }), ME)).toBe('The tool is not running')
        expect(why(command(keys), online({ oldAgent, operation, unmet: unmet(Key.Idle, Key.Connected) }), ME)).toBe('RunPTPA is running')
        expect(why(command(keys), online({ oldAgent, unmet: unmet(Key.Connected) }), ME)).toBe('An old WPAgent runs for this machine')
    })

    it('ignores a key that it does not know, machineRecord, and an unmet key that the command does not require', () => {
        expect(why(command(['someFutureRule', Key.MachineRecord]), online(), ME)).toBeNull()
        expect(why(command([]), online({ unmet: unmet(Key.ToolRunning, Key.Connected, Key.Idle) }), ME)).toBeNull()
    })

    it('does not count "no session" as a reason, nor my own session', () => {
        expect(why(command([Key.Session]), online({ session: null }), ME)).toBeNull()
        expect(why(command([Key.Session]), online({ session: MINE }), ME)).toBeNull()
    })

})

describe('EpicWpMachineAgent.whyNamedCommandCannotRun', () => {

    const list = EpicWpAgentMock.getCommands().filter((command) => command.name === 'ShowStatus')

    it('says that the agent is offline before anything else', () => {
        expect(Agent.whyNamedCommandCannotRun('ShowStatus', null, { ...online(), online: false }, ME)).toBe('The agent is not running')
    })

    it('says that the list is being read, or could not be read, or has no such command', () => {
        expect(Agent.whyNamedCommandCannotRun('ShowStatus', null, online(), ME, true)).toBe('The command list of the agent is being read')
        expect(Agent.whyNamedCommandCannotRun('ShowStatus', null, online(), ME)).toBe(Agent.TEXT.commandsUnknown)
        expect(Agent.whyNamedCommandCannotRun('Initialize', list, online(), EXPERT)).toBe('The agent has no command Initialize')
        expect(Agent.whyNamedCommandCannotRun('ShowStatus', list, online(), EXPERT)).toBeNull()
    })

    it('Read now (ShowStatus) needs the role Expert since #464: a raw command', () => {
        expect(Agent.whyNamedCommandCannotRun('ShowStatus', list, online(), ME)).toBe('Needs the role Expert')
    })

})

describe('EpicWpMachineAgent: the states one after the other', () => {

    it('isOlderState: a lower seq, or the same seq sent earlier, of the same run', () => {
        const current = state({ seq: 10, sentAt: '2026-12-01T10:00:10.000Z' })
        expect(Agent.isOlderState({ ...current, seq: 9 }, current)).toBe(true)
        expect(Agent.isOlderState({ ...current, sentAt: '2026-12-01T10:00:09.000Z' }, current)).toBe(true)
        expect(Agent.isOlderState(current, current)).toBe(false)
        expect(Agent.isOlderState({ ...current, seq: 11 }, current)).toBe(false)
        const otherRun = { ...current, seq: 1, agent: { ...current.agent, startedAt: '2026-12-01T11:00:00.000Z' } }
        expect(Agent.isOlderState(otherRun, current)).toBe(false)
    })

    it('isNewDocument: another run, seq or sentAt', () => {
        const current = state({ seq: 10 })
        expect(Agent.isNewDocument(null, current)).toBe(true)
        expect(Agent.isNewDocument(current, { ...current })).toBe(false)
        expect(Agent.isNewDocument(current, { ...current, seq: 11 })).toBe(true)
        expect(Agent.isNewDocument(current, { ...current, sentAt: '2026-12-01T10:00:05.000Z' })).toBe(true)
    })

    it('isToolChanged: the version or the start of the tool changed', () => {
        const before = state()
        expect(Agent.isToolChanged(null, before)).toBe(false)
        expect(Agent.isToolChanged(before, { ...before, seq: 2 })).toBe(false)
        expect(Agent.isToolChanged(before, { ...before, tool: { ...before.tool, version: '0.2.0' } })).toBe(true)
        expect(Agent.isToolChanged(before, { ...before, tool: { ...before.tool, startedAt: '2026-12-01T10:01:00.000Z' } })).toBe(true)
    })

    it('sessionNoticeOf: another user took my session over', () => {
        const before = state({ session: MINE })
        expect(Agent.sessionNoticeOf(before, { ...before, seq: 2, session: OTHERS }, ME.id)).toBe('Mock Operator took over the machine')
        expect(Agent.sessionNoticeOf(before, { ...before, seq: 2, session: { ...OTHERS, userName: null } }, ME.id))
            .toBe('user 99 took over the machine')
    })

    it('sessionNoticeOf: a process of my own user took my session over (#459)', () => {
        const before = state({ session: MINE })
        expect(Agent.sessionNoticeOf(before, { ...before, seq: 2, session: MY_PROCESS }, ME.id))
            .toBe('Your process Measurement 1 took over the machine')
    })

    it('sessionNoticeOf: nothing about a session of my process, which was not the page\'s (#459)', () => {
        const before = state({ session: MY_PROCESS })
        expect(Agent.sessionNoticeOf(before, { ...before, seq: 2, session: OTHERS }, ME.id)).toBeNull()
        expect(Agent.sessionNoticeOf(before, { ...before, seq: 2, session: MINE }, ME.id)).toBeNull()
        expect(Agent.sessionNoticeOf(before, { ...before, seq: 2, session: { ...MY_PROCESS, id: 10 } }, ME.id)).toBeNull()
    })

    it('sessionNoticeOf: the agent restarted and my session ended', () => {
        const before = state({ session: MINE })
        const restarted = state({ session: null, agent: { ...before.agent, startedAt: '2026-12-01T11:00:00.000Z' } })
        expect(Agent.sessionNoticeOf(before, restarted, ME.id)).toBe('The agent restarted: your session ended')
    })

    it('sessionNoticeOf: nothing when I released, when it was not mine, or when it stays', () => {
        const before = state({ session: MINE })
        expect(Agent.sessionNoticeOf(before, { ...before, seq: 2, session: null }, ME.id)).toBeNull()
        expect(Agent.sessionNoticeOf(before, { ...before, seq: 2 }, ME.id)).toBeNull()
        expect(Agent.sessionNoticeOf(before, { ...before, seq: 2, session: { ...MINE, id: 9 } }, ME.id)).toBeNull()
        expect(Agent.sessionNoticeOf(state({ session: OTHERS }), state({ session: { ...OTHERS, id: 9, userId: 98 } }), ME.id)).toBeNull()
        expect(Agent.sessionNoticeOf(null, state({ session: OTHERS }), ME.id)).toBeNull()
        expect(Agent.sessionNoticeOf(before, state({ session: OTHERS }), null)).toBeNull()
    })

    it('pendingOutcomeOf: done with its lastResult, pending while it runs, unknown otherwise', () => {
        const lastResult = {
            requestId: 'r1',
            command: 'RunPTPA',
            userId: ME.id,
            status: EpicWpAgentReplyStatus.Success,
            code: 0,
            message: 'Done',
            warnings: ['a warning'],
            finishedAt: T0,
        }
        const operation = { requestId: 'r1', command: 'RunPTPA', userId: ME.id, startedAt: T0, progress: null }
        expect(Agent.pendingOutcomeOf('r1', state({ lastResult }))).toEqual({ outcome: 'done', lastResult })
        expect(Agent.pendingOutcomeOf('r1', state({ operation }))).toEqual({ outcome: 'pending' })
        expect(Agent.pendingOutcomeOf('r1', state({ lastResult: { ...lastResult, requestId: 'r2' } }))).toEqual({ outcome: 'unknown' })
        expect(Agent.pendingOutcomeOf('r1', null)).toEqual({ outcome: 'unknown' })
    })

    it('withLastResult: done for a Success, failed for another status, with its text and warnings', () => {
        const activity: Agent.Activity = {
            requestId: 'r1',
            command: 'RunPTPA',
            userId: 4,
            sentHere: true,
            startedAt: T0,
            outcome: 'pending',
            status: null,
            code: null,
            message: null,
            warnings: [],
            result: null,
            finishedAt: null,
        }
        const lastResult = {
            requestId: 'r1',
            command: 'RunPTPA',
            userId: ME.id,
            status: EpicWpAgentReplyStatus.Success,
            code: 0,
            message: 'Done',
            warnings: ['a warning'],
            finishedAt: T0,
        }
        expect(Agent.withLastResult(activity, lastResult))
            .toMatchObject({ outcome: 'done', message: 'Done', warnings: ['a warning'], finishedAt: T0 })
        const failed = { ...lastResult, status: EpicWpAgentReplyStatus.Unavailable, code: 503, message: 'Not reachable' }
        expect(Agent.withLastResult(activity, failed)).toMatchObject({ outcome: 'failed', status: 'Unavailable', message: 'Not reachable' })
    })

})

describe('EpicWpMachineAgent: the roles and the slot', () => {

    it('canTakeOver: Expert and higher for another user\'s session; any role for a session of my own user (#459)', () => {
        expect(Agent.canTakeOver(ME, OTHERS)).toBe(false)
        expect(Agent.canTakeOver(EXPERT, OTHERS)).toBe(true)
        expect(Agent.canTakeOver({ ...ME, role: SvtUserRole.Admin }, OTHERS)).toBe(true)
        expect(Agent.canTakeOver(ME, MY_PROCESS)).toBe(true)
        expect(Agent.canTakeOver(ME, MINE)).toBe(true)
        expect(Agent.canTakeOver(ME, null)).toBe(true)
        expect(Agent.canTakeOver(null, OTHERS)).toBe(false)
        expect(Agent.canTakeOver(null, null)).toBe(false)
    })

    it('isMySession: a session of my user with the process Manual; isMyOtherProcess: of my user with another (#459)', () => {
        expect(Agent.SESSION_PROCESS).toBe('Manual')
        expect(Agent.isMySession(MINE, ME)).toBe(true)
        expect(Agent.isMySession(MY_PROCESS, ME)).toBe(false)
        expect(Agent.isMySession({ ...MINE, process: 'manual' }, ME)).toBe(false)
        expect(Agent.isMySession(OTHERS, ME)).toBe(false)
        expect(Agent.isMySession(MINE, null)).toBe(false)
        expect(Agent.isMySession(null, ME)).toBe(false)
        expect(Agent.isMyOtherProcess(MY_PROCESS, ME)).toBe(true)
        expect(Agent.isMyOtherProcess(MINE, ME)).toBe(false)
        expect(Agent.isMyOtherProcess(OTHERS, ME)).toBe(false)
        expect(Agent.isMyOtherProcess(MY_PROCESS, null)).toBe(false)
        expect(Agent.heldText(MY_PROCESS, ME)).toBe('Held by your process Measurement 1')
        expect(Agent.heldText(OTHERS, ME)).toBe('Held by Mock Operator')
    })

    it('isBusy: an operation, or the slot held by a session message', () => {
        const operation = { requestId: 'r1', command: 'RunPTPA', userId: 99, startedAt: T0, progress: null }
        expect(Agent.isBusy(state())).toBe(false)
        expect(Agent.isBusy(state({ operation }))).toBe(true)
        expect(Agent.isBusy(state({ unmet: unmet(Key.Idle) }))).toBe(true)
        expect(Agent.isBusy(null)).toBe(false)
    })

})

describe('EpicWpMachineAgent.newRequestId', () => {

    const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

    afterEach(() => {
        vi.unstubAllGlobals()
    })

    it('makes a UUID, which the rule of a requestId takes', () => {
        const id = Agent.newRequestId()
        expect(id).toMatch(UUID)
        expect(id).not.toBe(Agent.newRequestId())
    })

    it('makes one from getRandomValues where randomUUID is missing (a page served over plain HTTP)', () => {
        const getRandomValues = (bytes: Uint8Array) => bytes.fill(0xab)
        vi.stubGlobal('crypto', { getRandomValues })
        expect(Agent.newRequestId()).toBe('abababab-abab-4bab-abab-abababababab')
    })

})

describe('EpicWpMachineAgent.whySetupCannotRun', () => {

    const setup = { wafer: null, probeCard: null }

    it('the wafer: in the order of the checks of the agent (role, session, idle), then the DB', () => {
        expect(Agent.whySetupCannotRun('wafer', null, ME)).toBe('The agent is not running')
        expect(Agent.whySetupCannotRun('wafer', { ...online({ setup }), online: false }, ME)).toBe('The agent is not running')
        expect(Agent.whySetupCannotRun('wafer', online({ setup }), ME)).toBeNull()
        expect(Agent.whySetupCannotRun('wafer', online({ setup, session: MINE }), ME)).toBeNull()
        expect(Agent.whySetupCannotRun('wafer', online({ setup, session: OTHERS }), ME)).toBe('Held by Mock Operator')
        expect(Agent.whySetupCannotRun('wafer', online({ setup, session: MY_PROCESS }), ME)).toBe('Held by your process Measurement 1')
        const operation = { requestId: 'r1', command: 'RunPTPA', userId: 99, startedAt: T0, progress: null }
        expect(Agent.whySetupCannotRun('wafer', online({ setup, operation }), ME)).toBe('RunPTPA is running')
        expect(Agent.whySetupCannotRun('wafer', online({ setup, unmet: unmet(Key.Idle) }), ME)).toBe('A command is running')
        expect(Agent.whySetupCannotRun('wafer', online({ setup: null }), ME))
            .toBe('The setup is not known: the agent has not read the DB yet')
    })

    it('the probe card needs the role User since #464, as the wafer: the same reasons in the same order', () => {
        expect(Agent.SETUP_LEVELS).toEqual({ wafer: SvtUserRole.User, probeCard: SvtUserRole.User })
        expect(Agent.whySetupCannotRun('probeCard', online({ setup }), ME)).toBeNull()
        expect(Agent.whySetupCannotRun('probeCard', online({ setup }), EXPERT)).toBeNull()
        expect(Agent.whySetupCannotRun('probeCard', online({ setup, session: OTHERS }), ME)).toBe('Held by Mock Operator')
        expect(Agent.whySetupCannotRun('probeCard', online({ setup }), null)).toBe('Needs the role User')
    })

})

describe('EpicWpMachineAgent: the activity', () => {

    const lastResult = {
        requestId: 'theirs',
        command: 'MoveChuckWide',
        userId: 99,
        status: EpicWpAgentReplyStatus.Conflict,
        code: 409,
        message: 'Refused',
        warnings: ['w'],
        finishedAt: T0,
    }

    it('statusOfCode: the status of the agent for an HTTP status; none for another one', () => {
        expect(Agent.statusOfCode(409)).toBe(EpicWpAgentReplyStatus.Conflict)
        expect(Agent.statusOfCode(423)).toBe(EpicWpAgentReplyStatus.Locked)
        expect(Agent.statusOfCode(503)).toBe(EpicWpAgentReplyStatus.Unavailable)
        expect(Agent.statusOfCode(0)).toBeNull()
        expect(Agent.statusOfCode(502)).toBeNull()
    })

    it('activityOfLastResult: an entry of another user, with its status, code, text and warnings', () => {
        expect(Agent.activityOfLastResult(lastResult)).toEqual({
            requestId: 'theirs',
            command: 'MoveChuckWide',
            userId: 99,
            sentHere: false,
            startedAt: T0,
            outcome: 'failed',
            status: EpicWpAgentReplyStatus.Conflict,
            code: 409,
            message: 'Refused',
            warnings: ['w'],
            result: null,
            finishedAt: T0,
        })
    })

    it('withActivity keeps the newest 100', () => {
        let list: Agent.Activity[] = []
        for (let index = 0; index < 101; index++) {
            list = Agent.withActivity(list, { ...Agent.activityOfLastResult(lastResult), requestId: `r${index}` })
        }
        expect(list).toHaveLength(Agent.ACTIVITY_LIMIT)
        expect(list[0].requestId).toBe('r1')
    })

})
