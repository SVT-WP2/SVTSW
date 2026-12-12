import { randomBytes } from 'node:crypto'


/**
 * The topic of the heartbeats of the old WPAgent (`WPAgent/services/WPHeartbeat.py`, `svt.wp-agent.kafka.yaml`): every
 * listener of the old agent sends `{ timestamp, status, waferAgentName, wpMachineId, proberConnected, proberInitialized,
 * appVersion }` on it every 2 s. The old agent creates it; the new agent never does.
 */
export const SVT_WP_AGENT_NEXT_OLD_AGENT_TOPIC = 'svt.wp-agent.heartbeat'

/** An old listener counts as running while its last heartbeat is less than this old (`oldAgent.active`). */
export const SVT_WP_AGENT_NEXT_OLD_AGENT_ACTIVE_MS = 10_000

/**
 * How long the consumer of heartbeats must have been in its group before "no heartbeat seen" means "no old listener":
 * a new consumer needs a few seconds to join, and the heartbeats come every 2 s.
 */
export const SVT_WP_AGENT_NEXT_OLD_AGENT_LISTEN_MS = 6000

/** How often the agent looks for the topic of the heartbeats while the broker has not got it. */
export const SVT_WP_AGENT_NEXT_OLD_AGENT_TOPIC_CHECK_MS = 30_000

/** The texts of the check `noOldAgent` (#431); the mock agent has the first one too. */
export const SVT_WP_AGENT_NEXT_OLD_AGENT_TEXT = {
    running: (name: string, seconds: number) => `An old WPAgent listener runs for ${name} (heartbeat ${seconds} s ago): stop it first`,
    cannotTellYet: (seconds: number) => `The agent cannot tell yet whether an old WPAgent runs: try again in ${seconds} s`,
} as const

/**
 * `svt-wp-agent-next.<machine name in lower case>.old-agent.<8 random hex characters>`: the group of a consumer of
 * heartbeats, new for each consumer. It never commits, so the broker forgets it when the consumer ends.
 */
export function svtWpAgentNextOldAgentGroupId(machineName: string): string {
    return `svt-wp-agent-next.${machineName.toLowerCase()}.old-agent.${randomBytes(4).toString('hex')}`
}

/** What the agent reads of a heartbeat of the old WPAgent. */
export type SvtWpAgentNextOldAgentHeartbeat = {
    waferAgentName: unknown
    wpMachineId: unknown
}

/** The heartbeat in the value of a record, or `null` for a record that cannot be read (not JSON, not an object). */
export function readSvtWpAgentNextOldAgentHeartbeat(value: Buffer | null): SvtWpAgentNextOldAgentHeartbeat | null {
    if (!value) {
        return null
    }
    let parsed: unknown
    try {
        parsed = JSON.parse(value.toString('utf8'))
    }
    catch {
        return null
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        return null
    }
    const record = parsed as Record<string, unknown>
    return { waferAgentName: record['waferAgentName'], wpMachineId: record['wpMachineId'] }
}

/**
 * True when a heartbeat is for this machine: its `wpMachineId` is the id of the machine's record (`machine.id` of the
 * state, while the DB was read), or its `waferAgentName`, trimmed and compared without case, is the machine name or the
 * machine name followed by `_DEV` (the old agent's name on the dev broker, `WPAgent/utilities/WPMachineName.py`).
 */
export function svtWpAgentNextIsHeartbeatOf(
    heartbeat: SvtWpAgentNextOldAgentHeartbeat,
    machineName: string,
    machineId: number | null,
): boolean {
    if (machineId !== null && heartbeat.wpMachineId === machineId) {
        return true
    }
    if (typeof heartbeat.waferAgentName !== 'string') {
        return false
    }
    const theirs = heartbeat.waferAgentName.trim().toLowerCase()
    const own = machineName.trim().toLowerCase()
    return theirs === own || theirs === `${own}_dev`
}
