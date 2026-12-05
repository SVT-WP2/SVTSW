/**
 * The texts of the data of the setup messages (#433), as the mock agent (#441) has them. The refusals of the DB agent
 * pass through with its own texts (`DbAgentNext/docs/messages.md` §3.6, §3.19).
 */
export const SVT_WP_AGENT_NEXT_SETUP_TEXT = {
    badId: (key: string) => `${key} must be an integer, or null`,
    badOrientation: 'orientation must be a text (North, East, South or West), or null',
    orientationRequired: 'orientation is required with a wafer: North, East, South or West',
} as const
