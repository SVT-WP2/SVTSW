import { EpicWpAgentMock } from 'epic-ui/api/__mock__'
import {
    SvtAuthUser,
    SvtUserRole,
    EpicWpAgentFunction,
    EpicWpAgentHint,
    EpicWpAgentMachineState,
    EpicWpAgentState,
    EpicWpAgentStateSession,
} from 'svt-ts-types'

import { EpicWpMachineAgent } from './epic-wp-machine-agent.models'
import { EpicWpMachineFunctions } from './epic-wp-machine-functions.models'

import Agent = EpicWpMachineAgent
import Functions = EpicWpMachineFunctions


const T0 = '2026-12-01T10:00:00.000Z'
const USER: SvtAuthUser = { id: 4, login: 'user', name: 'Mock User', role: SvtUserRole.User }
const EXPERT: SvtAuthUser = { id: 3, login: 'expert', name: 'Mock Expert', role: SvtUserRole.Expert }
const OTHERS: EpicWpAgentStateSession = { id: 7, userId: 99, userName: 'Mock Operator', process: 'Manual', openedAt: T0 }
const MY_PROCESS: EpicWpAgentStateSession = { id: 9, userId: USER.id, userName: USER.name, process: 'Measurement 1', openedAt: T0 }
const CONNECTED = { connected: true, address: '192.0.2.10', port: 35555, since: T0, addressChanged: false, lastError: null }
const RUNNING = { requestId: 'r1', command: 'AlignLoadedWafer', userId: 99, startedAt: T0, progress: null }
const WAFER = { wafer: { id: 24, orientation: 'West', loadId: 7 }, probeCard: null }
const ALIGNMENT = { loadId: 7, alignedAt: T0, projectName: 'P1', alignmentProject: 'A1', die: { col: -1, row: 1 }, userId: 3 }
const F = EpicWpAgentFunction

function online(change: Partial<EpicWpAgentState> = {}, isOnline = true): EpicWpAgentMachineState {
    return { online: isOnline, receivedAt: T0, state: EpicWpAgentMock.newState(change, T0) }
}

