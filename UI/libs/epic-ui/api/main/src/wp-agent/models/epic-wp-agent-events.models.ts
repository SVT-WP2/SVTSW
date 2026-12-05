import { EpicWpAgentMachineState } from 'svt-ts-types'


/**
 * What the stream of the WP agent of one machine (`GET /api/wp-agent/machines/:wpMachineName/events`, Server-Sent
 * Events of the BFF) gives the page, through `EpicWpAgentEventsClient.connect`.
 */
export namespace EpicWpAgentEvents {

    /** `open`: the stream is open. `down`: it is not (a break, the BFF away, a `401`), until the next `open`. */
    export type StreamStatus = 'open' | 'down'

    /** A change of the stream, or one state of the machine (the data of an event without a type). */
    export type Event =
        | { kind: 'status'; status: StreamStatus }
        | { kind: 'state'; machineState: EpicWpAgentMachineState }

    /** After the `EventSource` gave up (its state is closed: an answer that is not a stream), a new one after this long. */
    export const REOPEN_DELAY_MS = 5000

    /**
     * A stream that gave no event for this long counts as dead, and is opened again: twice the keep-alive of the BFF
     * (a `ping` every 15 s, also while the agent is offline), six times the period of the agent's states (5 s).
     */
    export const SILENCE_MS = 30_000

    /** `EventSource.CLOSED`: the browser does not try again by itself. */
    export const EVENT_SOURCE_CLOSED = 2

    /** The part of an `EventSource` that the client uses, so that a spec can give a fake one. */
    export type Source = {
        readonly readyState: number
        onopen: ((event: unknown) => void) | null
        onmessage: ((event: { data: unknown }) => void) | null
        onerror: ((event: unknown) => void) | null
        /** For the events with a type: the keep-alive of the BFF (`ping`). */
        addEventListener(type: string, listener: (event: { data: unknown }) => void): void
        removeEventListener(type: string, listener: (event: { data: unknown }) => void): void
        close(): void
    }

    /** Makes the `EventSource` of a URL: the browser's, or a fake in a spec. */
    export type SourceFactory = (url: string) => Source

    /**
     * The data of a state event as the BFF writes it: the JSON of an `EpicWpAgentMachineState`. `null` for data that is
     * not one (no JSON, no object, `online` not a boolean): such an event is dropped.
     */
    export function parseMachineState(data: unknown): EpicWpAgentMachineState | null {
        if (typeof data !== 'string' || !data) {
            return null
        }
        let value: unknown
        try {
            value = JSON.parse(data)
        }
        catch {
            return null
        }
        if (!value || typeof value !== 'object' || typeof (value as { online?: unknown }).online !== 'boolean') {
            return null
        }
        const { state } = value as { state?: unknown }
        if (state !== null && typeof state !== 'object') {
            return null
        }
        return value as EpicWpAgentMachineState
    }

}
