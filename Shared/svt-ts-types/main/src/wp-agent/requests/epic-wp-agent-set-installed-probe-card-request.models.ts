/**
 * Body of `PUT /api/wp-agent/machines/:wpMachineName/installed-probe-card`: `SetInstalledProbeCard`. Both keys are
 * required; the sender needs the open session of the machine and the role `Expert` or higher (the agent checks them).
 */
export type EpicWpAgentSetInstalledProbeCardRequest = {
    /** The probe card that is installed now; `null` removes it. */
    probeCardId: number | null
    /** Enum value of `waferMapOrientation`, or `null` (the agent checks the value). */
    orientation: string | null
}
