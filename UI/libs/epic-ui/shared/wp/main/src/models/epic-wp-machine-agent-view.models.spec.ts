import { EpicWpAgentMock } from 'epic-ui/api/__mock__'
import {
    SvtAuthUser,
    SvtUserRole,
    EpicWpAgentMachineState,
    EpicWpAgentReplyStatus,
    EpicWpAgentRequirement,
    EpicWpAgentState,
    EpicWpAgentStateSession,
} from 'svt-ts-types'

import { EpicWpMachineAgentView } from './epic-wp-machine-agent-view.models'
import { EpicWpMachineAgent } from './epic-wp-machine-agent.models'

import View = EpicWpMachineAgentView


// The specs run in UTC (vitest.config.ts): the times below are shown as they are.
const T0 = '2026-12-01T10:00:00.000Z'
const ME: SvtAuthUser = { id: 4, login: 'user', name: 'Mock User', role: SvtUserRole.User }
const EXPERT: SvtAuthUser = { id: 3, login: 'expert', name: 'Mock Expert', role: SvtUserRole.Expert }
const OTHERS: EpicWpAgentStateSession = { id: 7, userId: 99, userName: 'Mock Operator', process: 'Manual', openedAt: T0 }
const MINE: EpicWpAgentStateSession = { id: 8, userId: ME.id, userName: ME.name, process: 'Manual', openedAt: T0 }
/** An exclusive session of a program of my user (#459). */
const MY_PROCESS: EpicWpAgentStateSession = { id: 9, userId: ME.id, userName: ME.name, process: 'Measurement 1', openedAt: T0 }
const RUNNING = { requestId: 'r1', command: 'RunPTPA', userId: 99, startedAt: T0, progress: null }

function state(change: Partial<EpicWpAgentState> = {}): EpicWpAgentState {
    return EpicWpAgentMock.newState(change, T0)
}

function online(change: Partial<EpicWpAgentState> = {}): EpicWpAgentMachineState {
    return { online: true, receivedAt: T0, state: state(change) }
}

function offline(change: Partial<EpicWpAgentState> = {}): EpicWpAgentMachineState {
    return { online: false, receivedAt: T0, state: state(change) }
}

const CONNECTED = { connected: true, address: '192.0.2.10', port: 35555, since: T0, addressChanged: false, lastError: null }

describe('EpicWpMachineAgentView: times', () => {

    it('formatTime: the format of the grids, "-" for none', () => {
        expect(View.formatTime(T0)).toBe('01.12.26 - 10:00:00')
        expect(View.formatTime(null)).toBe('-')
    })

    it('ageText: seconds, minutes, hours, days', () => {
        const at = Date.parse(T0)
        expect(View.ageText(T0, at + 12_400)).toBe('12 s ago')
        expect(View.ageText(T0, at - 3000)).toBe('0 s ago')
        expect(View.ageText(T0, at + 185_000)).toBe('3 min ago')
        expect(View.ageText(T0, at + 2 * 3600_000 + 5)).toBe('2 h ago')
        expect(View.ageText(T0, at + 4 * 86400_000)).toBe('4 d ago')
    })

})

