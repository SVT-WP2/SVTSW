import {
    SvtAuthUser,
    SvtUserRole,
    EpicWpAgentCommand,
    EpicWpAgentHint,
    EpicWpAgentMachineState,
    EpicWpAgentState,
} from 'svt-ts-types'

import { EpicWpMachineAgent } from './epic-wp-machine-agent.models'

import Agent = EpicWpMachineAgent


/**
 * The rules of the commands panel of the page of one WP machine (#437): the page knows no single command. It shows what
 * the command list (`GetCommands`) gives, in its groups and its order, and decides from `requires`, `hints`, the level,
 * the state and the user's role. A new command of the tool appears with no change of the UI.
 */
export namespace EpicWpMachineCommands {

    /** The command that restarts the tool (an agent command): the page asks before it is sent. */
    export const RESTART_TOOL = 'RestartTool'

    export const TEXT = {
        listLoading: 'The command list of the agent is being read',
        listUnknown: (error: string | null) =>
            `The command list of the agent could not be read${error ? ` (${error})` : ''}: the page tries again with the next state`,
        listEmpty: 'The agent lists no command',
        hints: {
            [EpicWpAgentHint.Separation]:
                'The chuck does not seem to be in separation. The machine decides: the command may be refused.',
            [EpicWpAgentHint.ProbingArea]:
                'The chuck does not seem to be in the probing area. The machine decides: the command may be refused.',
            [EpicWpAgentHint.OpenProject]:
                'No project seems to be open on the machine. The agent reads it again before it moves, and refuses the move without one.',
        } as Readonly<Record<string, string>>,
        otherHint: (key: string) => `The machine may refuse the command (${key}). The machine decides.`,
        movesChuck: 'moves the chuck',
        long: 'takes long',
        confirm: {
            restartTool: 'It ends the tool at once, also during a command, and starts it again. A connection to the machine ends.',
            developer: 'It is a command of the level Developer.',
            movesChuck: 'It moves the chuck.',
            changesMachine: 'It changes the machine.',
        },
    } as const

    export type MarkKey = 'level' | 'movesChuck' | 'long'

    /** A mark of a command row: its level, "moves the chuck", "takes long". */
    export type Mark = {
        key: MarkKey
        text: string
        severity: 'neutral' | 'info' | 'warning' | 'error'
    }

    /** One command as the panel shows it. */
    export type Row = {
        command: EpicWpAgentCommand
        /** The command has parameters: **Run** opens its form first. */
        hasParams: boolean
        /** Why it cannot run now (shown next to it), or `null`. */
        disabledReason: string | null
        /** The warnings of its hints that the state shows too; never a reason to disable. */
        warnings: string[]
        marks: Mark[]
    }

    export type Group = {
        name: string
        rows: Row[]
    }

    /** The groups of the list in the order of their first command; the commands of a group in the order of the list. */
    export function groupsOf(commands: EpicWpAgentCommand[]): { name: string; commands: EpicWpAgentCommand[] }[] {
        const groups = new Map<string, EpicWpAgentCommand[]>()
        for (const command of commands) {
            const group = groups.get(command.group)
            if (group) {
                group.push(command)
            }
            else {
                groups.set(command.group, [command])
            }
        }
        return [...groups].map(([name, items]) => ({ name, commands: items }))
    }

    /**
     * The warnings of a command's hints: one for each key that is in `hints` of the command and in `hints` of the state
     * (the copy of the facts says the machine may refuse). A hint never disables a command.
     */
    export function hintWarningsOf(
        command: { hints: readonly EpicWpAgentHint[] },
        state: Pick<EpicWpAgentState, 'hints'> | null,
    ): string[] {
        if (!state) {
            return []
        }
        const now = state.hints as string[]
        return (command.hints as readonly string[])
            .filter((key) => now.includes(key))
            .map((key) => TEXT.hints[key] ?? TEXT.otherHint(key))
    }

    /** The marks of a command: its level, and when they apply "moves the chuck" and "takes long". */
    export function marksOf(command: Pick<EpicWpAgentCommand, 'level' | 'movesChuck' | 'long'>): Mark[] {
        const level: Mark['severity'] = command.level === SvtUserRole.Developer
            ? 'error'
            : command.level === SvtUserRole.Expert ? 'warning' : 'neutral'
        const marks: Mark[] = [{ key: 'level', text: command.level, severity: level }]
        if (command.movesChuck) {
            marks.push({ key: 'movesChuck', text: TEXT.movesChuck, severity: 'info' })
        }
        if (command.long) {
            marks.push({ key: 'long', text: TEXT.long, severity: 'neutral' })
        }
        return marks
    }

    /**
     * The page asks before it sends a command that moves the chuck or changes the machine at the level `Developer`, and
     * before `RestartTool`; every other command runs at once.
     */
    export function needsConfirmation(command: Pick<EpicWpAgentCommand, 'name' | 'level' | 'movesChuck' | 'changesMachine'>): boolean {
        if (command.name === RESTART_TOOL) {
            return true
        }
        return command.level === SvtUserRole.Developer && (command.movesChuck || command.changesMachine)
    }

    /** The sentences of the confirm dialog: why the page asks before it sends the command. */
    export function confirmReasonsOf(command: Pick<EpicWpAgentCommand, 'name' | 'level' | 'movesChuck' | 'changesMachine'>): string[] {
        if (command.name === RESTART_TOOL) {
            return [TEXT.confirm.restartTool]
        }
        return [
            TEXT.confirm.developer,
            command.movesChuck ? TEXT.confirm.movesChuck : TEXT.confirm.changesMachine,
        ]
    }

    /** The rows of the panel, by group, each with why it cannot run (`EpicWpMachineAgent.whyCommandCannotRun`) and its warnings. */
    export function groupRowsOf(
        commands: EpicWpAgentCommand[],
        agent: EpicWpAgentMachineState | null,
        me: SvtAuthUser | null,
    ): Group[] {
        const state = agent?.state ?? null
        return groupsOf(commands).map((group) => ({
            name: group.name,
            rows: group.commands.map((command) => ({
                command,
                hasParams: Object.keys(command.params).length > 0,
                disabledReason: Agent.whyCommandCannotRun(command, agent, me),
                warnings: hintWarningsOf(command, state),
                marks: marksOf(command),
            })),
        }))
    }

    /** The note of the panel while it has no list: being read, or could not be read (with the text of the BFF). */
    export function listNoteOf(commands: EpicWpAgentCommand[] | null, loading: boolean, error: string | null): string | null {
        if (commands) {
            return commands.length ? null : TEXT.listEmpty
        }
        return loading ? TEXT.listLoading : TEXT.listUnknown(error)
    }

}
