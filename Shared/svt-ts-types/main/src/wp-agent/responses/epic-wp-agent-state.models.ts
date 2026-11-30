import { EpicDateTimeString } from '../../common'
import { EpicWpAgentHint, EpicWpAgentReplyStatus, EpicWpAgentStateRequirement } from '../enums'


/**
 * The state document of one WP agent (WPAgentNext): the answer to `GetState` and the body of every state event on
 * `svt.wp-agent-next.state`. Every key is always present; a part that the agent does not know yet is `null` or its
 * empty value. The names of the parts start with `EpicWpAgentState` so that they are not mixed up with the DB rows of
 * the same things (`EpicWpAgentSession`, `EpicWpAgentWaferAlignment`). Times are ISO 8601 date-times in UTC.
 * `Documentation/Kafka/svt.wp-agent-next.kafka.yaml` is the authority.
 */
export type EpicWpAgentState = {
    /** The `WaferProbeMachine.name` that this agent serves, as its configuration says it. */
    wpMachineName: string
    /** Grows by one with every state event of this run of the agent; `GetState` gives the current value. */
    seq: number
    /** When this document left the agent: the time of the event, or of the reply of `GetState`. */
    sentAt: EpicDateTimeString
    agent: EpicWpAgentStateAgent
    db: EpicWpAgentStateDb
    /** The record of the machine in the DB now; `null` when the DB has no record with this name, or was never read. */
    machine: EpicWpAgentStateMachine | null
    oldAgent: EpicWpAgentStateOldAgent
    tool: EpicWpAgentStateTool
    connection: EpicWpAgentStateConnection
    /** The open session that holds the machine, or `null`. */
    session: EpicWpAgentStateSession | null
    /** The command that runs now, or `null`. */
    operation: EpicWpAgentStateOperation | null
    /** The result of the last command of this run, or `null`. */
    lastResult: EpicWpAgentStateLastResult | null
    /** The loaded wafer and the installed probe card of the machine record; `null` while the DB was never read. */
    setup: EpicWpAgentStateSetup | null
    /** The alignment recorded for the current load of the wafer, or `null`. */
    alignment: EpicWpAgentStateAlignment | null
    /** The last copy of the machine facts that the tool read, or `null` when they were never read. For showing only. */
    facts: EpicWpAgentStateFacts | null
    /** The requirements that are not met for anybody now. */
    unmet: EpicWpAgentStateRequirement[]
    /** What the copy of the facts says about the hints: never a refusal of the agent. */
    hints: EpicWpAgentHint[]
}

export type EpicWpAgentStateAgent = {
    version: string
    startedAt: EpicDateTimeString
    /** The machine is simulated: the tool runs on its simulator (`SVT_WP_AGENT_NEXT_TOOL_MOCK`), or this is the mock agent. */
    mock: boolean
}

export type EpicWpAgentStateDb = {
    /** The last read of the DB agent was answered: with the record, or with "no such record". */
    ok: boolean
    /** Why the last read failed; `null` after a read that was answered. */
    lastError: string | null
    /** The time of the last read, or `null` before the first one. */
    checkedAt: EpicDateTimeString | null
}

/** The record of the machine as the DB has it now. The address is read again before every connect. */
export type EpicWpAgentStateMachine = {
    id: number
    /** `hostName` of the record. */
    address: string
    /** `connectionPort` of the record. */
    port: number
}

export type EpicWpAgentStateOldAgent = {
    /** A listener of the old WPAgent for this machine sent a heartbeat in the last 10 s. */
    active: boolean
    /** The time of its last heartbeat, or `null`. */
    seenAt: EpicDateTimeString | null
}

export type EpicWpAgentStateTool = {
    /** The tool process runs and has sent `ready`. */
    running: boolean
    /** The version that the tool gave in `ready`, or `null`. */
    version: string | null
    startedAt: EpicDateTimeString | null
    /** How often the tool was started again in this run of the agent. */
    restarts: number
    /** How the tool process ended the last time, or `null` while it never ended. */
    lastExit: EpicWpAgentStateToolExit | null
}

