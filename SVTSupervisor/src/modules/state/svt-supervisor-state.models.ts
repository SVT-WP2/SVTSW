import { EpicSupervisorState } from 'svt-ts-types'


/** The state document without the keys of an event (`seq`, `sentAt`): what the service keeps between events. */
export type SvtSupervisorStateBody = Omit<EpicSupervisorState, 'seq' | 'sentAt'>

/**
 * A change of the state: the keys that change, each with its whole new value. `supervisor` is fixed for a run, and `seq`
 * and `sentAt` belong to the events.
 */
export type SvtSupervisorStateChange = Partial<Omit<SvtSupervisorStateBody, 'supervisor'>>

/** The whole document, its keys in the order of the contract. */
export function composeState(body: SvtSupervisorStateBody, seq: number, sentAt: string): EpicSupervisorState {
    return {
        seq,
        sentAt,
        supervisor: body.supervisor,
        db: body.db,
        queue: body.queue,
        setups: body.setups,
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

/**
 * The document without the times whose change alone is no real change: `db.checkedAt`, `queue.readAt` and the
 * `agent.lastSeenAt` of each setup. The agents send a state every 5 s each: without this, each of them would make an
 * event of the Supervisor.
 */
export function withoutTimes(body: SvtSupervisorStateBody): SvtSupervisorStateBody {
    return {
        ...body,
        db: { ...body.db, checkedAt: null },
        queue: { ...body.queue, readAt: null },
        setups: body.setups.map((setup) => ({ ...setup, agent: { ...setup.agent, lastSeenAt: null } })),
    }
}
