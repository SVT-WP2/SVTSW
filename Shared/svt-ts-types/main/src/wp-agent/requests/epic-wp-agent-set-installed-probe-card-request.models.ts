/**
 * Body of `PUT /api/wp-agent/machines/:wpMachineName/installed-probe-card`: `SetInstalledProbeCard`. Both keys are
 * required; the sender needs the open session of the machine and the role `User` or higher (the agent checks them; `User`
 * since #464: a `User` loads and unloads the probe card).
 */
export type EpicWpAgentSetInstalledProbeCardRequest = {
    /** The probe card that is installed now; `null` removes it. */
    probeCardId: number | null
    /** Enum value of `waferMapOrientation`, or `null` (the agent checks the value). */
    orientation: string | null
}
