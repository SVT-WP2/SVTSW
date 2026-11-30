import { EpicWpAgentRequirement, EpicWpAgentState, EpicWpAgentStateRequirement } from 'svt-ts-types'


/** The state document without the keys of an event (`seq`, `sentAt`): what the service keeps between events. */
export type SvtWpAgentNextStateBody = Omit<EpicWpAgentState, 'seq' | 'sentAt'>

/**
 * A change of the state: the keys that change, each with its whole new value. `wpMachineName` and `agent` are fixed for
 * a run, `unmet` follows from the rest, and `seq` and `sentAt` belong to the events.
 */
export type SvtWpAgentNextStateChange = Partial<Omit<SvtWpAgentNextStateBody, 'wpMachineName' | 'agent' | 'unmet'>>

/**
 * The requirements that are not met for anybody now, in the order of the contract: `toolRunning` while the tool does
 * not run, `connected` while it is not connected, `idle` while a command runs, `waferLoaded` while no wafer with a load
 * record is on the machine record (also while the DB was never read), `aligned` while the current load has no alignment.
 */
export function unmetOf(body: SvtWpAgentNextStateBody): EpicWpAgentStateRequirement[] {
    const unmet: EpicWpAgentStateRequirement[] = []
    if (!body.tool.running) {
        unmet.push(EpicWpAgentRequirement.ToolRunning)
    }
    if (!body.connection.connected) {
        unmet.push(EpicWpAgentRequirement.Connected)
    }
    if (body.operation !== null) {
        unmet.push(EpicWpAgentRequirement.Idle)
    }
    if (body.setup?.wafer?.loadId === null || body.setup?.wafer?.loadId === undefined) {
        unmet.push(EpicWpAgentRequirement.WaferLoaded)
    }
    if (body.alignment === null) {
        unmet.push(EpicWpAgentRequirement.Aligned)
    }
    return unmet
}

/** The whole document, its keys in the order of the contract. */
export function composeState(body: SvtWpAgentNextStateBody, seq: number, sentAt: string): EpicWpAgentState {
    return {
        wpMachineName: body.wpMachineName,
        seq,
        sentAt,
        agent: body.agent,
        db: body.db,
        machine: body.machine,
        oldAgent: body.oldAgent,
        tool: body.tool,
        connection: body.connection,
        session: body.session,
        operation: body.operation,
        lastResult: body.lastResult,
        setup: body.setup,
        alignment: body.alignment,
        facts: body.facts,
        unmet: body.unmet,
        hints: body.hints,
    }
}

/** True when two JSON values are equal: the same keys with equal values, the same items in the same order. */
export function isSameJson(a: unknown, b: unknown): boolean {
    if (a === b) {
        return true
    }
    if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) {
        return false
    }
    if (Array.isArray(a) && Array.isArray(b)) {
        return a.length === b.length && a.every((item, index) => isSameJson(item, b[index]))
    }
    const left = a as Record<string, unknown>
    const right = b as Record<string, unknown>
    const keys = Object.keys(left)
    return keys.length === Object.keys(right).length
        && keys.every((key) => Object.prototype.hasOwnProperty.call(right, key) && isSameJson(left[key], right[key]))
}
