import { SvtUserRole, EpicWpAgentCommand, EpicWpAgentRequirement } from 'svt-ts-types'

import { SVT_WP_AGENT_NEXT_TESTING_GROUP } from '../commands'

import { SVT_WP_AGENT_NEXT_MOCK_TOOL_CODES } from './svt-wp-agent-next-mock-params'


/** The test command of the mock. The real agent does not know it: from #430 on it answers 404. */
export const SVT_WP_AGENT_NEXT_MOCK_COMMAND = '_Mock'

/** The actions of `_Mock`: each puts the mock into a state that the page must show. */
export enum SvtWpAgentNextMockAction {
    DropConnection = 'dropConnection',
    ToolCrash = 'toolCrash',
    FailNext = 'failNext',
    HangNext = 'hangNext',
    OldAgent = 'oldAgent',
    DbDown = 'dbDown',
    SetAddress = 'setAddress',
    /** SENTIO has no project open any more, as when a person closes it on its own screen (#462). */
    CloseProject = 'closeProject',
    Restore = 'restore',
}

/** The longest `seconds` of `hangNext`. */
export const SVT_WP_AGENT_NEXT_MOCK_MAX_HANG_SECONDS = 3600

/**
 * The entry of `_Mock` in the command list: level `User`, it changes nothing on the machine, it needs a user and nothing
 * else (not even a running tool, so that it works while a command runs), group `Testing`.
 */
export function svtWpAgentNextMockCommandEntry(): EpicWpAgentCommand {
    return {
        name: SVT_WP_AGENT_NEXT_MOCK_COMMAND,
        origin: 'agent',
        group: SVT_WP_AGENT_NEXT_TESTING_GROUP,
        summary: 'The test command of the mock agent: put the mock into a state that the page must show (the real agent does not know it)',
        level: SvtUserRole.User,
        changesMachine: false,
        movesChuck: false,
        long: false,
        needsConnection: false,
        params: {
            action: {
                type: 'string',
                required: true,
                choices: Object.values(SvtWpAgentNextMockAction),
                description: 'what to simulate (WPAgentNext/docs/mock.md)',
            },
            on: {
                type: 'boolean',
                required: false,
                default: true,
                description: 'oldAgent, dbDown: true switches it on, false off',
            },
            code: {
                type: 'integer',
                required: false,
                default: 500,
                choices: [...SVT_WP_AGENT_NEXT_MOCK_TOOL_CODES],
                description: 'failNext: the code of the failure',
            },
            message: {
                type: 'string',
                required: false,
                default: 'The mock failed this command on purpose',
                description: 'failNext: the message of the failure',
            },
            seconds: {
                type: 'number',
                required: false,
                default: 30,
                minimum: 0,
                maximum: SVT_WP_AGENT_NEXT_MOCK_MAX_HANG_SECONDS,
                description: 'hangNext: how long the next tool command waits before it runs',
            },
            address: {
                type: 'string',
                required: false,
                description: 'setAddress: the new address of the machine record',
            },
            port: {
                type: 'integer',
                required: false,
                minimum: 1,
                maximum: 65535,
                description: 'setAddress: the new port of the machine record',
            },
        },
        requires: [EpicWpAgentRequirement.User, EpicWpAgentRequirement.Role],
        hints: [],
    }
}
