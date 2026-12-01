import { NgZone, provideZoneChangeDetection } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { EpicWpAgentMachineState } from 'svt-ts-types'

import { EpicWpAgentEvents } from '../models'

import { EPIC_WP_AGENT_EVENT_SOURCE_FACTORY, EpicWpAgentEventsClient } from './epic-wp-agent-events.api-client'


/** A fake `EventSource`: the spec opens it, sends messages, and breaks it. */
class FakeEventSource implements EpicWpAgentEvents.Source {

    readyState = 0
    closed = false
    onopen: ((event: unknown) => void) | null = null
    onmessage: ((event: { data: unknown }) => void) | null = null
    onerror: ((event: unknown) => void) | null = null
    /** The listeners of the events with a type, as `addEventListener` keeps them. */
    readonly listeners = new Map<string, Set<(event: { data: unknown }) => void>>()

    constructor(readonly url: string) {
    }

    addEventListener(type: string, listener: (event: { data: unknown }) => void): void {
        this.listeners.set(type, (this.listeners.get(type) ?? new Set()).add(listener))
    }

    removeEventListener(type: string, listener: (event: { data: unknown }) => void): void {
        this.listeners.get(type)?.delete(listener)
    }

    open(): void {
        this.readyState = 1
        this.onopen?.({})
    }

    message(data: unknown): void {
        this.onmessage?.({ data })
    }

    /** The keep-alive of the BFF: an event of the type `ping` with its time. */
    ping(): void {
        this.listeners.get('ping')?.forEach((listener) => listener({ data: JSON.stringify({ at: '2026-12-01T10:00:15.000Z' }) }))
    }

    /** A break: the browser tries again (`CONNECTING`), or gives up (`CLOSED`). */
    fail(readyState: 0 | 2): void {
        this.readyState = readyState
        this.onerror?.({})
    }

    close(): void {
        this.closed = true
        this.readyState = 2
    }

}

const MACHINE_STATE: EpicWpAgentMachineState = { online: true, receivedAt: '2026-12-01T10:00:00.000Z', state: null }

