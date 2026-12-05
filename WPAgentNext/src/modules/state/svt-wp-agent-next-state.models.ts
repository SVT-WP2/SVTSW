import { EpicWpAgentRequirement, EpicWpAgentState, EpicWpAgentStateConnection, EpicWpAgentStateRequirement } from 'svt-ts-types'

import { svtWpAgentNextStateHints } from '../commands'


/** The state document without the keys of an event (`seq`, `sentAt`): what the service keeps between events. */
export type SvtWpAgentNextStateBody = Omit<EpicWpAgentState, 'seq' | 'sentAt'>

/**
 * A change of the state: the keys that change, each with its whole new value. `wpMachineName` and `agent` are fixed for
 * a run, `unmet` and `hints` follow from the rest (and so does `connection.addressChanged`), and `seq` and `sentAt`
 * belong to the events.
 */
export type SvtWpAgentNextStateChange = Partial<Omit<SvtWpAgentNextStateBody, 'wpMachineName' | 'agent' | 'unmet' | 'hints'>>

/**
 * The requirements that are not met for anybody now, in the order of the contract: `toolRunning` while the tool does
 * not run, `connected` while it is not connected, `idle` while a command runs or the operation slot is held (`slotHeld`:
 * also during the checks after `idle`, and while a session or setup message writes), `waferLoaded` while no wafer with a
 * load record is on the machine record (also while the DB was never read), `aligned` while the current load has no
 * alignment.
 */
export function unmetOf(body: SvtWpAgentNextStateBody, slotHeld = false): EpicWpAgentStateRequirement[] {
    const unmet: EpicWpAgentStateRequirement[] = []
    if (!body.tool.running) {
        unmet.push(EpicWpAgentRequirement.ToolRunning)
    }
    if (!body.connection.connected) {
        unmet.push(EpicWpAgentRequirement.Connected)
    }
    if (body.operation !== null || slotHeld) {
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

/**
 * `connection.addressChanged` (#430, A3): the agent is connected, and the record of the machine (as the last read of the
 * DB gave it) has another address (trimmed) or port than the connection. False without a record: there is nothing to
 * connect to. The agent does nothing else about it: a person connects again.
 */
export function addressChangedOf(body: Pick<SvtWpAgentNextStateBody, 'machine' | 'connection'>): boolean {
    const { machine, connection } = body
    return connection.connected && machine !== null
        && (machine.address.trim() !== connection.address || machine.port !== connection.port)
}

/** The parts of the document that follow from the rest: `unmet`, `hints` and `connection.addressChanged`. */
export function withDerived(body: SvtWpAgentNextStateBody, slotHeld = false): SvtWpAgentNextStateBody {
    const addressChanged = addressChangedOf(body)
    const connection: EpicWpAgentStateConnection = body.connection.addressChanged === addressChanged
        ? body.connection
        : { ...body.connection, addressChanged }
    const next = { ...body, connection }
    next.unmet = unmetOf(next, slotHeld)
    next.hints = svtWpAgentNextStateHints(next.facts, next.connection.connected)
    return next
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