describe('EpicWpMachineAgentView: the header', () => {

    it('machineLineOf and versionsOf', () => {
        expect(View.machineLineOf({ serialNumber: 'C 3451', generalLocation: 'CERN' })).toBe('C 3451 · CERN')
        expect(View.versionsOf(null)).toBeNull()
        expect(View.versionsOf(state())).toBe('agent 0.1.0 · tool 0.1.0')
        expect(View.versionsOf(state({ tool: { ...state().tool, version: null } }))).toBe('agent 0.1.0 · tool -')
    })

    it('agentStatusOf and offlineBannerOf: checking, online, offline with its banner', () => {
        expect(View.agentStatusOf(null)).toBe('checking')
        expect(View.agentStatusOf(online())).toBe('online')
        expect(View.agentStatusOf(offline())).toBe('offline')
        expect(View.offlineBannerOf(null, 'CERN WP')).toBeNull()
        expect(View.offlineBannerOf(online(), 'CERN WP')).toBeNull()
        expect(View.offlineBannerOf(offline(), 'CERN WP')).toBe('The agent of CERN WP is not running')
        expect(View.offlineBannerOf({ online: false, receivedAt: null, state: null }, 'CERN WP'))
            .toBe('The agent of CERN WP is not running')
    })

    it('connectionOf: connected to an address since a time, with the warning of a changed address', () => {
        expect(View.connectionOf(state({ connection: CONNECTED }))).toEqual({
            connected: true,
            text: 'connected to 192.0.2.10:35555 since 01.12.26 - 10:00:00',
            lastError: null,
            addressChanged: null,
        })
        expect(View.connectionOf(state({ connection: { ...CONNECTED, addressChanged: true } })).addressChanged)
            .toBe('The address of the machine changed in the DB: connect again to use it')
    })

    it('commandsErrorOf: one sentence with the text of the BFF, or nothing', () => {
        expect(View.commandsErrorOf(null)).toBeNull()
        expect(View.commandsErrorOf('The request failed. Try again later.')).toBe('The command list of the agent could not be read '
            + '(The request failed. Try again later.): the page tries again with the next state')
    })

    it('connectionOf: connected, with the last error of a machine that does not answer (a read of the agent\'s own)', () => {
        const lastError = 'The machine does not answer since 2026-12-01T10:00:30.000Z'
        expect(View.connectionOf(state({ connection: { ...CONNECTED, lastError } }))).toMatchObject({ connected: true, lastError })
    })

    it('connectionOf: not connected, with the last error when there is one', () => {
        expect(View.connectionOf(null)).toEqual({ connected: false, text: 'not connected', lastError: null, addressChanged: null })
        const lost = { ...state().connection, lastError: 'The connection to the machine was lost' }
        expect(View.connectionOf(state({ connection: lost }))).toEqual({
            connected: false,
            text: 'not connected',
            lastError: 'The connection to the machine was lost',
            addressChanged: null,
        })
    })

    it('marksOf: each mark only when it applies', () => {
        const fine = state({ agent: { ...state().agent, mock: false } })
        expect(View.marksOf(fine)).toEqual([])
        expect(View.marksOf(null)).toEqual([])

        const lastExit = { code: null, signal: 'SIGKILL', at: T0 }
        const wrong = state({
            tool: { ...fine.tool, running: false, lastExit },
            db: { ok: false, lastError: 'no reply in 10 s', checkedAt: T0 },
            oldAgent: { active: true, seenAt: T0 },
        })
        expect(View.marksOf(wrong, true)).toEqual([
            { key: 'toolNotRunning', severity: 'error', text: 'The tool is not running (it ended: signal SIGKILL at 01.12.26 - 10:00:00)' },
            { key: 'dbDown', severity: 'warning', text: 'The DB agent does not answer: no reply in 10 s' },
            { key: 'oldAgent', severity: 'error', text: 'An old WPAgent runs for this machine' },
            { key: 'simulator', severity: 'warning', text: 'SIMULATOR' },
            { key: 'streamDown', severity: 'neutral', text: 'No live stream: the page reads the state every 2 s' },
        ])
        expect(View.marksOf(state({ tool: { ...fine.tool, running: false, lastExit: null } }))[0].text).toBe('The tool is not running')
        expect(View.marksOf(state({ ...fine, db: { ok: false, lastError: null, checkedAt: null } })))
            .toEqual([{ key: 'dbDown', severity: 'warning', text: 'The agent has not read the DB yet' }])
        expect(View.exitText({ code: 1, signal: null, at: T0 })).toBe('exit code 1')
    })

    it('connectionButtonsOf: Connect while not connected; Reconnect and Disconnect while connected (the functions, #463)', () => {
        const notConnected = View.connectionButtonsOf(online(), ME)
        expect(notConnected.connect).toEqual({ visible: true, disabledReason: null })
        expect(notConnected.reconnect.visible).toBe(false)
        expect(notConnected.disconnect.visible).toBe(false)

        const connected = View.connectionButtonsOf(online({ connection: CONNECTED }), ME)
        expect(connected.connect.visible).toBe(false)
        expect(connected.reconnect).toEqual({ visible: true, disabledReason: null })
        expect(connected.disconnect).toEqual({ visible: true, disabledReason: null })
    })

    it('connectionButtonsOf: disabled with the reason: offline, tool not running, a command runs, held, an old WPAgent', () => {
        const reason = (agent: EpicWpAgentMachineState) => View.connectionButtonsOf(agent, ME).connect.disabledReason
        expect(reason(offline())).toBe('The agent is not running')
        expect(reason(online({ tool: { ...state().tool, running: false } }))).toBe('The tool is not running')
        expect(reason(online({ operation: RUNNING }))).toBe('RunPTPA is running')
        expect(reason(online({ session: OTHERS }))).toBe('Held by Mock Operator')
        expect(reason(online({ session: MY_PROCESS }))).toBe('Held by your process Measurement 1')
        expect(reason(online({ oldAgent: { active: true, seenAt: T0 } }))).toBe('An old WPAgent runs for this machine')
        expect(View.connectionButtonsOf(online({ connection: CONNECTED, session: OTHERS }), ME).disconnect.disabledReason)
            .toBe('Held by Mock Operator')
        expect(View.connectionButtonsOf(online({ connection: CONNECTED, oldAgent: { active: true, seenAt: T0 } }), ME).disconnect)
            .toEqual({ visible: true, disabledReason: 'An old WPAgent runs for this machine' })
    })

    it('connectionButtonsOf: needs no command list, and no user is a reason of the role', () => {
        expect(View.connectionButtonsOf(online(), null).connect.disabledReason).toBe('Needs the role User')
    })

})

