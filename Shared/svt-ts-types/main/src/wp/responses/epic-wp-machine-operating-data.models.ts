import { EpicWpAgentSession } from './epic-wp-agent-session.models'
import { EpicWpAgentWaferAlignment } from './epic-wp-agent-wafer-alignment.models'
import { EpicWpMachine } from './epic-wp-machine.models'


/** What the WP agent keeps of a wafer probe machine in the DB, read together in one snapshot. */
export type EpicWpMachineOperatingData = {
    machine: EpicWpMachine
    /**
     * The current load of the machine (`WaferLoadedInMachine.id`): the newest load row of the machine, when it is a
     * `Loaded` row of the wafer on the machine record. `null` when no wafer is loaded, or the history does not fit.
     */
    loadedWaferLoadId: number | null
    /** The open session of the machine, or `null`. */
    session: EpicWpAgentSession | null
    /** The newest alignment of the current load, or `null`. */
    alignment: EpicWpAgentWaferAlignment | null
}
