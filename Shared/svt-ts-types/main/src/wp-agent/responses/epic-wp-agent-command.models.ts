import { EpicUserRole } from '../../users'
import { EpicWpAgentHint, EpicWpAgentRequirement } from '../enums'


/** Where a command comes from: `tool` from `wptool describe`; `agent` for `Initialize`, `Disconnect` and `RestartTool`. */
export type EpicWpAgentCommandOrigin = 'tool' | 'agent'

/** The type of a parameter, as `wptool describe` gives it. */
export type EpicWpAgentCommandParamType = 'string' | 'number' | 'integer' | 'boolean' | 'object'

/** The lowest role that may send a command. */
export type EpicWpAgentCommandLevel = EpicUserRole.User | EpicUserRole.Expert | EpicUserRole.Developer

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
