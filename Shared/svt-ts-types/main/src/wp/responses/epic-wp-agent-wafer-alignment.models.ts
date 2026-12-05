/**
 * A successful alignment of the wafer of one load (table `WpAgentWaferAlignment` of the DB agent). A new load of the
 * machine leaves it behind. `alignedAt` is an ISO 8601 date-time in UTC.
 */
export type EpicWpAgentWaferAlignment = {
    id: number
    wpMachineId: number
    /** The load (`WaferLoadedInMachine.id`) that the alignment was made for. */
    waferLoadId: number
    /** The project that was opened for the work. */
    projectName: string
    /** The project that the wafer was aligned with. */
    alignmentProject: string
    alignDieCol: number
    alignDieRow: number
    alignedAt: string
    /** The user who recorded the alignment; `null` when the request had none. */
    alignedByUserId: number | null
}
