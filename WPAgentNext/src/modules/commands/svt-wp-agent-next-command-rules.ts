import {
    SvtUserRole,
    EpicWpAgentCommandLevel,
    EpicWpAgentHint,
    EpicWpAgentRequirement,
    EpicWpAgentStateFacts,
    isSvtUserRoleAtLeast,
} from 'svt-ts-types'
import { SvtWpAgentNextKafka } from 'svt-ts-types/kafka'


/**
 * The rules of the command list (the plan, "The command list" and "Requirements"), each in one table, so that a rule is
 * changed in one place. The run on the machine (#438) may change the tables of `waferLoaded` and `aligned`.
 */

/**
 * The one command of the agent: it is not the tool's, and always in the list. `Initialize` and `Disconnect` left the list
 * in #464: they are the functions `Connect` and `Disconnect`, and `ExecuteCommand` refuses them as unknown commands.
 */
export enum SvtWpAgentNextAgentCommand {
    RestartTool = 'RestartTool',
}

/**
 * The lowest level of a raw command of the tool (#464; the owner's decision of 2026-12-11): a command of the list whose
 * `origin` is `tool` needs at least this role, also when the tool reports a lower level. What a `User` does on the
 * machine has its own function (#462).
 */
export const SVT_WP_AGENT_NEXT_RAW_COMMAND_FLOOR: EpicWpAgentCommandLevel = SvtUserRole.Expert

/**
 * The raw commands that need more than the floor, by name. A raw command goes up to `Developer` when a function
 * replaces it: one line here (`MoveChuckContact: SvtUserRole.Developer`). Empty for now.
 */
export const SVT_WP_AGENT_NEXT_RAW_COMMAND_LEVELS: Readonly<Record<string, EpicWpAgentCommandLevel>> = {}

/**
 * The levels of the messages that are not commands (the plan's message table; A9): the lowest role that may send them.
 * The level of a command is its `level` in the command list. The agent (#432, #433) and the mock use this one table.
 * `TakeOverSession` needs `Expert` for the session of another user (`svtWpAgentNextTakeOverLevel`, #459).
 */
export const SVT_WP_AGENT_NEXT_MESSAGE_LEVELS = {
    [SvtWpAgentNextKafka.MessageType.OpenSession]: SvtUserRole.User,
    [SvtWpAgentNextKafka.MessageType.CloseSession]: SvtUserRole.User,
    [SvtWpAgentNextKafka.MessageType.TakeOverSession]: SvtUserRole.User,
    [SvtWpAgentNextKafka.MessageType.SetLoadedWafer]: SvtUserRole.User,
    // `User` since #464: a `User` loads and unloads the wafer and the probe card.
    [SvtWpAgentNextKafka.MessageType.SetInstalledProbeCard]: SvtUserRole.User,
} as const satisfies Readonly<Record<string, SvtUserRole>>

/**
 * The commands of `describe` that the list leaves out: the agent owns the life of the tool (`Shutdown`), and the
 * connection is the functions `Connect` and `Disconnect`, which send the tool's `Initialize` and `Disconnect`.
 */
export const SVT_WP_AGENT_NEXT_TOOL_COMMANDS_LEFT_OUT: readonly string[] = ['Shutdown', 'Initialize', 'Disconnect']

/** The parameters that the agent adds from the machine record (A13): a caller does not send them, the list leaves them out. */
export const SVT_WP_AGENT_NEXT_PARAMS_FROM_SETUP: Readonly<Record<string, readonly string[]>> = {
    OpenProject: ['waferOrientation', 'probeCardOrientation'],
    InitProbing: ['waferOrientation', 'probeCardOrientation'],
}

