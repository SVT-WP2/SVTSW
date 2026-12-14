import { EpicSupervisorStateReceived, EpicTestProcessingSetupState } from 'svt-ts-types'


/**
 * What the one stream of the agents of all test setups (`GET /api/test-processing/events`, Server-Sent Events of the
 * BFF, #477) gives a page, through `EpicTestProcessingEventsClient.connect`: also the state of the Supervisor (the named
 * event `supervisor`, #488), so that a page holds one stream (D18 of #471).
 */
export namespace EpicTestProcessingEvents {

    /**
     * `open`: the stream is open. `down`: it is not (a break, the BFF away, a `401`), until the next `open`. `paused`: the
     * tab is hidden, and the stream is closed until it is shown again (then `open`): a browser has 6 connections per
     * host over HTTP/1.1, and a stream holds one for as long as it is open.
     */
    export type StreamStatus = 'open' | 'down' | 'paused'

    /**
     * A change of the stream, the state of the agent of one test setup (the data of an event without a type), or what the
     * BFF knows of the Supervisor (the data of an event `supervisor`, `EPIC_SUPERVISOR_EVENT`).
     */
    export type Event =
        | { kind: 'status'; status: StreamStatus }
        | { kind: 'state'; setupState: EpicTestProcessingSetupState }
        | { kind: 'supervisor'; received: EpicSupervisorStateReceived }

    /** After the `EventSource` gave up (its state is closed: an answer that is not a stream), a new one after this long. */
    export const REOPEN_DELAY_MS = 5000

    /**
     * A stream that gave no event for this long counts as dead, and is opened again: twice the keep-alive of the BFF
     * (a `ping` every 15 s, also while no agent runs), six times the period of the states of an agent and of the
     * Supervisor (5 s). Every event counts: a state, a `ping`, an event `supervisor`.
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
        /** For the events with a type: the keep-alive of the BFF (`ping`) and the state of the Supervisor (`supervisor`). */
        addEventListener(type: string, listener: (event: { data: unknown }) => void): void
        removeEventListener(type: string, listener: (event: { data: unknown }) => void): void
        close(): void
    }

    /** Makes the `EventSource` of a URL: the browser's, or a fake in a spec. */
    export type SourceFactory = (url: string) => Source

    /** Whether the tab is hidden, and its changes: the browser's document, or a fake in a spec. */
    export type PageVisibility = {
        isHidden(): boolean
        /** Calls `listener` at every change; the result removes it. */
        listen(listener: () => void): () => void
    }

    /**
     * The data of a state event as the BFF writes it: the JSON of an `EpicTestProcessingSetupState`. `null` for data that
     * is not one (no JSON, no object, no `testSetupId` that is a whole number above 0, `online` not a boolean, `state` not
     * an object or `null`): such an event is dropped.
     */
    export function parseSetupState(data: unknown): EpicTestProcessingSetupState | null {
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
        if (!value || typeof value !== 'object') {
            return null
        }
        const { testSetupId, online, state } = value as { testSetupId?: unknown; online?: unknown; state?: unknown }
        if (typeof testSetupId !== 'number' || !Number.isInteger(testSetupId) || testSetupId < 1) {
            return null
        }
        if (typeof online !== 'boolean' || state === undefined || (state !== null && typeof state !== 'object')) {
            return null
        }
        return value as EpicTestProcessingSetupState
    }

    /**
     * The data of an event `supervisor` as the BFF writes it: the JSON of an `EpicSupervisorStateReceived`. `null` for data
     * that is not one (no JSON, no object, `online` not a boolean, `receivedAt` not a text or `null`, `state` not an object
     * or `null`): such an event is dropped. The rest of the state is the Supervisor's, passed on as it came.
     */
    export function parseSupervisorState(data: unknown): EpicSupervisorStateReceived | null {
        const value = parseObject(data)
        if (!value) {
            return null
        }
        const { online, receivedAt, state } = value as { online?: unknown; receivedAt?: unknown; state?: unknown }
        if (typeof online !== 'boolean' || (receivedAt !== null && typeof receivedAt !== 'string')) {
            return null
        }
        if (state === undefined || (state !== null && typeof state !== 'object')) {
            return null
        }
        return value as EpicSupervisorStateReceived
    }

    /** The object of a JSON text; `null` for anything else. */
    function parseObject(data: unknown): object | null {
        if (typeof data !== 'string' || !data) {
            return null
        }
        try {
            const value: unknown = JSON.parse(data)
            return value && typeof value === 'object' ? value : null
        }
        catch {
            return null
        }
    }

}
