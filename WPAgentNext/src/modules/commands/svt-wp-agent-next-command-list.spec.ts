// @vitest-environment node
import { EpicWpAgentCommand, EpicWpAgentCommandLevel, SvtUserRole } from 'svt-ts-types'

import { shapeOfCommand } from '../contract'
import describeDocument from '../mock/data/wptool-describe.json'
import { svtWpAgentNextMockCommandEntry } from '../mock/svt-wp-agent-next-mock-command'

import { buildSvtWpAgentNextCommandList } from './svt-wp-agent-next-command-list'
import {
    SVT_WP_AGENT_NEXT_GROUP_ORDER,
    SVT_WP_AGENT_NEXT_RAW_COMMAND_FLOOR,
    SVT_WP_AGENT_NEXT_RAW_COMMAND_LEVELS,
    svtWpAgentNextRawCommandLevel,
    svtWpAgentNextStateHints,
} from './svt-wp-agent-next-command-rules'
import { readSvtWpAgentNextToolDescribe, SvtWpAgentNextToolDescribe } from './svt-wp-agent-next-tool-describe.models'


/** The fixture: the copy of `wptool describe` that the mock reads (`mock/data/wptool-describe.json`). */
const tool = readSvtWpAgentNextToolDescribe(describeDocument)

function byName(commands: EpicWpAgentCommand[], name: string): EpicWpAgentCommand {
    const command = commands.find((each) => each.name === name)
    if (!command) {
        throw new Error(`${name} is not in the list`)
    }
    return command
}