describe('EpicWpMachineAgentView.sessionOf', () => {

    it('unknown before the first state: no button', () => {
        const view = View.sessionOf(null, ME)
        expect(view.kind).toBe('unknown')
        expect([view.takeControl.visible, view.release.visible, view.takeOver.visible]).toEqual([false, false, false])
    })

    it('nobody holds the machine: Take control', () => {
        expect(View.sessionOf(online(), ME)).toEqual({
            kind: 'free',
            text: 'Nobody holds the machine',
            takeControl: { visible: true, disabledReason: null },
            release: { visible: false, disabledReason: null },
            takeOver: { visible: false, disabledReason: null },
        })
        expect(View.sessionOf(offline(), ME).takeControl.disabledReason).toBe('The agent is not running')
    })

    it('I hold it: Release, disabled while a command runs', () => {
        const view = View.sessionOf(online({ session: MINE }), ME)
        expect(view.kind).toBe('mine')
        expect(view.text).toBe('You hold the machine (Manual) since 01.12.26 - 10:00:00')
        expect(view.release).toEqual({ visible: true, disabledReason: null })
        expect(view.takeControl.visible).toBe(false)
        expect(View.sessionOf(online({ session: MINE, operation: RUNNING }), ME).release.disabledReason).toBe('RunPTPA is running')
        expect(View.sessionOf(offline({ session: MINE }), ME).release.disabledReason).toBe('The agent is not running')
    })

    it('a process of my own user holds it (#459): Take over for every role, disabled while a command runs; no Release', () => {
        const view = View.sessionOf(online({ session: MY_PROCESS }), ME)
        expect(view).toEqual({
            kind: 'myProcess',
            text: 'Your process Measurement 1 holds the machine since 01.12.26 - 10:00:00',
            takeControl: { visible: false, disabledReason: null },
            release: { visible: false, disabledReason: null },
            takeOver: { visible: true, disabledReason: null },
        })
        expect(View.sessionOf(online({ session: MY_PROCESS, operation: RUNNING }), ME).takeOver)
            .toEqual({ visible: true, disabledReason: 'RunPTPA is running' })
        expect(View.sessionOf(offline({ session: MY_PROCESS }), ME).takeOver.disabledReason).toBe('The agent is not running')
        // The comparison is exact: `manual` is another process.
        expect(View.sessionOf(online({ session: { ...MINE, process: 'manual' } }), ME).kind).toBe('myProcess')
    })

    it('another user holds it: Take over for Expert and higher only, disabled while a command runs', () => {
        const forUser = View.sessionOf(online({ session: OTHERS }), ME)
        expect(forUser.kind).toBe('other')
        expect(forUser.text).toBe('Held by Mock Operator (Manual) since 01.12.26 - 10:00:00')
        expect(forUser.takeOver.visible).toBe(false)
        expect(forUser.takeControl.visible).toBe(false)

        expect(View.sessionOf(online({ session: OTHERS }), EXPERT).takeOver).toEqual({ visible: true, disabledReason: null })
        const busy = online({ session: OTHERS, unmet: [EpicWpAgentRequirement.Idle] })
        expect(View.sessionOf(busy, EXPERT).takeOver.disabledReason).toBe('A command is running')
        expect(View.sessionOf(online({ session: { ...OTHERS, userName: null } }), ME).text)
            .toBe('Held by user 99 (Manual) since 01.12.26 - 10:00:00')
    })

})