/** The group of a command for the layout of the page, by name. A command that this table does not know is `Other`. */
export const SVT_WP_AGENT_NEXT_COMMAND_GROUPS: readonly { group: string; commands: readonly string[] }[] = [
    { group: 'Connection', commands: ['ShowStatus', 'LocalMode', 'RestartTool'] },
    {
        group: 'Project and alignment',
        commands: ['OpenProject', 'InitProbing', 'AlignWafer', 'FindHome', 'AutoFocus', 'SetPTPA', 'RunPTPA'],
    },
    {
        group: 'Chuck',
        commands: [
            'MoveChuckSeparation', 'MoveChuckContact', 'MoveChuckOffAxis', 'MoveChuckWide', 'MoveChuckCenter', 'MoveChuckHome',
            'MoveChuckSafePosition', 'GetChuckPosition',
        ],
    },
    { group: 'Die', commands: ['MoveChuckRowColumn'] },
    {
        group: 'XY moves',
        commands: [
            'MoveChuckXY', 'MoveChuckXYPrecise', 'MoveChuckTopLeft', 'MoveChuckTopRight', 'MoveChuckBottomLeft', 'MoveChuckBottomRight',
            'GetChuckXY',
        ],
    },
    { group: 'Heights', commands: ['MoveChuckZ', 'SetContactHeight', 'SetChuckOvertravel', 'DisableOvertravel'] },
]

/** A command that no table knows. */
export const SVT_WP_AGENT_NEXT_OTHER_GROUP = 'Other'

/** The test commands: of the tool (their names start with `_`, only with `WPTOOL_TESTING=1`), and the mock's `_Mock`. */
export const SVT_WP_AGENT_NEXT_TESTING_GROUP = 'Testing'

/** The order of the groups in the list; the commands of one group are sorted by name. */
export const SVT_WP_AGENT_NEXT_GROUP_ORDER: readonly string[] = [
    ...SVT_WP_AGENT_NEXT_COMMAND_GROUPS.map(({ group }) => group),
    SVT_WP_AGENT_NEXT_OTHER_GROUP,
    SVT_WP_AGENT_NEXT_TESTING_GROUP,
]

/** The commands that need a recorded wafer with a load record (`waferLoaded`), and those that need its alignment (`aligned`). */
export const SVT_WP_AGENT_NEXT_NEEDS_WAFER: readonly string[] = ['InitProbing', 'AlignWafer', 'MoveChuckRowColumn', 'MoveChuckContact']
export const SVT_WP_AGENT_NEXT_NEEDS_ALIGNMENT: readonly string[] = ['MoveChuckRowColumn']

/** The commands that go to contact: the tool refuses them outside the probing area (`probingArea`). */
export const SVT_WP_AGENT_NEXT_TO_CONTACT: readonly string[] = ['MoveChuckContact']

/** The group of a command by its name. */
export function svtWpAgentNextGroupOf(name: string): string {
    if (name.startsWith('_')) {
        return SVT_WP_AGENT_NEXT_TESTING_GROUP
    }
    return SVT_WP_AGENT_NEXT_COMMAND_GROUPS.find(({ commands }) => commands.includes(name))?.group ?? SVT_WP_AGENT_NEXT_OTHER_GROUP
}

/**
 * The level of a command of the tool in the list (#464): the highest of the level that the tool reports, the floor
 * (`Expert`), and the level of the command in `SVT_WP_AGENT_NEXT_RAW_COMMAND_LEVELS`. The levels inside the tool
 * (`wptool describe`) are for a person at the command line; the agent decides for its callers. `raised` is for a spec.
 */
export function svtWpAgentNextRawCommandLevel(
    name: string,
    toolLevel: EpicWpAgentCommandLevel,
    raised: Readonly<Record<string, EpicWpAgentCommandLevel>> = SVT_WP_AGENT_NEXT_RAW_COMMAND_LEVELS,
): EpicWpAgentCommandLevel {
    const levels: EpicWpAgentCommandLevel[] = [toolLevel, SVT_WP_AGENT_NEXT_RAW_COMMAND_FLOOR]
    const own = raised[name]
    if (own !== undefined) {
        levels.push(own)
    }
    return levels.reduce((highest, level) => isSvtUserRoleAtLeast(level, highest) ? level : highest)
}

/** What the requirements of a command depend on. */
export type SvtWpAgentNextRequirementsInput = {
    name: string
    origin: 'tool' | 'agent'
    changesMachine: boolean
    needsConnection: boolean
}

