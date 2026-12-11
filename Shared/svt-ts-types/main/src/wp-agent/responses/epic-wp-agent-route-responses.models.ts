import { EpicWpAgentCommand } from './epic-wp-agent-command.models'
import { EpicWpAgentStateAlignment, EpicWpAgentStateSession, EpicWpAgentStateSetup } from './epic-wp-agent-state.models'


/** The answer of `GET /api/wp-agent/machines/:wpMachineName/commands` (`GetCommands`). */
export type EpicWpAgentCommandList = {
    /** The version of the tool whose `describe` made the list, or `null` while it has not worked. */
    toolVersion: string | null
    commands: EpicWpAgentCommand[]
}

/** `POST .../commands` when the agent replied within 20 s (`200`). */
export type EpicWpAgentExecuteCommandDone = {
    requestId: string
    pending: false
    command: string
    /** The `data` of the tool's reply (with its `facts`), or the agent's own for its command `RestartTool`. */
    result: Record<string, unknown>
    /** Empty when there are none. */
    warnings: string[]
}

/**
 * `POST .../commands` when the agent did not reply within 20 s (`202`): the command may still run. Its result arrives
 * in `lastResult` of the state, with the same `requestId` and its warnings.
 */
export type EpicWpAgentExecuteCommandPending = {
    requestId: string
    pending: true
}

/** The answer of `POST .../commands` (`ExecuteCommand`): `pending` tells the two apart. */
export type EpicWpAgentExecuteCommandResponse = EpicWpAgentExecuteCommandDone | EpicWpAgentExecuteCommandPending

/** `POST .../functions/<route>` when the agent replied within 20 s (`200`): the reply of the function (#463). */
export type EpicWpAgentFunctionDone = {
    requestId: string
    pending: false
    /** The `data` of the tool's reply (with its `facts`). */
    result: Record<string, unknown>
    /** Empty when there are none. */
    warnings: string[]
}

/**
 * The answer of a route of a function (#463), as `POST .../commands` answers: `200` with the reply, or `202` when the
 * agent did not reply within 20 s (the function may still run; its result arrives in `lastResult` of the state with the
 * same `requestId`). `pending` tells the two apart.
 */
export type EpicWpAgentFunctionResponse = EpicWpAgentFunctionDone | EpicWpAgentExecuteCommandPending

/** The answer of `POST .../session` (`OpenSession`, `TakeOverSession`) and `DELETE .../session` (`CloseSession`). */
export type EpicWpAgentSessionResponse = {
    /** The open session; after `DELETE`, the session as it was closed. */
    session: EpicWpAgentStateSession
}

/** The answer of `PUT .../loaded-wafer` (`SetLoadedWafer`). */
export type EpicWpAgentSetLoadedWaferResponse = {
    setup: EpicWpAgentStateSetup
    /** A new load leaves the alignment behind: `null` after a new load or an unload. */
    alignment: EpicWpAgentStateAlignment | null
}

/** The answer of `PUT .../installed-probe-card` (`SetInstalledProbeCard`). */
export type EpicWpAgentSetInstalledProbeCardResponse = {
    setup: EpicWpAgentStateSetup
}
