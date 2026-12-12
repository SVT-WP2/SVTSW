/**
 * The texts of the refusals of the access service, word for word those of the checks `user` and `role` of WPAgentNext
 * (`svt-wp-agent-next-command-texts.ts`), so that a client shows the same text for the same refusal. Every refusal says
 * what to do next.
 */
export const SVT_TEST_PROCESSING_AGENT_ACCESS_TEXT = {
    needsUser: (type: string) => `${type} needs a user: send the header svt_userId`,
    badHeader: 'The header svt_userId must be a positive integer',
    unknownUser: (id: number) => `Unknown user: ${id}`,
    userNotChecked: (id: number) => `The DB agent does not answer: the user ${id} cannot be checked`,
    switchedOff: (id: number) => `User ${id} is switched off`,
    needsRole: (type: string, level: string, id: number, role: string) =>
        `${type} needs the role ${level}; user ${id} has the role ${role}: ask a user with the role ${level} or higher`,
} as const
