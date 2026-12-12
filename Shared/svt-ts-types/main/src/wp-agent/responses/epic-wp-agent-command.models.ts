import { SvtUserRole } from '../../users'
import { EpicWpAgentHint, EpicWpAgentRequirement } from '../enums'


/**
 * Where a command comes from: `tool` from `wptool describe` (a raw command of the tool); `agent` for `RestartTool` (and the
 * mock agent's `_Mock`). `Initialize` and `Disconnect` are no commands since #464: they are the functions `Connect` and
 * `Disconnect`.
 */
export type EpicWpAgentCommandOrigin = 'tool' | 'agent'

/** The type of a parameter, as `wptool describe` gives it. */
export type EpicWpAgentCommandParamType = 'string' | 'number' | 'integer' | 'boolean' | 'object'

/**
 * The lowest role that may send a command. A command of the tool needs at least `Expert` (#464; the owner's decision of
 * 2026-12-11): the agent raises a lower level that the tool reports. What a `User` does has its own function.
 */
export type EpicWpAgentCommandLevel = SvtUserRole.User | SvtUserRole.Expert | SvtUserRole.Developer

/** One parameter of a command, as `wptool describe` gives it. */
export type EpicWpAgentCommandParam = {
    type: EpicWpAgentCommandParamType
    required: boolean
    default?: unknown
    /** The values that the parameter takes. */
    choices?: unknown[]
    /** The choices are accepted in any case. */
    ignoreCase?: boolean
    minimum?: number
    maximum?: number
    description?: string
}

/**
 * One entry of the command list (`GetCommands`): one command that `ExecuteCommand` takes, with its parameters and what
 * the agent checks before it runs.
 */
export type EpicWpAgentCommand = {
    name: string
    origin: EpicWpAgentCommandOrigin
    /** For the layout of the page; `Other` for a command that the agent does not know. */
    group: string
    summary: string
    level: EpicWpAgentCommandLevel
    changesMachine: boolean
    movesChuck: boolean
    /** The command can take minutes. */
    long: boolean
    needsConnection: boolean
    params: Record<string, EpicWpAgentCommandParam>
    /** Enforced by the agent, in this order. */
    requires: EpicWpAgentRequirement[]
    /** Checked by the tool at the machine; the agent only shows them. */
    hints: EpicWpAgentHint[]
}