describe('EpicWpMachineAgentView: the state panel', () => {

    const FACTS = EpicWpAgentMock.initialFacts(T0, 'MoveChuckWide')

    it('factRowsOf: X, Y, Z, the Z state, the work area, the die and the project', () => {
        expect(View.factRowsOf(null)).toEqual([])
        expect(View.factRowsOf({ ...FACTS, projectName: 'Mock_project' })).toEqual([
            { label: 'X', value: '1000' },
            { label: 'Y', value: '-2000' },
            { label: 'Z', value: '9800' },
            { label: 'Z state', value: 'In Default' },
            { label: 'Work area', value: 'OffAxis' },
            { label: 'Die', value: 'column 0, row 0, 46 of 180' },
            { label: 'Open project', value: 'Mock_project' },
        ])
        const unread = { ...FACTS, x: null, waferMapDiePosition: null, dieIndex: null, projectName: '' }
        const rows = View.factRowsOf(unread)
        expect(rows.find((row) => row.label === 'X')?.value).toBe('-')
        expect(rows.find((row) => row.label === 'Die')?.value).toBe('-')
        expect(rows.find((row) => row.label === 'Open project')?.value).toBe('-')
    })

    it('factsAgeOf: "read 12 s ago, after MoveChuckWide", or "not read yet"', () => {
        expect(View.factsAgeOf(FACTS, Date.parse(T0) + 12_000)).toBe('read 12 s ago, after MoveChuckWide')
        expect(View.factsAgeOf(null, Date.parse(T0))).toBe('not read yet')
    })

    it('lastCopyNoteOf: only while nobody holds the machine', () => {
        expect(View.lastCopyNoteOf(state())).toBe('The values are the last copy. They are read again while somebody holds the machine.')
        expect(View.lastCopyNoteOf(state({ session: OTHERS }))).toBeNull()
        expect(View.lastCopyNoteOf(null)).toBeNull()
    })

    it('waferOf and probeCardOf: the name when it was read, else the id; none; not known', () => {
        const setup = { wafer: { id: 24, orientation: 'West', loadId: 612 }, probeCard: { id: 3, orientation: null } }
        expect(View.waferOf(setup, { id: 24, serialNumber: 'wafer-24' })).toBe('wafer-24, orientation West')
        expect(View.waferOf(setup, null)).toBe('wafer 24, orientation West')
        expect(View.waferOf(setup, { id: 23, serialNumber: 'wafer-23' })).toBe('wafer 24, orientation West')
        expect(View.waferOf({ wafer: null, probeCard: null }, null)).toBe('no wafer recorded')
        expect(View.waferOf(null, null)).toBe('not known: the agent has not read the DB yet')
        expect(View.probeCardOf(setup, { id: 3, name: 'Probe Card #3' })).toBe('Probe Card #3, orientation -')
        expect(View.probeCardOf(setup, null)).toBe('probe card 3, orientation -')
        expect(View.probeCardOf({ wafer: null, probeCard: null }, null)).toBe('none recorded')
    })

    it('alignmentOf: aligned at a time for a project, with its alignment project and a die, or not aligned', () => {
        const alignment = {
            loadId: 612,
            alignedAt: T0,
            projectName: 'Mock_project',
            alignmentProject: 'Mock_align',
            die: { col: -1, row: 1 },
            userId: 99,
        }
        expect(View.alignmentOf(alignment))
            .toBe('aligned at 01.12.26 - 10:00:00 for the project Mock_project (alignment project Mock_align), die (-1, 1)')
        expect(View.alignmentOf(null)).toBe('not aligned')
    })

    it('operationOf: the command, since when, and its progress', () => {
        expect(View.operationOf(null)).toEqual({ text: 'no command runs', progress: null })
        expect(View.operationOf(RUNNING)).toEqual({ text: 'RunPTPA since 01.12.26 - 10:00:00', progress: null })
        expect(View.operationOf({ ...RUNNING, progress: { step: 2, of: 7, what: 'Align' } }).progress).toBe('step 2 of 7: Align')
        expect(View.operationOf({ ...RUNNING, progress: { step: 2, of: 7, what: null } }).progress).toBe('step 2 of 7')
    })

    it('lastResultOf: the command and its status, its message, its time', () => {
        expect(View.lastResultOf(null)).toBeNull()
        const lastResult = {
            requestId: 'r1',
            command: 'MoveChuckWide',
            userId: 4,
            status: EpicWpAgentReplyStatus.Conflict,
            code: 409,
            message: 'The chuck is not in separation',
            warnings: [],
            finishedAt: T0,
        }
        expect(View.lastResultOf(lastResult)).toEqual({
            text: 'MoveChuckWide: Conflict',
            message: 'The chuck is not in separation',
            time: '01.12.26 - 10:00:00',
        })
        expect(View.lastResultOf({ ...lastResult, message: '' })?.message).toBeNull()
    })

})

