import { EpicTestProcessingState } from 'svt-ts-types'


/** The state document without the keys of an event (`seq`, `sentAt`): what the service keeps between events. */
export type SvtTestProcessingAgentStateBody = Omit<EpicTestProcessingState, 'seq' | 'sentAt'>

/**
 * A change of the state: the keys that change, each with its whole new value. `testSetupId` and `agent` are fixed for a
 * run, and `seq` and `sentAt` belong to the events.
 */
export type SvtTestProcessingAgentStateChange = Partial<Omit<SvtTestProcessingAgentStateBody, 'testSetupId' | 'agent'>>

/** The whole document, its keys in the order of the contract. */
export function composeState(body: SvtTestProcessingAgentStateBody, seq: number, sentAt: string): EpicTestProcessingState {
    return {
        testSetupId: body.testSetupId,
        seq,
        sentAt,
        agent: body.agent,
        db: body.db,
        setup: body.setup,
        tools: body.tools,
        current: body.current,
        last: body.last,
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
