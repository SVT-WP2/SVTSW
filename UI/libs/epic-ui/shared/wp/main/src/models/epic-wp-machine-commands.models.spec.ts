import { EpicWpAgentMock } from 'epic-ui/api/__mock__'
import {
    EpicAuthUser,
    EpicUserRole,
    EpicWpAgentCommand,
    EpicWpAgentHint,
    EpicWpAgentMachineState,
    EpicWpAgentRequirement,
    EpicWpAgentState,
} from 'svt-ts-types'

import { EpicWpMachineCommands } from './epic-wp-machine-commands.models'

import Commands = EpicWpMachineCommands


const T0 = '2026-12-01T10:00:00.000Z'
const DEVELOPER: EpicAuthUser = { id: 2, login: 'developer', name: 'Mock Developer', role: EpicUserRole.Developer }
const USER: EpicAuthUser = { id: 4, login: 'user', name: 'Mock User', role: EpicUserRole.User }
const CONNECTED = { connected: true, address: '192.0.2.10', port: 35555, since: T0, addressChanged: false, lastError: null }
const COMMANDS = EpicWpAgentMock.getCommands()

function online(change: Partial<EpicWpAgentState> = {}): EpicWpAgentMachineState {
    return { online: true, receivedAt: T0, state: EpicWpAgentMock.newState(change, T0) }
}

function command(change: Partial<EpicWpAgentCommand>): EpicWpAgentCommand {
    return {
        name: 'Any',
        origin: 'tool',
        group: 'Other',
        summary: '',
        level: EpicUserRole.User,
        changesMachine: false,
        movesChuck: false,
        long: false,
        needsConnection: false,
        params: {},
        requires: [],
        hints: [],
        ...change,
    }
}

