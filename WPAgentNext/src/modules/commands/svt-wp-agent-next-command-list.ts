import { EpicUserRole, EpicWpAgentCommand, EpicWpAgentCommandParam } from 'svt-ts-types'
import { SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import {
    SVT_WP_AGENT_NEXT_GROUP_ORDER,
    SVT_WP_AGENT_NEXT_PARAMS_FROM_SETUP,
    SVT_WP_AGENT_NEXT_TOOL_COMMANDS_LEFT_OUT,
    SvtWpAgentNextAgentCommand,
    svtWpAgentNextGroupOf,
    svtWpAgentNextHintsOf,
    svtWpAgentNextRequiresOf,
} from './svt-wp-agent-next-command-rules'
import { SvtWpAgentNextToolCommand, SvtWpAgentNextToolDescribe } from './svt-wp-agent-next-tool-describe.models'


/** The answer of `GetCommands`: the version of the tool whose `describe` made the list, and the list. */
export type SvtWpAgentNextCommandList = SvtWpAgentNextKafka.GetCommandsReplyMessageData

/** The one parameter of the agent's `Initialize`: the address comes from the DB (A3). */
const FORCE_PARAM: EpicWpAgentCommandParam = {
    type: 'boolean',
    required: false,
    default: false,
    description: 'connect again also when connected (a restarted machine)',
}

type AgentCommandSpec = Pick<EpicWpAgentCommand, 'name' | 'summary' | 'level' | 'changesMachine' | 'params'>

const AGENT_COMMANDS: readonly AgentCommandSpec[] = [
    {
        name: SvtWpAgentNextAgentCommand.Initialize,
        summary: 'Connect to the machine at the address of its record in the DB, read at this moment',
        level: EpicUserRole.User,
        changesMachine: true,
        params: { force: FORCE_PARAM },
    },
    {
        name: SvtWpAgentNextAgentCommand.Disconnect,
        summary: 'Give the machine back and close the connection (the tool keeps running)',
        level: EpicUserRole.User,
        changesMachine: true,
        params: {},
    },
    {
        name: SvtWpAgentNextAgentCommand.RestartTool,
        summary: 'End the tool process and start it again, also while a command runs: the way out when the tool hangs',
        level: EpicUserRole.Developer,
        changesMachine: false,
        params: {},
    },
]

/** The three commands of the agent, as the list gives them: always there, also while `describe` has not worked. */
export function svtWpAgentNextAgentCommands(): EpicWpAgentCommand[] {
    return AGENT_COMMANDS.map((spec) => entry({
        ...spec,
        origin: 'agent',
        movesChuck: false,
        long: false,
        needsConnection: false,
        params: structuredClone(spec.params),
    }))
}

/** The entry of one command of `describe`, by the rules of the list. */
export function svtWpAgentNextToolCommandEntry(command: SvtWpAgentNextToolCommand): EpicWpAgentCommand {
    const fromSetup = SVT_WP_AGENT_NEXT_PARAMS_FROM_SETUP[command.name] ?? []
    const params = Object.fromEntries(Object.entries(command.params)
        .filter(([name]) => !fromSetup.includes(name))
        .map(([name, param]) => [name, structuredClone(param)]))
    return entry({
        name: command.name,
        origin: 'tool',
        summary: command.summary,
        level: command.level,
        changesMachine: command.changesMachine,
        movesChuck: command.movesChuck,
        long: command.long,
        needsConnection: command.needsConnection,
        params,
    })
}

/**
 * The command list (the plan, "The command list"): the commands of `describe` without `Shutdown` and without the tool's
 * `Initialize` and `Disconnect`, `OpenProject` and `InitProbing` without the two orientations (A13), plus the three
 * commands of the agent, each with its `group`, `requires` and `hints`. Sorted by the order of the groups, then by name.
 *
 * `describe` is `null` while the tool's `describe` has not worked: the list then has the agent's commands only, and
 * `toolVersion` is `null`. `extra` are entries that a caller adds as they are (the mock's `_Mock`); the real agent gives
 * none. The mock feeds this a copy of `describe` (`mock/data/wptool-describe.json`); the agent feeds it the `describe` of
 * the tool at run time (#429).
 */
export function buildSvtWpAgentNextCommandList(
    describe: SvtWpAgentNextToolDescribe | null,
    extra: readonly EpicWpAgentCommand[] = [],
): SvtWpAgentNextCommandList {
    const tool = (describe?.commands ?? [])
        .filter((command) => !SVT_WP_AGENT_NEXT_TOOL_COMMANDS_LEFT_OUT.includes(command.name))
        .map((command) => svtWpAgentNextToolCommandEntry(command))
    const commands = [...tool, ...svtWpAgentNextAgentCommands(), ...extra.map((command) => structuredClone(command))]
    return {
        toolVersion: describe?.version ?? null,
        commands: commands.sort(compareCommands),
    }
}

function entry(command: Omit<EpicWpAgentCommand, 'group' | 'requires' | 'hints'>): EpicWpAgentCommand {
    return {
        name: command.name,
        origin: command.origin,
        group: svtWpAgentNextGroupOf(command.name),
        summary: command.summary,
        level: command.level,
        changesMachine: command.changesMachine,
        movesChuck: command.movesChuck,
        long: command.long,
        needsConnection: command.needsConnection,
        params: command.params,
        requires: svtWpAgentNextRequiresOf(command),
        hints: svtWpAgentNextHintsOf(command),
    }
}

function compareCommands(a: EpicWpAgentCommand, b: EpicWpAgentCommand): number {
    return groupRank(a.group) - groupRank(b.group) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
}

function groupRank(group: string): number {
    const rank = SVT_WP_AGENT_NEXT_GROUP_ORDER.indexOf(group)
    return rank < 0 ? SVT_WP_AGENT_NEXT_GROUP_ORDER.length : rank
}