describe('buildSvtWpAgentNextCommandList', () => {

    const list = buildSvtWpAgentNextCommandList(tool)
    const names = list.commands.map(({ name }) => name)

    it('gives the version of the tool and an entry of the contract for every command', () => {
        expect(list.toolVersion).toBe(tool.version)
        for (const command of list.commands) {
            expect(shapeOfCommand.problems(command, command.name)).toEqual([])
        }
    })

    it('leaves out Shutdown, Initialize and Disconnect, and adds RestartTool, the one command of the agent (#464)', () => {
        expect(names).not.toContain('Shutdown')
        expect(names).not.toContain('Initialize')
        expect(names).not.toContain('Disconnect')
        expect(list.commands.filter(({ origin }) => origin === 'agent').map(({ name }) => name)).toEqual(['RestartTool'])
        expect(list.commands).toHaveLength(tool.commands.length - 3 + 1)
    })

    it('has the agent\'s RestartTool with no parameter, at the level Developer', () => {
        expect(byName(list.commands, 'RestartTool')).toMatchObject({
            origin: 'agent',
            group: 'Connection',
            level: 'Developer',
            changesMachine: false,
            params: {},
            requires: ['user', 'role'],
        })
    })

    it('gives every command of the tool at least the level Expert, the floor of a raw command (#464)', () => {
        expect(SVT_WP_AGENT_NEXT_RAW_COMMAND_FLOOR).toBe('Expert')
        const toolCommands = list.commands.filter(({ origin }) => origin === 'tool')
        expect(toolCommands.length).toBeGreaterThan(0)
        for (const command of toolCommands) {
            expect(['Expert', 'Developer']).toContain(command.level)
        }
        // The tool says User for these seven (`wptool describe`): Expert in the list.
        const toolSaysUser = tool.commands
            .filter(({ name, level }) => level === SvtUserRole.User && names.includes(name))
            .map(({ name }) => name)
            .sort()
        expect(toolSaysUser).toEqual([
            'InitProbing', 'MoveChuckContact', 'MoveChuckOffAxis', 'MoveChuckSafePosition', 'MoveChuckSeparation', 'OpenProject',
            'ShowStatus',
        ])
        for (const name of toolSaysUser) {
            expect(byName(list.commands, name).level).toBe('Expert')
        }
        // A command that needs more keeps it.
        expect(byName(list.commands, 'MoveChuckWide').level).toBe('Expert')
        expect(byName(list.commands, 'MoveChuckXY').level).toBe('Developer')
        expect(byName(list.commands, 'AlignWafer').level).toBe('Developer')
    })

    it('takes the highest of the tool\'s level, the floor and the table of raised commands', () => {
        expect(SVT_WP_AGENT_NEXT_RAW_COMMAND_LEVELS).toEqual({})
        expect(svtWpAgentNextRawCommandLevel('ShowStatus', SvtUserRole.User)).toBe('Expert')
        expect(svtWpAgentNextRawCommandLevel('MoveChuckWide', SvtUserRole.Expert)).toBe('Expert')
        expect(svtWpAgentNextRawCommandLevel('MoveChuckXY', SvtUserRole.Developer)).toBe('Developer')
        // A later ticket raises a command by one line of the table: it is Developer then, whatever the tool says.
        const raised = { MoveChuckContact: SvtUserRole.Developer } as const
        expect(svtWpAgentNextRawCommandLevel('MoveChuckContact', SvtUserRole.User, raised)).toBe('Developer')
        expect(svtWpAgentNextRawCommandLevel('MoveChuckSeparation', SvtUserRole.User, raised)).toBe('Expert')
    })

    it('builds the list with the table of raised commands: one line there raises a tool command in the list', () => {
        // The table is empty today: a spec puts one line into it for a moment, as a later ticket would.
        const table = SVT_WP_AGENT_NEXT_RAW_COMMAND_LEVELS as Record<string, EpicWpAgentCommandLevel>
        table['MoveChuckContact'] = SvtUserRole.Developer
        try {
            const raised = buildSvtWpAgentNextCommandList(tool, [svtWpAgentNextMockCommandEntry()]).commands
            expect(byName(raised, 'MoveChuckContact').level).toBe('Developer')
            expect(byName(raised, 'MoveChuckSeparation').level).toBe('Expert')
            // The agent's command and the mock's test command are not raw commands of the tool: as they are.
            expect(byName(raised, 'RestartTool').level).toBe('Developer')
            expect(byName(raised, '_Mock').level).toBe('User')
        }
        finally {
            delete table['MoveChuckContact']
        }
        expect(SVT_WP_AGENT_NEXT_RAW_COMMAND_LEVELS).toEqual({})
        expect(byName(buildSvtWpAgentNextCommandList(tool).commands, 'MoveChuckContact').level).toBe('Expert')
    })

    it('lists OpenProject and InitProbing without the two orientations, which the agent adds from the DB', () => {
        expect(Object.keys(byName(list.commands, 'OpenProject').params)).toEqual(['projectName'])
        expect(Object.keys(byName(list.commands, 'InitProbing').params)).toEqual(
            ['projectName', 'alignmentProject', 'align_die_col', 'align_die_row'],
        )
        // The fixture has them: the builder took them out.
        const openProject = tool.commands.find(({ name }) => name === 'OpenProject')
        expect(Object.keys(openProject?.params ?? {})).toContain('waferOrientation')
    })

    it('takes the keys of describe as they are, without its own keys kind and context', () => {
        const move = byName(list.commands, 'MoveChuckXY')
        expect(move).toEqual({
            name: 'MoveChuckXY',
            origin: 'tool',
            group: 'XY moves',
            summary: tool.commands.find(({ name }) => name === 'MoveChuckXY')?.summary,
            level: 'Developer',
            changesMachine: true,
            movesChuck: true,
            long: false,
            needsConnection: true,
            params: {
                x: { type: 'number', required: true, description: 'µm' },
                y: { type: 'number', required: true, description: 'µm' },
                position: {
                    type: 'string',
                    required: true,
                    choices: ['Zero', 'Relative', 'Center'],
                    description: 'the reference of x and y',
                },
            },
            requires: ['user', 'role', 'session', 'toolRunning', 'idle', 'noOldAgent', 'connected'],
            hints: ['separation'],
        })
    })

    it('gives each command its group, requires and hints', () => {
        expect(byName(list.commands, 'ShowStatus')).toMatchObject(
            { group: 'Connection', requires: ['user', 'role', 'toolRunning', 'idle'], hints: [] },
        )
        expect(byName(list.commands, 'GetChuckXY')).toMatchObject({
            group: 'XY moves',
            requires: ['user', 'role', 'toolRunning', 'idle', 'connected'],
        })
        expect(byName(list.commands, 'MoveChuckRowColumn')).toMatchObject({
            group: 'Die',
            requires: ['user', 'role', 'session', 'toolRunning', 'idle', 'noOldAgent', 'connected', 'waferLoaded', 'aligned'],
            hints: ['separation'],
        })
        expect(byName(list.commands, 'MoveChuckContact')).toMatchObject({
            group: 'Chuck',
            requires: ['user', 'role', 'session', 'toolRunning', 'idle', 'noOldAgent', 'connected', 'waferLoaded'],
            hints: ['probingArea'],
        })
        expect(byName(list.commands, 'InitProbing')).toMatchObject({
            group: 'Project and alignment',
            long: true,
            requires: ['user', 'role', 'session', 'toolRunning', 'idle', 'noOldAgent', 'connected', 'waferLoaded'],
            hints: [],
        })
        expect(byName(list.commands, 'AlignWafer').requires).toContain('waferLoaded')
        expect(byName(list.commands, 'AlignWafer').requires).not.toContain('aligned')
        expect(byName(list.commands, 'MoveChuckZ')).toMatchObject({ group: 'Heights', hints: ['separation'] })
    })

    it('needs waferLoaded for four commands and aligned for one', () => {
        expect(list.commands.filter(({ requires }) => requires.includes('waferLoaded' as never)).map(({ name }) => name).sort())
            .toEqual(['AlignWafer', 'InitProbing', 'MoveChuckContact', 'MoveChuckRowColumn'])
        expect(list.commands.filter(({ requires }) => requires.includes('aligned' as never)).map(({ name }) => name)).toEqual(
            ['MoveChuckRowColumn'],
        )
    })

    it('puts a command that it does not know in Other, and a test command of the tool in Testing', () => {
        const newer: SvtWpAgentNextToolDescribe = {
            ...tool,
            commands: [
                ...tool.commands,
                {
                    ...tool.commands[0],
                    name: 'MeasureSomething',
                    movesChuck: false,
                    needsConnection: true,
                    changesMachine: false,
                    params: {},
                },
                { ...tool.commands[0], name: '_Sim', movesChuck: false, needsConnection: false, changesMachine: false, params: {} },
            ],
        }
        const commands = buildSvtWpAgentNextCommandList(newer).commands
        expect(byName(commands, 'MeasureSomething')).toMatchObject(
            { origin: 'tool', group: 'Other', requires: ['user', 'role', 'toolRunning', 'idle', 'connected'] },
        )
        expect(byName(commands, '_Sim').group).toBe('Testing')
        expect(commands.map(({ name }) => name).slice(-2)).toEqual(['MeasureSomething', '_Sim'])
    })

    it('sorts the commands by the order of the groups, then by name', () => {
        const ranks = list.commands.map(({ group }) => SVT_WP_AGENT_NEXT_GROUP_ORDER.indexOf(group))
        expect(ranks).toEqual([...ranks].sort((a, b) => a - b))
        for (const group of SVT_WP_AGENT_NEXT_GROUP_ORDER) {
            const inGroup = list.commands.filter((command) => command.group === group).map(({ name }) => name)
            expect(inGroup).toEqual([...inGroup].sort())
        }
        expect(names.slice(0, 3)).toEqual(['LocalMode', 'RestartTool', 'ShowStatus'])
    })

    it('has only the agent\'s RestartTool and no version while describe has not worked', () => {
        expect(buildSvtWpAgentNextCommandList(null)).toEqual({
            toolVersion: null,
            commands: [expect.objectContaining({ name: 'RestartTool', origin: 'agent' }) as EpicWpAgentCommand],
        })
    })

    it('adds the extra entries of a caller as they are (the mock\'s _Mock in Testing), and none without them', () => {
        expect(names).not.toContain('_Mock')
        const withMock = buildSvtWpAgentNextCommandList(tool, [svtWpAgentNextMockCommandEntry()]).commands
        expect(withMock.at(-1)).toEqual(svtWpAgentNextMockCommandEntry())
        expect(withMock.at(-1)).toMatchObject(
            { name: '_Mock', group: 'Testing', level: 'User', changesMachine: false, requires: ['user', 'role'] },
        )
    })

    it('does not change the describe document that it was given', () => {
        const before = structuredClone(tool)
        buildSvtWpAgentNextCommandList(tool).commands.forEach((command) => {
            command.params['extra'] = { type: 'string', required: false }
        })
        expect(tool).toEqual(before)
    })

})

