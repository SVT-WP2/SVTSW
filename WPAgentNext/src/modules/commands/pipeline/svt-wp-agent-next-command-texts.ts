import { EpicWpAgentReplyStatus } from 'svt-ts-types'


/**
 * The texts of `ExecuteCommand` and of its checks (#430; the user, the role and the session: #432; the setup and the
 * alignment: #433; `sessionId` and exclusive sessions: #459; the texts that name a function: #464), word for word as the
 * tickets give them where they do; the mock agent (#441) has the same ones. Every refusal says what to do next.
 */
export const SVT_WP_AGENT_NEXT_COMMAND_TEXT = {
    // The data of the request (400)
    badCommand: 'command must be the name of a command: a text that is not empty',
    badParams: 'params must be an object',
    badRequestId: 'requestId must be 1 to 64 characters, each one of A-Z, a-z, 0-9, ".", "_" or "-" (a UUID fits)',
    badSessionId: 'sessionId must be a positive integer: the id of the session that OpenSession gave',
    unknownParam: (name: string, command: string) => `Unknown parameter '${name}' for ${command}`,
    wrongType: (name: string, type: string) => `Invalid type for '${name}': expected ${type}`,
    fromRecord: (parameter: string) => `${parameter} comes from the machine record: do not send it`,
    // Before the checks
    takenBefore: (id: string) => `The request ${id} was taken before`,
    unknownCommand: (name: string) => `Unknown command: ${name}`,
    listNotKnown: 'The command list of the tool is not known yet',
    // The checks (`requires`)
    needsUser: (type: string) => `${type} needs a user: send the header svt_userId`,
    badHeader: 'The header svt_userId must be a positive integer',
    unknownUser: (id: number) => `Unknown user: ${id}`,
    userNotChecked: (id: number) => `The DB agent does not answer: the user ${id} cannot be checked`,
    switchedOff: (id: number) => `User ${id} is switched off`,
    needsRole: (what: string, level: string, id: number, role: string) =>
        `${what} needs the role ${level}; user ${id} has the role ${role}: ask a user with the role ${level} or higher`,
    needsSession: (what: string) => `${what} needs a session: take control first (OpenSession)`,
    heldBy: (name: string, process: string, since: string) => `The machine is held by ${name} (${process}) since ${since}`,
    notOpenSession: (id: number, name: string, process: string, since: string) =>
        `Session ${id} is not the open session: the machine is held by ${name} (${process}) since ${since}`,
    needsSessionId: (name: string, process: string, since: string) =>
        `The machine is held by ${name} (${process}) since ${since}: a request for that session carries its sessionId. To work by hand, `
        + 'take it over (TakeOverSession)',
    toolNotRunning: 'The tool is not running',
    toolNotRunningSince: (exit: string, at: string) => `The tool is not running (it ended: ${exit} at ${at}): wait until it runs again`,
    running: (what: string, since: string) => `${what} is running since ${since}: wait for it to end`,
    noRecord: (name: string) => `The DB has no WP machine named ${name}`,
    dbDoesNotAnswer: (reason: string) => `The DB agent does not answer: ${reason}`,
    noAddress: (name: string) => `The record of ${name} has no address`,
    // The texts of `connected` and `aligned` name the function, not a raw command (#464; the owner's decision of 2026-12-11).
    notConnected: 'Not connected to the machine: connect first (Connect)',
    noWafer: (name: string) => `No wafer is recorded as loaded on ${name}: record it first (SetLoadedWafer)`,
    noLoadRecord: (name: string) => `The loaded wafer of ${name} has no load record: record it again (SetLoadedWafer)`,
    setupUnknown: (name: string) => `The setup of ${name} is not known: the DB agent does not answer`,
    notAligned: 'The loaded wafer is not aligned: align it first (AlignLoadedWafer)',
    // The run
    notActive: (name: string) => `This agent instance does not serve ${name} at this moment: send the command again in a few seconds`,
    machineDoesNotAnswer: (since: string) => `The machine does not answer (a read waits since ${since}): wait, or send RestartTool`,
    // `GetState`, not `ShowStatus`: every role may read the state, and a raw command needs `Expert` (#464 review).
    toolEnded: (command: string) =>
        `The tool ended during ${command}: the machine may have carried it out. Read the state (GetState) before you send it again.`,
    toolRestarted: (command: string) =>
        `The tool was restarted during ${command}: the machine may have carried it out. Read the state (GetState) before you send it `
        + 'again.',
    unexpected: (type: string) => `Unexpected error while processing ${type}`,
    // RestartTool
    restarted: 'The tool was restarted',
    notReadyAfterRestart: (seconds: number) =>
        `The tool did not start again within ${seconds} s: the agent keeps starting it, and its log says why`,
    agentStops: 'The agent stops: the tool is not started again',
    remoteMode: 'SENTIO may be left in remote mode: connect again, or give it back on its own screen.',
    // The warnings of OpenProject and InitProbing (A13), and of the alignment record (A12)
    notChecked: (reason: string) => `The orientation was not checked: ${reason}`,
    waferOrientationNotRecorded: 'the wafer orientation is not recorded',
    probeCardOrientationNotRecorded: 'the probe card orientation is not recorded',
    noOrientationInName: 'the project name names no orientation',
    alignmentNotRecorded: (reason: string) => `The alignment was not recorded: ${reason.replace(/\.+$/, '')}.`,
    notAlignedAfterAll: 'The wafer counts as not aligned: run the alignment again.',
    noProjectReported: 'The alignment was not recorded: SENTIO did not report the open project. Align the wafer again (AlignLoadedWafer).',
    // The state
    noAnswerSince: (since: string) => `The machine does not answer since ${since}`,
} as const

/**
 * The status of a code of the tool's `Error` reply (the plan's table of statuses): the five codes of the tool pass
 * through; any other code is `UnexpectedError` (500).
 */
export function svtWpAgentNextStatusOfToolCode(code: number): EpicWpAgentReplyStatus {
    switch (code) {
        case 400:
            return EpicWpAgentReplyStatus.BadRequest
        case 404:
            return EpicWpAgentReplyStatus.NotFound
        case 409:
            return EpicWpAgentReplyStatus.Conflict
        case 503:
            return EpicWpAgentReplyStatus.Unavailable
        default:
            return EpicWpAgentReplyStatus.UnexpectedError
    }
}