export type EpicWpAgentStateToolExit = {
    code: number | null
    signal: string | null
    at: EpicDateTimeString
}

export type EpicWpAgentStateConnection = {
    /** The tool is connected to the machine. */
    connected: boolean
    /** What the tool is connected to; `null` while not connected. */
    address: string | null
    port: number | null
    since: EpicDateTimeString | null
    /** The record of the machine says another address or port than the connection: connect again to use it. */
    addressChanged: boolean
    /** Why the connection ended or could not be made, or `null`. */
    lastError: string | null
}

export type EpicWpAgentStateSession = {
    id: number
    /** The owner. */
    userId: number
    /** The name of the owner, or `null` while the agent has not read it. */
    userName: string | null
    /** What the owner runs, for example `Manual`. */
    process: string
    openedAt: EpicDateTimeString
}

export type EpicWpAgentStateOperation = {
    requestId: string
    command: string
    /** The sender (`svt_userId`), or `null` for a request without the header. */
    userId: number | null
    startedAt: EpicDateTimeString
    /** The last progress event of the tool for this command, or `null`. */
    progress: EpicWpAgentStateOperationProgress | null
}

export type EpicWpAgentStateOperationProgress = {
    step: number
    of: number
    /** What the step does, or `null` when the tool did not say. */
    what: string | null
}

export type EpicWpAgentStateLastResult = {
    requestId: string
    command: string
    /** The sender (`svt_userId`), or `null` for a request without the header. */
    userId: number | null
    status: EpicWpAgentReplyStatus
    code: number
    message: string
    warnings: string[]
    finishedAt: EpicDateTimeString
}

export type EpicWpAgentStateSetup = {
    /** The loaded wafer, or `null` when nothing is loaded. */
    wafer: EpicWpAgentStateSetupWafer | null
    /** The installed probe card, or `null` when none is installed. */
    probeCard: EpicWpAgentStateSetupProbeCard | null
}

export type EpicWpAgentStateSetupWafer = {
    id: number
    /** Enum value of `waferMapOrientation`. */
    orientation: string | null
    /** The current load (`WaferLoadedInMachine.id`); `null` for a wafer with no load record. */
    loadId: number | null
}

export type EpicWpAgentStateSetupProbeCard = {
    id: number
    /** Enum value of `waferMapOrientation`. */
    orientation: string | null
}

/** "Aligned" means: an alignment was recorded for this load. It does not say that SENTIO is aligned now. */
export type EpicWpAgentStateAlignment = {
    /** The load that the alignment was made for. */
    loadId: number
    alignedAt: EpicDateTimeString
    /** The project that was opened for the work. */
    projectName: string
    /** The project that the wafer was aligned with. */
    alignmentProject: string
    die: EpicWpAgentStateDie
    /** The user who recorded it, or `null`. */
    userId: number | null
}

export type EpicWpAgentStateDie = {
    col: number
    row: number
}

/**
 * The machine facts that the tool read after a command, as the tool gives them: a fact that was not read is `null`,
 * and its reason is in `errors`.
 */
export type EpicWpAgentStateFacts = {
    readAt: EpicDateTimeString
    /** The command after which they were read, for example `MoveChuckWide` or `ShowStatus`. */
    after: string
    x: number | null
    y: number | null
    z: number | null
    /** For example `In Contact`, `In Separation`. */
    chuckZPositionState: string | null
    currentWorkingArea: string | null
    cameraMountPoint: string | null
    waferMapDiePosition: EpicWpAgentStateDiePosition | null
    dieIndex: number | null
    totalDiesNumber: number | null
    projectName: string | null
    errors: string[]
}

export type EpicWpAgentStateDiePosition = {
    colIndex: number
    rowIndex: number
}