describe('EpicWpMachineAgent.whyFunctionCannotRun (#463)', () => {

    /**
     * Every reason at once, then one cause after the other taken away, in the order of the agent's checks: the agent
     * offline, the role, the session, the tool, a running command, an old WPAgent, the connection, the wafer, the
     * alignment. `null` at the end: the function can run.
     */
    const steps: { cause: string; agent: EpicWpAgentMachineState; me: SvtAuthUser }[] = [
        {
            cause: 'offline',
            agent: online({ session: OTHERS, tool: { ...EpicWpAgentMock.newState().tool, running: false }, operation: RUNNING,
                oldAgent: { active: true, seenAt: T0 } }, false),
            me: USER,
        },
        {
            cause: 'role',
            agent: online({ session: OTHERS, tool: { ...EpicWpAgentMock.newState().tool, running: false }, operation: RUNNING,
                oldAgent: { active: true, seenAt: T0 } }),
            me: USER,
        },
        {
            cause: 'session',
            agent: online({ session: OTHERS, tool: { ...EpicWpAgentMock.newState().tool, running: false }, operation: RUNNING,
                oldAgent: { active: true, seenAt: T0 } }),
            me: EXPERT,
        },
        {
            cause: 'toolRunning',
            agent: online({ tool: { ...EpicWpAgentMock.newState().tool, running: false }, operation: RUNNING,
                oldAgent: { active: true, seenAt: T0 } }),
            me: EXPERT,
        },
        { cause: 'idle', agent: online({ operation: RUNNING, oldAgent: { active: true, seenAt: T0 } }), me: EXPERT },
        { cause: 'noOldAgent', agent: online({ oldAgent: { active: true, seenAt: T0 } }), me: EXPERT },
        { cause: 'connected', agent: online(), me: EXPERT },
        { cause: 'waferLoaded', agent: online({ connection: CONNECTED }), me: EXPERT },
        { cause: 'aligned', agent: online({ connection: CONNECTED, setup: WAFER }), me: EXPERT },
        { cause: 'none', agent: online({ connection: CONNECTED, setup: WAFER, alignment: ALIGNMENT }), me: EXPERT },
    ]

    const REASON: Record<string, string> = {
        offline: 'The agent is not running',
        role: 'Needs the role Expert',
        session: 'Held by Mock Operator',
        toolRunning: 'The tool is not running',
        idle: 'AlignLoadedWafer is running',
        noOldAgent: 'An old WPAgent runs for this machine',
        connected: 'Not connected: press Connect',
        waferLoaded: 'No wafer is recorded as loaded',
        aligned: 'The wafer is not aligned: run InitProbing',
    }

    /** The causes that each function gives as its reason, in the order of the steps (the others pass to the next one). */
    const ON_THE_WAFER = ['offline', 'role', 'session', 'toolRunning', 'idle', 'noOldAgent', 'connected', 'waferLoaded', 'aligned']
    const CAUSES: Record<EpicWpAgentFunction, string[]> = {
        [F.Connect]: ['offline', 'session', 'toolRunning', 'idle', 'noOldAgent'],
        [F.Disconnect]: ['offline', 'session', 'toolRunning', 'idle', 'noOldAgent'],
        [F.MoveChuckToSeparation]: ['offline', 'session', 'toolRunning', 'idle', 'noOldAgent', 'connected'],
        [F.MoveChuckToOffAxis]: ['offline', 'session', 'toolRunning', 'idle', 'noOldAgent', 'connected'],
        [F.MoveChuckToSafePosition]: ['offline', 'session', 'toolRunning', 'idle', 'noOldAgent', 'connected'],
        [F.AlignLoadedWafer]: ['offline', 'role', 'session', 'toolRunning', 'idle', 'noOldAgent', 'connected', 'waferLoaded'],
        [F.MoveChuckToProbingArea]: ON_THE_WAFER,
        [F.MoveToDie]: ON_THE_WAFER,
        [F.Contact]: ON_THE_WAFER,
    }

    it.each(Object.values(EpicWpAgentFunction))('%s: each reason of its row, in the order of the agent\'s checks', (fn) => {
        const reasons = steps.map((step) => Agent.whyFunctionCannotRun(fn, step.agent, step.me))

        // A step whose cause the function does not check gives the reason of the next cause that it checks.
        const causes = CAUSES[fn]
        const expected = steps.map((step, index) => {
            const next = steps.slice(index).find((later) => later.cause === 'none' || causes.includes(later.cause))
            return next.cause === 'none' ? null : REASON[next.cause]
        })
        expect(reasons).toEqual(expected)
    })

    it('a session of my own process is a reason (#459); no session is none: the page takes control first', () => {
        expect(Agent.whyFunctionCannotRun(F.MoveChuckToSafePosition, online({ connection: CONNECTED, session: MY_PROCESS }), USER))
            .toBe('Held by your process Measurement 1')
        expect(Agent.whyFunctionCannotRun(F.MoveChuckToSafePosition, online({ connection: CONNECTED }), USER)).toBeNull()
    })

    it('no user: the role is the reason; the hint of the open project is never one', () => {
        expect(Agent.whyFunctionCannotRun(F.Connect, online(), null)).toBe('Needs the role User')
        const noProject = online({ connection: CONNECTED, hints: [EpicWpAgentHint.OpenProject] })
        expect(Agent.whyFunctionCannotRun(F.MoveChuckToSeparation, noProject, USER)).toBeNull()
    })

})

