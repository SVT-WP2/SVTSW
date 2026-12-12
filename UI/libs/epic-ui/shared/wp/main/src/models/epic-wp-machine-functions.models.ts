import { EpicAuthRoles } from 'epic-ui/common/auth'
import {
    SvtAuthUser,
    EpicWpAgentFunction,
    epicWpAgentFunctionRule,
    EpicWpAgentFunctionRule,
    EpicWpAgentMachineState,
    EpicWpAgentMoveToDieRequest,
} from 'svt-ts-types'

import { EpicWpMachineAgent } from './epic-wp-machine-agent.models'
import { EpicWpMachineCommands } from './epic-wp-machine-commands.models'

import Agent = EpicWpMachineAgent
import Commands = EpicWpMachineCommands


/**
 * The rules of the functions panel of the page of one WP machine (#463): the functions of the agent (#462) that are not
 * in the header, in the terms of the work. The page knows each function: its label, its group and what it asks for are
 * here; its level, its `requires` and its hints come from the table of the functions (`EPIC_WP_AGENT_FUNCTIONS`).
 */
export namespace EpicWpMachineFunctions {

    const F = EpicWpAgentFunction

    /** What the page asks for before it sends a function. */
    export type Ask =
        /** Nothing: the button sends it. */
        | 'nothing'
        /** A WP project, in the dialog of the alignment. */
        | 'project'
        /** `col` and `row`, or a label, in place. */
        | 'die'
        /** A confirmation that names the function. */
        | 'confirm'

    /** A function of the panel as the page knows it. */
    export type Entry = {
        fn: EpicWpAgentFunction
        /** The text of its button. */
        label: string
        ask: Ask
    }

    /** The groups of the panel, in their order, each with its functions in their order. */
    export const GROUPS: readonly { name: string; entries: readonly Entry[] }[] = [
        {
            name: 'Load and unload',
            entries: [
                { fn: F.MoveChuckToSeparation, label: 'To separation', ask: 'nothing' },
                { fn: F.MoveChuckToOffAxis, label: 'To the off-axis side', ask: 'nothing' },
                { fn: F.MoveChuckToSafePosition, label: 'To the safe position', ask: 'nothing' },
            ],
        },
        {
            name: 'Alignment',
            entries: [
                { fn: F.AlignLoadedWafer, label: 'Align the wafer', ask: 'project' },
            ],
        },
        {
            name: 'On the wafer',
            entries: [
                { fn: F.MoveChuckToProbingArea, label: 'To the probing area', ask: 'nothing' },
                { fn: F.MoveToDie, label: 'To a die', ask: 'die' },
                { fn: F.Contact, label: 'Contact', ask: 'confirm' },
            ],
        },
    ]

    export const TEXT = {
        title: 'Functions',
        noFunction: 'Your role has no function of the machine',
        confirm: {
            contact: 'It moves the chuck up until the probes touch the wafer, at the contact height of the open project.',
        },
        die: {
            byDie: 'Column and row',
            byLabel: 'Label',
            col: 'Column',
            row: 'Row',
            label: 'Label',
            move: 'Move',
            rule: 'A column and a row (whole numbers), or the label of a die on the map of the project of the alignment',
        },
    } as const

    /** One function as the panel shows it. */
    export type Row = Entry & {
        rule: EpicWpAgentFunctionRule
        /** Why it cannot run now (shown next to it), or `null`. */
        disabledReason: string | null
        /** The warnings of its hints that the state shows too (the open project among them); never a reason to disable. */
        warnings: string[]
        marks: Commands.Mark[]
    }

    export type Group = {
        name: string
        rows: Row[]
    }

    /** A function is shown to a user whose role is at least its level (`EpicAuthRoles.hasRole`); with no user, none is. */
    export function isVisible(rule: Pick<EpicWpAgentFunctionRule, 'level'>, me: SvtAuthUser | null): boolean {
        return EpicAuthRoles.hasRole(me, rule.level)
    }

    /**
     * The groups of the panel with the functions that the role of `me` may send (a function above it is not shown), each
     * with why it cannot run (`EpicWpMachineAgent.whyFunctionCannotRun`), the warnings of its hints and its marks. A group
     * with no function left is not shown.
     */
    export function groupRowsOf(agent: EpicWpAgentMachineState | null, me: SvtAuthUser | null): Group[] {
        const state = agent?.state ?? null
        return GROUPS
            .map((group) => ({
                name: group.name,
                rows: group.entries.flatMap((entry): Row[] => {
                    const rule = epicWpAgentFunctionRule(entry.fn)
                    if (!rule || !isVisible(rule, me)) {
                        return []
                    }
                    return [{
                        ...entry,
                        rule,
                        disabledReason: Agent.whyFunctionCannotRun(entry.fn, agent, me),
                        warnings: Commands.hintWarningsOf(rule, state),
                        marks: Commands.marksOf(rule),
                    }]
                }),
            }))
            .filter((group) => group.rows.length > 0)
    }

    /** The sentences of the confirm dialog of a function that asks first (`Contact`). */
    export function confirmReasonsOf(fn: EpicWpAgentFunction): string[] {
        return fn === F.Contact ? [TEXT.confirm.contact] : []
    }

    /** How a die is given in the panel: by its column and row, or by its label. */
    export type DieBy = 'die' | 'label'

    /** What the fields of **To a die** hold. */
    export type DieInput = {
        by: DieBy
        col: number | null
        row: number | null
        label: string | null
    }

    /**
     * The body of `MoveToDie` from the fields: `{ col, row }` (whole numbers) or `{ label }` (not blank, sent as it was
     * typed), by the choice of `by`; `null` while the fields do not make one (the button is disabled). The agent checks
     * the die against the map.
     */
    export function dieRequestOf(input: DieInput): EpicWpAgentMoveToDieRequest | null {
        if (input.by === 'label') {
            return input.label?.trim() ? { label: input.label } : null
        }
        const { col, row } = input
        return typeof col === 'number' && typeof row === 'number' && Number.isInteger(col) && Number.isInteger(row) ? { col, row } : null
    }

}
