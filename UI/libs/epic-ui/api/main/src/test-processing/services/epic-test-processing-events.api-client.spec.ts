import { NgZone, provideZoneChangeDetection } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { EpicSupervisorStateReceived, EpicTestProcessingSetupState } from 'svt-ts-types'

import { EpicTestProcessingEvents } from '../models'

import {
    EPIC_TEST_PROCESSING_EVENT_SOURCE_FACTORY,
    EPIC_TEST_PROCESSING_PAGE_VISIBILITY,
    EpicTestProcessingEventsClient,
} from './epic-test-processing-events.api-client'


/** A fake `EventSource`: the spec opens it, sends messages, and breaks it. */
class FakeEventSource implements EpicTestProcessingEvents.Source {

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

    /** The state of the Supervisor: an event of the type `supervisor` (#488) with the given data. */
    supervisor(data: unknown): void {
        this.listeners.get('supervisor')?.forEach((listener) => listener({ data }))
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

/** A fake visibility of the tab: the spec hides it and shows it again. */
class FakePageVisibility implements EpicTestProcessingEvents.PageVisibility {

    hidden = false
    readonly listeners = new Set<() => void>()

    isHidden(): boolean {
        return this.hidden
    }

    listen(listener: () => void): () => void {
        this.listeners.add(listener)
        return () => this.listeners.delete(listener)
    }

    set(hidden: boolean): void {
        this.hidden = hidden
        this.listeners.forEach((listener) => listener())
    }

}

const SETUP_STATE: EpicTestProcessingSetupState = { testSetupId: 1, online: true, receivedAt: '2026-12-01T10:00:00.000Z', state: null }

/** What the BFF knows of the Supervisor, in short: the rest of the state is the Supervisor's, passed on as it came. */
const SUPERVISOR: EpicSupervisorStateReceived = {
    online: true,
    receivedAt: '2026-12-01T10:00:01.000Z',
    state: { seq: 7, sentAt: '2026-12-01T10:00:01.000Z', setups: [] } as unknown as EpicSupervisorStateReceived['state'],
}

describe('EpicTestProcessingEventsClient', () => {

    let sources: FakeEventSource[]
    let visibility: FakePageVisibility
    let client: EpicTestProcessingEventsClient
    let zone: NgZone

    beforeEach(() => {
        sources = []
        visibility = new FakePageVisibility()
        TestBed.configureTestingModule({
            providers: [
                provideZoneChangeDetection(),
                { provide: EPIC_TEST_PROCESSING_PAGE_VISIBILITY, useValue: visibility },
                {
                    provide: EPIC_TEST_PROCESSING_EVENT_SOURCE_FACTORY,
                    useValue: (url: string) => {
                        const source = new FakeEventSource(url)
                        sources.push(source)
                        return source
                    },
                },
            ],
        })
        client = TestBed.inject(EpicTestProcessingEventsClient)
        zone = TestBed.inject(NgZone)
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('opens the one events route of all setups', () => {
        const subscription = client.connect().subscribe()
        expect(sources.map((source) => source.url)).toEqual(['/api/test-processing/events'])
        subscription.unsubscribe()
    })

    it('gives "open", each state, and "down" when the stream breaks, every value inside the Angular zone', () => {
        const events: { event: EpicTestProcessingEvents.Event; inZone: boolean }[] = []
        // Subscribed outside the zone, as a facade may be: the values still come inside it.
        const subscription = zone.runOutsideAngular(() => client.connect()
            .subscribe((event) => events.push({ event, inZone: NgZone.isInAngularZone() })))
        const [source] = sources

        zone.runOutsideAngular(() => {
            source.open()
            source.message(JSON.stringify(SETUP_STATE))
            source.fail(0)
        })

        expect(events).toEqual([
            { event: { kind: 'status', status: 'open' }, inZone: true },
            { event: { kind: 'state', setupState: SETUP_STATE }, inZone: true },
            { event: { kind: 'status', status: 'down' }, inZone: true },
        ])
        subscription.unsubscribe()
    })

    it('drops data that is not the state of a setup', () => {
        const events: EpicTestProcessingEvents.Event[] = []
        const subscription = client.connect().subscribe((event) => events.push(event))

        sources[0].message('not json')
        sources[0].message(JSON.stringify({ state: null }))
        sources[0].message(JSON.stringify({ testSetupId: 1, state: null }))
        sources[0].message(JSON.stringify({ testSetupId: 1, online: true, state: 'text' }))
        sources[0].message(JSON.stringify({ testSetupId: 1, online: true }))
        sources[0].message(JSON.stringify({ testSetupId: 0, online: true, state: null }))
        sources[0].message(JSON.stringify({ testSetupId: '1', online: true, state: null }))
        sources[0].message(JSON.stringify({ testSetupId: 1.5, online: true, state: null }))
        sources[0].message(JSON.stringify(null))
        sources[0].message('')

        expect(events).toEqual([])
        subscription.unsubscribe()
    })

    it('gives a state of a setup that is offline, with its last state or none', () => {
        const events: EpicTestProcessingEvents.Event[] = []
        const subscription = client.connect().subscribe((event) => events.push(event))
        const offline: EpicTestProcessingSetupState = { ...SETUP_STATE, testSetupId: 7, online: false }

        sources[0].message(JSON.stringify(offline))

        expect(events).toEqual([{ kind: 'state', setupState: offline }])
        subscription.unsubscribe()
    })

    it('closes the EventSource when the subscriber leaves, and gives nothing after it', () => {
        const events: EpicTestProcessingEvents.Event[] = []
        const subscription = client.connect().subscribe((event) => events.push(event))
        const [source] = sources

        subscription.unsubscribe()
        source.open()

        expect(source.closed).toBe(true)
        expect(events).toEqual([])
    })

    it('lets the browser connect again after a short break: no new EventSource', () => {
        vi.useFakeTimers()
        const subscription = client.connect().subscribe()

        sources[0].fail(0)
        vi.advanceTimersByTime(10_000)

        expect(sources).toHaveLength(1)
        expect(sources[0].closed).toBe(false)
        subscription.unsubscribe()
    })

    it('opens a new EventSource 5 s after the browser gave up (an answer that is not a stream)', () => {
        vi.useFakeTimers()
        const events: EpicTestProcessingEvents.Event[] = []
        const subscription = client.connect().subscribe((event) => events.push(event))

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
        const events: EpicTestProcessingEvents.Event[] = []
        const subscription = client.connect().subscribe((event) => events.push(event))
        sources[0].open()

        vi.advanceTimersByTime(20_000)
        sources[0].message(JSON.stringify(SETUP_STATE))
        vi.advanceTimersByTime(29_999)
        expect(sources).toHaveLength(1)

        vi.advanceTimersByTime(1)
        expect(sources).toHaveLength(2)
        expect(sources[0].closed).toBe(true)
        expect(events.map((event) => event.kind === 'status' ? event.status : 'state')).toEqual(['open', 'state', 'down'])

        // The old one gives nothing any more; the new one is watched in the same way.
        sources[0].message(JSON.stringify(SETUP_STATE))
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
        const events: EpicTestProcessingEvents.Event[] = []
        const subscription = client.connect().subscribe((event) => events.push(event))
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
        const subscription = client.connect().subscribe()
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
        const subscription = client.connect().subscribe()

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
        const subscription = client.connect().subscribe()

        sources[0].fail(2)
        subscription.unsubscribe()
        vi.advanceTimersByTime(60_000)

        expect(sources).toHaveLength(1)
    })

    describe('the state of the Supervisor (the named event supervisor, #490)', () => {

        it('gives each event supervisor of the one stream, inside the Angular zone, and opens no second stream', () => {
            const events: { event: EpicTestProcessingEvents.Event; inZone: boolean }[] = []
            const subscription = zone.runOutsideAngular(() => client.connect()
                .subscribe((event) => events.push({ event, inZone: NgZone.isInAngularZone() })))
            const offline: EpicSupervisorStateReceived = { online: false, receivedAt: null, state: null }

            zone.runOutsideAngular(() => {
                sources[0].open()
                sources[0].message(JSON.stringify(SETUP_STATE))
                sources[0].supervisor(JSON.stringify(SUPERVISOR))
                sources[0].supervisor(JSON.stringify(offline))
            })

            expect(sources).toHaveLength(1)
            expect(events).toEqual([
                { event: { kind: 'status', status: 'open' }, inZone: true },
                { event: { kind: 'state', setupState: SETUP_STATE }, inZone: true },
                { event: { kind: 'supervisor', received: SUPERVISOR }, inZone: true },
                { event: { kind: 'supervisor', received: offline }, inZone: true },
            ])
            subscription.unsubscribe()
        })

        it('drops data that is not what the BFF knows of the Supervisor', () => {
            const events: EpicTestProcessingEvents.Event[] = []
            const subscription = client.connect().subscribe((event) => events.push(event))

            sources[0].supervisor('not json')
            sources[0].supervisor('')
            sources[0].supervisor(JSON.stringify(null))
            sources[0].supervisor(JSON.stringify({ receivedAt: null, state: null }))
            sources[0].supervisor(JSON.stringify({ online: 'yes', receivedAt: null, state: null }))
            sources[0].supervisor(JSON.stringify({ online: true, receivedAt: 5, state: null }))
            sources[0].supervisor(JSON.stringify({ online: true, receivedAt: null }))
            sources[0].supervisor(JSON.stringify({ online: true, receivedAt: null, state: 'text' }))

            expect(events).toEqual([])
            subscription.unsubscribe()
        })

        it('counts an event supervisor as a sign of life: the stream lives on it for longer than 30 s', () => {
            vi.useFakeTimers()
            const events: EpicTestProcessingEvents.Event[] = []
            const subscription = client.connect().subscribe((event) => events.push(event))
            sources[0].open()

            for (let tick = 0; tick < 12; tick++) {
                vi.advanceTimersByTime(5_000)
                sources[0].supervisor(JSON.stringify(SUPERVISOR))
            }
            expect(sources).toHaveLength(1)
            expect(sources[0].closed).toBe(false)

            vi.advanceTimersByTime(30_000)
            expect(sources).toHaveLength(2)
            expect(events.at(-1)).toEqual({ kind: 'status', status: 'down' })
            subscription.unsubscribe()
        })

        it('listens to the events supervisor of the open EventSource only: a dropped one keeps no listener', () => {
            vi.useFakeTimers()
            const events: EpicTestProcessingEvents.Event[] = []
            const subscription = client.connect().subscribe((event) => events.push(event))
            sources[0].open()
            expect(sources[0].listeners.get('supervisor')?.size).toBe(1)

            sources[0].fail(2)
            vi.advanceTimersByTime(5_000)
            expect(sources[0].listeners.get('supervisor')?.size).toBe(0)
            expect(sources[1].listeners.get('supervisor')?.size).toBe(1)
            sources[0].supervisor(JSON.stringify(SUPERVISOR))
            expect(events.filter((event) => event.kind === 'supervisor')).toEqual([])

            subscription.unsubscribe()
            expect(sources[1].listeners.get('supervisor')?.size).toBe(0)
        })

        it('gives nothing of the Supervisor while the tab is hidden: the stream is closed', () => {
            const events: EpicTestProcessingEvents.Event[] = []
            const subscription = client.connect().subscribe((event) => events.push(event))
            sources[0].open()

            visibility.set(true)
            sources[0].supervisor(JSON.stringify(SUPERVISOR))

            expect(events.filter((event) => event.kind === 'supervisor')).toEqual([])
            subscription.unsubscribe()
        })

    })

    describe('a hidden tab (a browser has 6 connections per host over HTTP/1.1)', () => {

        it('closes the stream while the tab is hidden ("paused"), and opens a new one when it is shown again', () => {
            vi.useFakeTimers()
            const events: EpicTestProcessingEvents.Event[] = []
            const subscription = client.connect().subscribe((event) => events.push(event))
            sources[0].open()

            visibility.set(true)
            expect(sources[0].closed).toBe(true)
            expect(events.at(-1)).toEqual({ kind: 'status', status: 'paused' })

            // no silence watch and no new EventSource while it is hidden
            vi.advanceTimersByTime(120_000)
            expect(sources).toHaveLength(1)
            sources[0].message(JSON.stringify(SETUP_STATE))
            expect(events.filter((event) => event.kind === 'state')).toEqual([])

            visibility.set(false)
            expect(sources).toHaveLength(2)
            sources[1].open()
            sources[1].message(JSON.stringify(SETUP_STATE))
            expect(events.map((event) => event.kind === 'status' ? event.status : 'state')).toEqual(['open', 'paused', 'open', 'state'])
            subscription.unsubscribe()
            expect(sources[1].closed).toBe(true)
        })

        it('opens nothing in a tab that is hidden when it subscribes, until it is shown', () => {
            visibility.hidden = true
            const events: EpicTestProcessingEvents.Event[] = []
            const subscription = client.connect().subscribe((event) => events.push(event))

            expect(sources).toHaveLength(0)
            expect(events).toEqual([{ kind: 'status', status: 'paused' }])

            visibility.set(false)
            expect(sources).toHaveLength(1)
            subscription.unsubscribe()
        })

        it('ends the wait to open again when the tab is hidden, and opens at once when it is shown', () => {
            vi.useFakeTimers()
            const subscription = client.connect().subscribe()
            sources[0].fail(2)

            visibility.set(true)
            vi.advanceTimersByTime(60_000)
            expect(sources).toHaveLength(1)

            visibility.set(false)
            expect(sources).toHaveLength(2)
            subscription.unsubscribe()
        })

        it('says "paused" once, and stops following the tab when the subscriber leaves', () => {
            const events: EpicTestProcessingEvents.Event[] = []
            const subscription = client.connect().subscribe((event) => events.push(event))

            visibility.set(true)
            visibility.set(true)
            expect(events).toEqual([{ kind: 'status', status: 'paused' }])

            subscription.unsubscribe()
            expect(visibility.listeners.size).toBe(0)
            visibility.set(false)
            expect(sources).toHaveLength(1)
        })

    })

})
