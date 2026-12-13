import { DOCUMENT } from '@angular/common'
import { inject, Injectable, InjectionToken, NgZone } from '@angular/core'
import { Observable } from 'rxjs'
import { EPIC_SUPERVISOR_EVENT, EPIC_TEST_PROCESSING_EVENTS_PING } from 'svt-ts-types'

import { epicTestProcessingUrl, EpicTestProcessingEvents } from '../models'


/** Makes the `EventSource` of the stream: the browser's; a spec gives a fake one. */
export const EPIC_TEST_PROCESSING_EVENT_SOURCE_FACTORY = new InjectionToken<EpicTestProcessingEvents.SourceFactory>(
    'EPIC_TEST_PROCESSING_EVENT_SOURCE_FACTORY',
    {
        providedIn: 'root',
        factory: () => (url: string) => new EventSource(url),
    },
)

/** Whether the tab is hidden (`visibilityState`), and its changes (`visibilitychange`): the document's; a spec gives a fake. */
export const EPIC_TEST_PROCESSING_PAGE_VISIBILITY = new InjectionToken<EpicTestProcessingEvents.PageVisibility>(
    'EPIC_TEST_PROCESSING_PAGE_VISIBILITY',
    {
        providedIn: 'root',
        factory: () => {
            const document = inject(DOCUMENT)
            return {
                isHidden: () => document.visibilityState === 'hidden',
                listen: (listener: () => void) => {
                    document.addEventListener('visibilitychange', listener)
                    return () => document.removeEventListener('visibilitychange', listener)
                },
            }
        },
    },
)

type EpicTimer = ReturnType<typeof setTimeout>

/**
 * One subscription of `EpicTestProcessingEventsClient.connect`: its `EventSource`, the timer to open it again, the watch
 * of silence, and the pause while the tab is hidden. The rules of the stream are those of a WP agent
 * (`EpicWpAgentEventsClient`).
 */
class EpicTestProcessingEventsConnection {

    protected source: EpicTestProcessingEvents.Source | null = null
    protected reopenTimer: EpicTimer | null = null
    protected silenceTimer: EpicTimer | null = null
    protected stopListening: (() => void) | null = null
    protected paused = false
    protected closed = false

    constructor(
        protected readonly url: string,
        protected readonly createSource: EpicTestProcessingEvents.SourceFactory,
        protected readonly visibility: EpicTestProcessingEvents.PageVisibility,
        protected readonly emit: (event: EpicTestProcessingEvents.Event) => void,
    ) {
    }

    /** Opens the stream, or pauses at once in a hidden tab; then follows the visibility of the tab. */
    start(): void {
        this.stopListening = this.visibility.listen(this.onVisibilityChange)
        if (this.visibility.isHidden()) {
            this.pause()
        }
        else {
            this.open()
        }
    }

    open(): void {
        this.reopenTimer = null
        this.paused = false
        const current = this.createSource(this.url)
        this.source = current
        this.watchSilence()
        current.onopen = () => {
            this.watchSilence()
            this.emit({ kind: 'status', status: 'open' })
        }
        current.onmessage = (message) => {
            this.watchSilence()
            const setupState = EpicTestProcessingEvents.parseSetupState(message.data)
            if (setupState) {
                this.emit({ kind: 'state', setupState })
            }
        }
        current.addEventListener(EPIC_TEST_PROCESSING_EVENTS_PING, this.onPing)
        current.addEventListener(EPIC_SUPERVISOR_EVENT, this.onSupervisor)
        current.onerror = () => {
            this.emit({ kind: 'status', status: 'down' })
            if (current.readyState === EpicTestProcessingEvents.EVENT_SOURCE_CLOSED && this.source === current && !this.closed) {
                this.drop()
                this.stopWatchingSilence()
                this.reopenTimer = setTimeout(() => this.open(), EpicTestProcessingEvents.REOPEN_DELAY_MS)
            }
        }
    }

    /** The subscriber left: the `EventSource` is closed and every timer and listener ends. */
    close(): void {
        this.closed = true
        this.stopListening?.()
        this.stopListening = null
        this.stopTimers()
        this.drop()
    }

    /** The keep-alive of the BFF (`ping`, every 15 s): a sign of life of the stream, and nothing more. */
    protected readonly onPing = (): void => this.watchSilence()

    /** The state of the Supervisor (`supervisor`, every 5 s while it runs): a sign of life, and its data. */
    protected readonly onSupervisor = (message: { data: unknown }): void => {
        this.watchSilence()
        const received = EpicTestProcessingEvents.parseSupervisorState(message.data)
        if (received) {
            this.emit({ kind: 'supervisor', received })
        }
    }