describe('EpicWpMachineFunctions', () => {

    const ready = online({ connection: CONNECTED, setup: WAFER, alignment: ALIGNMENT, hints: [] })

    it('a User sees the three moves to load and unload, and none of the functions of an Expert', () => {
        const groups = Functions.groupRowsOf(ready, USER)

        expect(groups.map((group) => [group.name, group.rows.map((row) => row.label)])).toEqual([
            ['Load and unload', ['To separation', 'To the off-axis side', 'To the safe position']],
        ])
        expect(groups[0].rows.map((row) => row.fn)).toEqual([F.MoveChuckToSeparation, F.MoveChuckToOffAxis, F.MoveChuckToSafePosition])
    })

    it('an Expert sees every group, with what each function asks for, its marks and its summary', () => {
        const groups = Functions.groupRowsOf(ready, EXPERT)

        expect(groups.map((group) => [group.name, group.rows.map((row) => [row.fn, row.label, row.ask])])).toEqual([
            ['Load and unload', [
                [F.MoveChuckToSeparation, 'To separation', 'nothing'],
                [F.MoveChuckToOffAxis, 'To the off-axis side', 'nothing'],
                [F.MoveChuckToSafePosition, 'To the safe position', 'nothing'],
            ]],
            ['Alignment', [[F.AlignLoadedWafer, 'Align the wafer', 'project']]],
            ['On the wafer', [
                [F.MoveChuckToProbingArea, 'To the probing area', 'nothing'],
                [F.MoveToDie, 'To a die', 'die'],
                [F.Contact, 'Contact', 'confirm'],
            ]],
        ])
        const align = groups[1].rows[0]
        expect(align.marks.map((mark) => mark.text)).toEqual(['Expert', 'moves the chuck', 'takes long'])
        expect(align.rule.summary).toContain('Align the loaded wafer with a WP project of the DB')
        expect(groups.flatMap((group) => group.rows).every((row) => row.disabledReason === null)).toBe(true)
    })

    it('no user: no function', () => {
        expect(Functions.groupRowsOf(ready, null)).toEqual([])
    })

    it('each row has why it cannot run', () => {
        const rows = Functions.groupRowsOf(online({ connection: CONNECTED }), EXPERT).flatMap((group) => group.rows)

        expect(rows.map((row) => [row.fn, row.disabledReason])).toEqual([
            [F.MoveChuckToSeparation, null],
            [F.MoveChuckToOffAxis, null],
            [F.MoveChuckToSafePosition, null],
            [F.AlignLoadedWafer, 'No wafer is recorded as loaded'],
            [F.MoveChuckToProbingArea, 'No wafer is recorded as loaded'],
            [F.MoveToDie, 'No wafer is recorded as loaded'],
            [F.Contact, 'No wafer is recorded as loaded'],
        ])
    })

    it('the open project: a warning on every function that needs one while the state has the hint; it never disables', () => {
        const warning = 'No project seems to be open on the machine. The agent reads it again before it moves, and refuses the move '
            + 'without one.'
        const noProject = online({ connection: CONNECTED, setup: WAFER, alignment: ALIGNMENT, hints: [EpicWpAgentHint.OpenProject] })
        const rows = Functions.groupRowsOf(noProject, EXPERT).flatMap((group) => group.rows)

        expect(rows.map((row) => [row.fn, row.warnings.includes(warning), row.disabledReason])).toEqual([
            [F.MoveChuckToSeparation, true, null],
            [F.MoveChuckToOffAxis, true, null],
            [F.MoveChuckToSafePosition, true, null],
            [F.AlignLoadedWafer, false, null],
            [F.MoveChuckToProbingArea, true, null],
            [F.MoveToDie, true, null],
            [F.Contact, true, null],
        ])
        expect(Functions.groupRowsOf(ready, EXPERT).flatMap((group) => group.rows).every((row) => row.warnings.length === 0)).toBe(true)
    })

    it('the other hints of a function: separation and the probing area', () => {
        const rows = Functions.groupRowsOf(
            online({
                connection: CONNECTED,
                setup: WAFER,
                alignment: ALIGNMENT,
                hints: [EpicWpAgentHint.Separation, EpicWpAgentHint.ProbingArea],
            }),
            EXPERT,
        ).flatMap((group) => group.rows)

        expect(rows.map((row) => [row.fn, row.warnings.length])).toEqual([
            [F.MoveChuckToSeparation, 0],
            [F.MoveChuckToOffAxis, 1],
            [F.MoveChuckToSafePosition, 1],
            [F.AlignLoadedWafer, 0],
            [F.MoveChuckToProbingArea, 1],
            [F.MoveToDie, 1],
            [F.Contact, 1],
        ])
        expect(rows.find((row) => row.fn === F.Contact).warnings[0]).toContain('probing area')
    })

    it('Contact asks first, with a reason that says what it does', () => {
        expect(Functions.confirmReasonsOf(F.Contact)).toEqual([Functions.TEXT.confirm.contact])
        expect(Functions.confirmReasonsOf(F.MoveChuckToSeparation)).toEqual([])
    })

    it('the die of To a die: col and row (whole numbers), or a label that is not blank', () => {
        const die = (change: Partial<Functions.DieInput>) =>
            Functions.dieRequestOf({ by: 'die', col: null, row: null, label: null, ...change })

        expect(die({ col: -1, row: 1 })).toEqual({ col: -1, row: 1 })
        expect(die({ col: 0, row: 0, label: 'A1' })).toEqual({ col: 0, row: 0 })
        expect(die({ col: 1 })).toBeNull()
        expect(die({ col: 1.5, row: 1 })).toBeNull()
        expect(die({ by: 'label', label: ' A1 ' })).toEqual({ label: ' A1 ' })
        expect(die({ by: 'label', label: '  ', col: 1, row: 1 })).toBeNull()
        expect(die({ by: 'label', label: null })).toBeNull()
    })

})
