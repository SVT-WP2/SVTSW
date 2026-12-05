import { EpicWpMachineUpdateInstalledProbeCardRequest } from 'svt-ts-types'


/**
 * Payload of the `UpdateWpMachineInstalledProbeCard` Kafka message — the HTTP request body plus the machine it
 * targets, and the session of the WP agent that the write belongs to.
 */
export type EpicWpMachineUpdateInstalledProbeCard = EpicWpMachineUpdateInstalledProbeCardRequest & {
    wpMachineId: number
    /**
     * The open session of the machine. While a session holds the machine, the write must carry its id; without an
     * open session, it must carry none. `null` is the same as absent.
     */
    sessionId?: number | null
}
