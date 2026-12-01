/**
 * Body of `PUT /api/wp-agent/machines/:wpMachineName/loaded-wafer`: `SetLoadedWafer`. Both keys are required; the
 * sender needs the open session of the machine (the agent checks it).
 */
export type EpicWpAgentSetLoadedWaferRequest = {
    /** The wafer that is loaded now; `null` unloads. */
    waferId: number | null
    /** Enum value of `waferMapOrientation`; required with a wafer (the agent checks the value), `null` without one. */
    orientation: string | null
}