describe('EpicWpMachineAgentView.activityOf', () => {

    const base: EpicWpMachineAgent.Activity = {
        requestId: 'r1',
        command: 'RunPTPA',
        userId: 4,
        sentHere: true,
        startedAt: T0,
        outcome: 'running',
        status: null,
        code: null,
        message: null,
        warnings: [],
        result: null,
        finishedAt: null,
    }

    it('says what became of the last command of this visit', () => {
        expect(View.activityOf(null)).toBeNull()
        expect(View.activityOf(base)).toEqual({ text: 'RunPTPA: running', severity: 'info', warnings: [] })
        expect(View.activityOf({ ...base, outcome: 'pending' })?.text).toBe('RunPTPA: still running: the result comes with the state')
        const done = { ...base, outcome: 'done' as const, status: EpicWpAgentReplyStatus.Success, message: 'Done', warnings: ['w'] }
        expect(View.activityOf(done)).toEqual({ text: 'RunPTPA: Success: Done', severity: 'success', warnings: ['w'] })
        expect(View.activityOf({ ...done, message: null })?.text).toBe('RunPTPA: Success')
        expect(View.activityOf({ ...base, outcome: 'failed', message: 'Not connected' }))
            .toMatchObject({ text: 'RunPTPA: Not connected', severity: 'error' })
        expect(View.activityOf({ ...base, outcome: 'unknown' })).toMatchObject({
            text: 'RunPTPA: Result not known: check the state',
            severity: 'warning',
        })
    })

})