    /** Hidden: the stream is closed (`paused`). Shown again: a new `EventSource` at once. */
    protected readonly onVisibilityChange = (): void => {
        if (this.closed) {
            return
        }
        if (this.visibility.isHidden()) {
            this.pause()
        }
        else if (this.paused) {
            this.open()
        }
    }

    /** Closes the stream while the tab is hidden: it holds no connection of the browser then. */
    protected pause(): void {
        if (this.paused) {
            return
        }
        this.paused = true
        this.stopTimers()
        this.drop()
        this.emit({ kind: 'status', status: 'paused' })
    }

    /** Starts the watch again: no event within `SILENCE_MS`, and the stream is opened again at once. */
    protected watchSilence(): void {
        this.stopWatchingSilence()
        this.silenceTimer = setTimeout(() => {
            this.silenceTimer = null
            this.emit({ kind: 'status', status: 'down' })
            this.drop()
            this.open()
        }, EpicTestProcessingEvents.SILENCE_MS)
    }

    protected stopWatchingSilence(): void {
        if (this.silenceTimer !== null) {
            clearTimeout(this.silenceTimer)
            this.silenceTimer = null
        }
    }

    protected stopTimers(): void {
        if (this.reopenTimer !== null) {
            clearTimeout(this.reopenTimer)
            this.reopenTimer = null
        }
        this.stopWatchingSilence()
    }

    /** Closes the current `EventSource` without its handlers: nothing more comes from it. */
    protected drop(): void {
        if (this.source) {
            this.source.onopen = null
            this.source.onmessage = null
            this.source.onerror = null
            this.source.removeEventListener(EPIC_TEST_PROCESSING_EVENTS_PING, this.onPing)
            this.source.removeEventListener(EPIC_SUPERVISOR_EVENT, this.onSupervisor)
            this.source.close()
            this.source = null
        }
    }

}

/**
 * The one stream of the states of the agents of all test setups and of the Supervisor (`GET /api/test-processing/events`,
 * D2 of #470, D18 of #471), around the browser's `EventSource`. No component uses `EventSource` itself: this class is
 * injected (by the facade of a page), and its mock twin replaces it in the mock mode.
 *
 * - It gives the state of a setup for each state event (`EpicTestProcessingSetupState`), and a status when the stream
 *   opens (`open`) and when it breaks (`down`). The first events after an open are the states that the BFF has now.
 * - It gives what the BFF knows of the Supervisor for each named event `supervisor` (`EpicSupervisorStateReceived`, #490):
 *   the state of the Supervisor travels in this stream, and a page opens no second one (D18 of #471). Such an event is
 *   a sign of life too.
 * - The `EventSource` and its timer run outside the Angular zone; every value is given inside it, so that the page
 *   updates.
 * - After a short break the `EventSource` connects again by itself (`down`, then `open`). When it gives up (its state
 *   is closed: an answer that is not a stream, such as a `401` or the `502` of a proxy while the BFF is down), a new one
 *   is opened after 5 s.
 * - A stream that gives no event for 30 s counts as dead (`down`), and a new `EventSource` is opened at once: a proxy can
 *   keep the browser's request open after the BFF behind it ended. The keep-alive of the BFF (`ping`, every 15 s) counts
 *   as an event, and gives the subscriber nothing.
 * - While the tab is hidden the stream is closed (`paused`), and opened again when it is shown: over HTTP/1.1 a browser
 *   has 6 connections per host, and every page of tests in every tab would hold one. The page reads the setups meanwhile.
 * - Unsubscribing closes the `EventSource` and ends the timers.
 */
@Injectable({ providedIn: 'root' })
export class EpicTestProcessingEventsClient {

    // DI
    protected readonly ngZone = inject(NgZone)
    protected readonly createSource = inject(EPIC_TEST_PROCESSING_EVENT_SOURCE_FACTORY)
    protected readonly visibility = inject(EPIC_TEST_PROCESSING_PAGE_VISIBILITY)

    connect(): Observable<EpicTestProcessingEvents.Event> {
        const url = epicTestProcessingUrl('events')
        return new Observable<EpicTestProcessingEvents.Event>((subscriber) => {
            const connection = new EpicTestProcessingEventsConnection(url, this.createSource, this.visibility, (event) => {
                if (!subscriber.closed) {
                    this.ngZone.run(() => subscriber.next(event))
                }
            })
            this.ngZone.runOutsideAngular(() => connection.start())
            return () => connection.close()
        })
    }

}