describe('readSvtWpAgentNextToolDescribe', () => {

    it('reads the copy of describe', () => {
        expect(tool.tool).toBe('wp-tool')
        expect(tool.commands.map(({ name }) => name)).toContain('MoveChuckXY')
        expect(tool.commands.every(({ needsConnection }) => typeof needsConnection === 'boolean')).toBe(true)
    })

    it('names the key that is wrong', () => {
        expect(() => readSvtWpAgentNextToolDescribe([])).toThrow('describe must be an object')
        expect(() => readSvtWpAgentNextToolDescribe({ ...describeDocument, commands: {} })).toThrow('describe.commands must be a list')
        const wrong = structuredClone(describeDocument) as { commands: Record<string, unknown>[] }
        wrong.commands[1]['level'] = 'Admin'
        expect(() => readSvtWpAgentNextToolDescribe(wrong)).toThrow(
            'describe.commands[1].level of AutoFocus must be User, Expert or Developer, not Admin',
        )
        const noFlag = structuredClone(describeDocument) as { commands: Record<string, unknown>[] }
        delete noFlag.commands[0]['needsConnection']
        expect(() => readSvtWpAgentNextToolDescribe(noFlag)).toThrow('describe.commands[0].needsConnection must be true or false')
    })

})

describe('svtWpAgentNextStateHints', () => {

    const facts = {
        readAt: '2026-12-02T14:02:12.000Z',
        after: 'MoveChuckWide',
        x: 0,
        y: 0,
        z: 9800,
        chuckZPositionState: 'In Separation',
        currentWorkingArea: 'Probing',
        cameraMountPoint: 'Probing',
        waferMapDiePosition: { colIndex: 0, rowIndex: 0 },
        dieIndex: 46,
        totalDiesNumber: 180,
        projectName: 'ER2_example_NotchW_ArrowW',
        errors: [],
    }

    it('says nothing while not connected or without facts', () => {
        expect(svtWpAgentNextStateHints(facts, false)).toEqual([])
        expect(svtWpAgentNextStateHints(null, true)).toEqual([])
    })

    it('follows the separation rule of the tool and the probing area', () => {
        expect(svtWpAgentNextStateHints(facts, true)).toEqual([])
        expect(svtWpAgentNextStateHints({ ...facts, chuckZPositionState: 'In Contact' }, true)).toEqual(['separation'])
        const offAxis = { ...facts, chuckZPositionState: 'In Default', currentWorkingArea: 'OffAxis', cameraMountPoint: 'OffAxisCamera' }
        expect(svtWpAgentNextStateHints(offAxis, true)).toEqual(['probingArea'])
        expect(svtWpAgentNextStateHints({ ...facts, chuckZPositionState: 'In Default' }, true)).toEqual(['separation'])
    })

    it('says openProject when SENTIO has no project open (#462), not when the project could not be read', () => {
        expect(svtWpAgentNextStateHints({ ...facts, projectName: '' }, true)).toEqual(['openProject'])
        expect(svtWpAgentNextStateHints({ ...facts, projectName: '  ' }, true)).toEqual(['openProject'])
        expect(svtWpAgentNextStateHints({ ...facts, projectName: null, errors: ['get_project: timed out'] }, true)).toEqual([])
        expect(svtWpAgentNextStateHints({ ...facts, projectName: '', chuckZPositionState: 'In Contact' }, true))
            .toEqual(['separation', 'openProject'])
        expect(svtWpAgentNextStateHints({ ...facts, projectName: '' }, false)).toEqual([])
    })

})