describe('EpicWpMachineCommands', () => {

    describe('the hints', () => {

        const both = { hints: [EpicWpAgentHint.Separation, EpicWpAgentHint.ProbingArea] }

        it('a warning only for a key that the command and the state both have', () => {
            expect(Commands.hintWarningsOf(both, { hints: [EpicWpAgentHint.Separation] })).toEqual([
                'The chuck does not seem to be in separation. The machine decides: the command may be refused.',
            ])
            expect(Commands.hintWarningsOf(both, { hints: [EpicWpAgentHint.ProbingArea] })).toEqual([
                'The chuck does not seem to be in the probing area. The machine decides: the command may be refused.',
            ])
            expect(Commands.hintWarningsOf({ hints: [EpicWpAgentHint.Separation] }, { hints: [EpicWpAgentHint.ProbingArea] })).toEqual([])
            expect(Commands.hintWarningsOf({ hints: [] }, { hints: [EpicWpAgentHint.Separation] })).toEqual([])
            expect(Commands.hintWarningsOf(both, { hints: [] })).toEqual([])
            expect(Commands.hintWarningsOf(both, null)).toEqual([])
        })

        it('a key that the page does not know gets a warning of its own', () => {
            const unknown = { hints: ['vacuum'] as EpicWpAgentHint[] }
            expect(Commands.hintWarningsOf(unknown, { hints: ['vacuum'] as EpicWpAgentHint[] }))
                .toEqual(['The machine may refuse the command (vacuum). The machine decides.'])
        })

        it('never disables a command', () => {
            const groups = Commands.groupRowsOf(COMMANDS, online({ connection: CONNECTED, hints: [EpicWpAgentHint.Separation] }), DEVELOPER)
            const wide = groups.flatMap((group) => group.rows).find((row) => row.command.name === 'MoveChuckWide')!
            expect(wide.warnings).toHaveLength(1)
            expect(wide.disabledReason).toBeNull()
        })

    })

    describe('the groups', () => {

        it('in the order of their first command; the commands in the order of the list', () => {
            const list = [
                command({ name: 'B', group: 'Chuck' }),
                command({ name: 'A', group: 'Connection' }),
                command({ name: 'C', group: 'Chuck' }),
            ]
            expect(Commands.groupsOf(list).map((group) => [group.name, group.commands.map((item) => item.name)]))
                .toEqual([['Chuck', ['B', 'C']], ['Connection', ['A']]])
        })

        it('a new command of the tool appears with its group, with no change of the page', () => {
            const list = [...COMMANDS, command({ name: 'MoveChuckSomewhereNew', group: 'Other', summary: 'New' })]
            const rows = Commands.groupRowsOf(list, online(), USER).find((group) => group.name === 'Other')!.rows
            expect(rows.map((row) => row.command.name)).toContain('MoveChuckSomewhereNew')
        })

    })

    describe('the rows', () => {

        it('before Connect: every command that requires connected says "Not connected"; the others do not', () => {
            const rows = Commands.groupRowsOf(COMMANDS, online(), DEVELOPER).flatMap((group) => group.rows)
            for (const row of rows) {
                const needsConnection = row.command.requires.includes(EpicWpAgentRequirement.Connected)
                expect([row.command.name, row.disabledReason === 'Not connected: press Connect'])
                    .toEqual([row.command.name, needsConnection])
            }
            const free = rows.filter((row) => ['ShowStatus', 'Initialize', 'Disconnect', 'RestartTool'].includes(row.command.name))
            expect(free.map((row) => row.disabledReason)).toEqual([null, null, null, null])
        })

        it('a User: the Developer commands need the role Developer', () => {
            const rows = Commands.groupRowsOf(COMMANDS, online({ connection: CONNECTED }), USER).flatMap((group) => group.rows)
            const developer = rows.filter((row) => row.command.level === EpicUserRole.Developer)
            expect(developer.length).toBeGreaterThan(0)
            expect(developer.map((row) => row.disabledReason)).toEqual(developer.map(() => 'Needs the role Developer'))
        })

        it('a move to a die before the alignment: "not aligned"', () => {
            const setup = { wafer: { id: 24, orientation: 'West', loadId: 700 }, probeCard: null }
            const rows = Commands.groupRowsOf(COMMANDS, online({ connection: CONNECTED, setup }), DEVELOPER).flatMap((group) => group.rows)
            expect(rows.find((row) => row.command.name === 'MoveChuckRowColumn')?.disabledReason)
                .toBe('The wafer is not aligned: run InitProbing')
            expect(rows.find((row) => row.command.name === 'InitProbing')?.disabledReason).toBeNull()
        })

        it('has its parameters, and its marks', () => {
            const rows = Commands.groupRowsOf(COMMANDS, online(), DEVELOPER).flatMap((group) => group.rows)
            const xy = rows.find((row) => row.command.name === 'MoveChuckXY')!
            expect(xy.hasParams).toBe(true)
            expect(xy.marks.map((mark) => mark.text)).toEqual(['Developer', 'moves the chuck'])
            const ptpa = rows.find((row) => row.command.name === 'RunPTPA')!
            expect(ptpa.hasParams).toBe(false)
            expect(ptpa.marks.map((mark) => mark.key)).toEqual(['level', 'movesChuck', 'long'])
        })

    })

    describe('the confirmation', () => {

        it('a Developer command that moves the chuck or changes the machine, and RestartTool', () => {
            expect(Commands.needsConfirmation(command({ level: EpicUserRole.Developer, movesChuck: true }))).toBe(true)
            expect(Commands.needsConfirmation(command({ level: EpicUserRole.Developer, changesMachine: true }))).toBe(true)
            expect(Commands.needsConfirmation(command({ name: 'RestartTool', level: EpicUserRole.Developer }))).toBe(true)
        })

        it('no other command', () => {
            expect(Commands.needsConfirmation(command({ level: EpicUserRole.Developer }))).toBe(false)
            expect(Commands.needsConfirmation(command({ level: EpicUserRole.Expert, movesChuck: true, changesMachine: true }))).toBe(false)
            expect(Commands.needsConfirmation(command({ level: EpicUserRole.User, changesMachine: true }))).toBe(false)
        })

        it('says why it asks', () => {
            expect(Commands.confirmReasonsOf(command({ name: 'RestartTool' })))
                .toEqual([Commands.TEXT.confirm.restartTool])
            expect(Commands.confirmReasonsOf(command({ level: EpicUserRole.Developer, movesChuck: true })))
                .toEqual(['It is a command of the level Developer.', 'It moves the chuck.'])
            expect(Commands.confirmReasonsOf(command({ level: EpicUserRole.Developer, changesMachine: true })))
                .toEqual(['It is a command of the level Developer.', 'It changes the machine.'])
        })

    })

    describe('the note of the panel', () => {

        it('while the list is read, when it could not be read, when it is empty', () => {
            expect(Commands.listNoteOf(null, true, null)).toBe('The command list of the agent is being read')
            expect(Commands.listNoteOf(null, false, 'The WP agent of CERN WP does not answer'))
                .toBe('The command list of the agent could not be read (The WP agent of CERN WP does not answer): '
                    + 'the page tries again with the next state')
            expect(Commands.listNoteOf([], false, null)).toBe('The agent lists no command')
            expect(Commands.listNoteOf(COMMANDS, true, 'old error')).toBeNull()
        })

    })

})
