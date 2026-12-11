import { EpicWpAgentFunction } from '../rules'


/**
 * The body of every route of a function, `POST /api/wp-agent/machines/:wpMachineName/functions/<route>` (#463): the
 * BFF sends the function as its own message (`EPIC_WP_AGENT_FUNCTION_ROUTES`). No `sessionId`: the page is a manual
 * client (#459).
 */
export type EpicWpAgentFunctionRequest = {
    /**
     * Names this one request in the reply and in `operation` and `lastResult` of the state; never used twice (one store
     * with the commands). 1 to 64 characters of `A-Z a-z 0-9 . _ -` ({@link EPIC_WP_AGENT_REQUEST_ID_PATTERN}); a UUID
     * fits. Without it the BFF makes a UUID. The answer gives it back, also when the function is still running (`202`).
     */
    requestId?: string
}

/** The body of `POST .../functions/connect` (`Connect`). */
export type EpicWpAgentConnectRequest = EpicWpAgentFunctionRequest & {
    /** Connect again also when connected (a restarted machine); `false` when absent. */
    force?: boolean
}

/** The body of `POST .../functions/align-loaded-wafer` (`AlignLoadedWafer`, the role `Expert`; the agent checks it). */
export type EpicWpAgentAlignLoadedWaferRequest = EpicWpAgentFunctionRequest & {
    /** The id of a WP project of this machine, for the wafer type and the orientation of the loaded wafer. */
    wpProjectId: number
}

/**
 * The body of `POST .../functions/move-to-die` (`MoveToDie`, the role `Expert`): `col` and `row` (integers), or a
 * `label`, never both. The BFF checks the types only; the agent checks the rest (`MoveToDie takes col and row, or a
 * label`).
 */
export type EpicWpAgentMoveToDieRequest = EpicWpAgentFunctionRequest & {
    col?: number
    row?: number
    /** The label of a die on the map of the project of the alignment. */
    label?: string
}

/** The body of each function's route. */
export type EpicWpAgentFunctionRequests = {
    [EpicWpAgentFunction.Connect]: EpicWpAgentConnectRequest
    [EpicWpAgentFunction.Disconnect]: EpicWpAgentFunctionRequest
    [EpicWpAgentFunction.MoveChuckToSeparation]: EpicWpAgentFunctionRequest
    [EpicWpAgentFunction.MoveChuckToOffAxis]: EpicWpAgentFunctionRequest
    [EpicWpAgentFunction.MoveChuckToSafePosition]: EpicWpAgentFunctionRequest
    [EpicWpAgentFunction.AlignLoadedWafer]: EpicWpAgentAlignLoadedWaferRequest
    [EpicWpAgentFunction.MoveChuckToProbingArea]: EpicWpAgentFunctionRequest
    [EpicWpAgentFunction.MoveToDie]: EpicWpAgentMoveToDieRequest
    [EpicWpAgentFunction.Contact]: EpicWpAgentFunctionRequest
}

/** The body of the route of the function `TFunction`. */
export type EpicWpAgentFunctionRequestOf<TFunction extends EpicWpAgentFunction> = EpicWpAgentFunctionRequests[TFunction]