/**
 * The requirements of a command, in the order of the plan's table:
 *
 * - `user`, `role`: every command;
 * - `session`: `changesMachine`;
 * - `toolRunning`, `idle`: every command but `RestartTool`;
 * - `noOldAgent`: every command with `changesMachine`;
 * - `connected`: a tool command with `needsConnection`;
 * - `waferLoaded`, `aligned`: by their tables.
 *
 * `machineRecord` is no command's since `Initialize` left the list (#464): the function `Connect` has it. The mock's own
 * test command `_Mock` does not come through here: it needs a user and nothing else.
 */
export function svtWpAgentNextRequiresOf(command: SvtWpAgentNextRequirementsInput): EpicWpAgentRequirement[] {
    const agent = command.origin === 'agent'
    const restartTool = agent && command.name === SvtWpAgentNextAgentCommand.RestartTool
    const requires: EpicWpAgentRequirement[] = [EpicWpAgentRequirement.User, EpicWpAgentRequirement.Role]
    if (command.changesMachine) {
        requires.push(EpicWpAgentRequirement.Session)
    }
    if (!restartTool) {
        requires.push(EpicWpAgentRequirement.ToolRunning, EpicWpAgentRequirement.Idle)
    }
    if (command.changesMachine) {
        requires.push(EpicWpAgentRequirement.NoOldAgent)
    }
    if (!agent && command.needsConnection) {
        requires.push(EpicWpAgentRequirement.Connected)
    }
    if (SVT_WP_AGENT_NEXT_NEEDS_WAFER.includes(command.name)) {
        requires.push(EpicWpAgentRequirement.WaferLoaded)
    }
    if (SVT_WP_AGENT_NEXT_NEEDS_ALIGNMENT.includes(command.name)) {
        requires.push(EpicWpAgentRequirement.Aligned)
    }
    return requires
}

/** The hints of a command: `separation` when it moves the chuck, `probingArea` when it goes to contact. */
export function svtWpAgentNextHintsOf(command: { name: string; movesChuck: boolean }): EpicWpAgentHint[] {
    const hints: EpicWpAgentHint[] = []
    if (command.movesChuck) {
        hints.push(EpicWpAgentHint.Separation)
    }
    if (SVT_WP_AGENT_NEXT_TO_CONTACT.includes(command.name)) {
        hints.push(EpicWpAgentHint.ProbingArea)
    }
    return hints
}

/** The Z hint of the separation (the rule of the tool's separation check, `WPTool/wptool/checks/separation.py`). */
const IN_SEPARATION = 'In Separation'
const IN_DEFAULT = 'In Default'
const OFF_AXIS_CAMERA = 'OffAxisCamera'
const PROBING = 'Probing'

/**
 * `hints` of the state: what the copy of the facts says, only while connected and with facts (#430). `separation`: the
 * chuck is not in separation (in separation: `In Separation`, or `In Default` with `cameraMountPoint` `OffAxisCamera`);
 * `probingArea`: `currentWorkingArea` is not `Probing`; `openProject` (#462): `projectName` is an empty text (SENTIO has
 * no project open; a `projectName` that could not be read, `null`, says nothing). Never a refusal of the agent.
 */
export function svtWpAgentNextStateHints(facts: EpicWpAgentStateFacts | null, connected: boolean): EpicWpAgentHint[] {
    if (!connected || facts === null) {
        return []
    }
    const hints: EpicWpAgentHint[] = []
    const separated = facts.chuckZPositionState === IN_SEPARATION
        || (facts.chuckZPositionState === IN_DEFAULT && facts.cameraMountPoint === OFF_AXIS_CAMERA)
    if (!separated) {
        hints.push(EpicWpAgentHint.Separation)
    }
    if (facts.currentWorkingArea !== PROBING) {
        hints.push(EpicWpAgentHint.ProbingArea)
    }
    if (facts.projectName !== null && facts.projectName.trim() === '') {
        hints.push(EpicWpAgentHint.OpenProject)
    }
    return hints
}