describe('EpicWpAgentEventsClient', () => {

    let sources: FakeEventSource[]
    let client: EpicWpAgentEventsClient
    let zone: NgZone

    beforeEach(() => {
        sources = []
        TestBed.configureTestingModule({
            providers: [
                provideZoneChangeDetection(),
                {
                    provide: EPIC_WP_AGENT_EVENT_SOURCE_FACTORY,
                    useValue: (url: string) => {
                        const source = new FakeEventSource(url)
                        sources.push(source)
                        return source
                    },
                },
            ],
        })
        client = TestBed.inject(EpicWpAgentEventsClient)
        zone = TestBed.inject(NgZone)
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('opens the events route of the machine, its name URL-encoded', () => {
        const subscription = client.connect('CERN WP').subscribe()
        expect(sources.map((source) => source.url)).toEqual(['/api/wp-agent/machines/CERN%20WP/events'])
        subscription.unsubscribe()
    })

    it('gives "open", each state, and "down" when the stream breaks, every value inside the Angular zone', () => {
        const events: { event: EpicWpAgentEvents.Event; inZone: boolean }[] = []
        // Subscribed outside the zone, as a facade may be: the values still come inside it.
        const subscription = zone.runOutsideAngular(() => client.connect('CERN WP')
            .subscribe((event) => events.push({ event, inZone: NgZone.isInAngularZone() })))
        const [source] = sources

        zone.runOutsideAngular(() => {
            source.open()
            source.message(JSON.stringify(MACHINE_STATE))
            source.fail(0)
        })

        expect(events).toEqual([
            { event: { kind: 'status', status: 'open' }, inZone: true },
            { event: { kind: 'state', machineState: MACHINE_STATE }, inZone: true },
            { event: { kind: 'status', status: 'down' }, inZone: true },
        ])
        subscription.unsubscribe()
    })

    it('drops data that is not a state of the machine', () => {
        const events: EpicWpAgentEvents.Event[] = []
        const subscription = client.connect('CERN WP').subscribe((event) => events.push(event))

        sources[0].message('not json')
        sources[0].message(JSON.stringify({ state: null }))
        sources[0].message(JSON.stringify({ online: true, state: 'text' }))
        sources[0].message('')

        expect(events).toEqual([])
        subscription.unsubscribe()
    })

    it('closes the EventSource when the subscriber leaves, and gives nothing after it', () => {
        const events: EpicWpAgentEvents.Event[] = []
        const subscription = client.connect('CERN WP').subscribe((event) => events.push(event))
        const [source] = sources

        subscription.unsubscribe()
        source.open()

        expect(source.closed).toBe(true)
        expect(events).toEqual([])
    })

    it('lets the browser connect again after a short break: no new EventSource', () => {
        vi.useFakeTimers()
        const subscription = client.connect('CERN WP').subscribe()

        sources[0].fail(0)
        vi.advanceTimersByTime(10_000)

        expect(sources).toHaveLength(1)
        expect(sources[0].closed).toBe(false)
        subscription.unsubscribe()
    })

    it('opens a new EventSource 5 s after the browser gave up (an answer that is not a stream)', () => {
        vi.useFakeTimers()
        const events: EpicWpAgentEvents.Event[] = []
        const subscription = client.connect('CERN WP').subscribe((event) => events.push(event))

        sources[0].fail(2)
        vi.advanceTimersByTime(4999)
        expect(sources).toHaveLength(1)
        vi.advanceTimersByTime(1)
        expect(sources).toHaveLength(2)
        expect(sources[0].closed).toBe(true)

        sources[1].open()
        expect(events).toEqual([{ kind: 'status', status: 'down' }, { kind: 'status', status: 'open' }])

        subscription.unsubscribe()
        expect(sources[1].closed).toBe(true)
    })

    it('opens the stream again when it gave no event for 30 s (a proxy that keeps a dead request open)', () => {
        vi.useFakeTimers()
        const events: EpicWpAgentEvents.Event[] = []
        const subscription = client.connect('CERN WP').subscribe((event) => events.push(event))
        sources[0].open()

        vi.advanceTimersByTime(20_000)
        sources[0].message(JSON.stringify(MACHINE_STATE))
        vi.advanceTimersByTime(29_999)
        expect(sources).toHaveLength(1)

        vi.advanceTimersByTime(1)
        expect(sources).toHaveLength(2)
        expect(sources[0].closed).toBe(true)
        expect(events.map((event) => event.kind === 'status' ? event.status : 'state')).toEqual(['open', 'state', 'down'])

        // The old one gives nothing any more; the new one is watched in the same way.
        sources[0].message(JSON.stringify(MACHINE_STATE))
        expect(events).toHaveLength(3)
        sources[1].open()
        vi.advanceTimersByTime(30_000)
        expect(sources).toHaveLength(3)
        subscription.unsubscribe()
        vi.advanceTimersByTime(120_000)
        expect(sources).toHaveLength(3)
        expect(sources[2].closed).toBe(true)
    })

    it('keeps a stream open that gets only the pings of the BFF for longer than 30 s; a ping gives nothing', () => {
        vi.useFakeTimers()
        const events: EpicWpAgentEvents.Event[] = []
        const subscription = client.connect('CERN WP').subscribe((event) => events.push(event))
        sources[0].open()

        // The agent is offline: no state, a ping every 15 s.
        for (let tick = 0; tick < 8; tick++) {
            vi.advanceTimersByTime(15_000)
            sources[0].ping()
        }
        expect(sources).toHaveLength(1)
        expect(sources[0].closed).toBe(false)
        expect(events).toEqual([{ kind: 'status', status: 'open' }])

        // Then nothing at all for 30 s: dead, opened again.
        vi.advanceTimersByTime(30_000)
        expect(sources).toHaveLength(2)
        expect(events.at(-1)).toEqual({ kind: 'status', status: 'down' })
        subscription.unsubscribe()
    })

    it('listens to the pings of the open EventSource only: a dropped one keeps no listener', () => {
        vi.useFakeTimers()
        const subscription = client.connect('CERN WP').subscribe()
        sources[0].open()
        expect(sources[0].listeners.get('ping')?.size).toBe(1)

        vi.advanceTimersByTime(30_000)
        expect(sources).toHaveLength(2)
        expect(sources[0].listeners.get('ping')?.size).toBe(0)
        expect(sources[1].listeners.get('ping')?.size).toBe(1)

        subscription.unsubscribe()
        expect(sources[1].listeners.get('ping')?.size).toBe(0)
    })

    it('does not watch the silence while it waits to open again after the browser gave up', () => {
        vi.useFakeTimers()
        const subscription = client.connect('CERN WP').subscribe()

        vi.advanceTimersByTime(20_000)
        sources[0].fail(2)
        vi.advanceTimersByTime(5000)
        expect(sources).toHaveLength(2)
        vi.advanceTimersByTime(29_999)
        expect(sources).toHaveLength(2)
        subscription.unsubscribe()
    })

    it('ends the timer when the subscriber leaves while it waits to open again', () => {
        vi.useFakeTimers()
        const subscription = client.connect('CERN WP').subscribe()

        sources[0].fail(2)
        subscription.unsubscribe()
        vi.advanceTimersByTime(60_000)

        expect(sources).toHaveLength(1)
    })

})
