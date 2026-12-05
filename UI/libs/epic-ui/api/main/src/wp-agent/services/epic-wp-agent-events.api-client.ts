import { inject, Injectable, InjectionToken, NgZone } from '@angular/core'
import { Observable } from 'rxjs'
import { EPIC_WP_AGENT_EVENTS_PING } from 'svt-ts-types'

import { epicWpAgentMachineUrl, EpicWpAgentEvents } from '../models'


/** Makes the `EventSource` of the stream: the browser's; a spec gives a fake one. */
export const EPIC_WP_AGENT_EVENT_SOURCE_FACTORY = new InjectionToken<EpicWpAgentEvents.SourceFactory>(
    'EPIC_WP_AGENT_EVENT_SOURCE_FACTORY',
    {
        providedIn: 'root',
        factory: () => (url: string) => new EventSource(url),
    },
)

type EpicTimer = ReturnType<typeof setTimeout>

/** One subscription of `EpicWpAgentEventsClient.connect`: its `EventSource`, the timer to open it again, the watch of silence. */
class EpicWpAgentEventsConnection {

    protected source: EpicWpAgentEvents.Source | null = null
    protected reopenTimer: EpicTimer | null = null
    protected silenceTimer: EpicTimer | null = null
    protected closed = false

    constructor(
        protected readonly url: string,
        protected readonly createSource: EpicWpAgentEvents.SourceFactory,
        protected readonly emit: (event: EpicWpAgentEvents.Event) => void,
    ) {
    }

    open(): void {
        this.reopenTimer = null
        const current = this.createSource(this.url)
        this.source = current
        this.watchSilence()
        current.onopen = () => {
            this.watchSilence()
            this.emit({ kind: 'status', status: 'open' })
        }
        current.onmessage = (message) => {
            this.watchSilence()
            const machineState = EpicWpAgentEvents.parseMachineState(message.data)
            if (machineState) {
                this.emit({ kind: 'state', machineState })
            }
        }
        current.addEventListener(EPIC_WP_AGENT_EVENTS_PING, this.onPing)
        current.onerror = () => {
            this.emit({ kind: 'status', status: 'down' })
            if (current.readyState === EpicWpAgentEvents.EVENT_SOURCE_CLOSED && this.source === current && !this.closed) {
                this.drop()
                this.stopWatchingSilence()
                this.reopenTimer = setTimeout(() => this.open(), EpicWpAgentEvents.REOPEN_DELAY_MS)
            }
        }
    }

    /** The subscriber left: the `EventSource` is closed and every timer ends. */
    close(): void {
        this.closed = true
        if (this.reopenTimer !== null) {
            clearTimeout(this.reopenTimer)
            this.reopenTimer = null
        }
        this.stopWatchingSilence()
        this.drop()
    }

    /** The keep-alive of the BFF (`ping`, every 15 s): a sign of life of the stream, and nothing more. */
    protected readonly onPing = (): void => this.watchSilence()

    /** Starts the watch again: no event within `SILENCE_MS`, and the stream is opened again at once. */
    protected watchSilence(): void {
        this.stopWatchingSilence()
        this.silenceTimer = setTimeout(() => {
            this.silenceTimer = null
            this.emit({ kind: 'status', status: 'down' })
            this.drop()
            this.open()
        }, EpicWpAgentEvents.SILENCE_MS)
    }

    protected stopWatchingSilence(): void {
        if (this.silenceTimer !== null) {
            clearTimeout(this.silenceTimer)
            this.silenceTimer = null
        }
    }

    /** Closes the current `EventSource` without its handlers: nothing more comes from it. */
    protected drop(): void {
        if (this.source) {
            this.source.onopen = null
            this.source.onmessage = null
            this.source.onerror = null
            this.source.removeEventListener(EPIC_WP_AGENT_EVENTS_PING, this.onPing)
            this.source.close()
            this.source = null
        }
    }

}

/**
 * The stream of the states of the WP agent of one machine (`GET /api/wp-agent/machines/:wpMachineName/events`), around
 * the browser's `EventSource`. No component uses `EventSource` itself: this class is injected, and its mock twin
 * replaces it in the mock mode.
 *
 * - It gives each state of the stream, and a status when the stream opens (`open`) and when it breaks (`down`).
 * - The `EventSource` and its timer run outside the Angular zone; every value is given inside it, so that the page
 *   updates.
 * - After a short break the `EventSource` connects again by itself (`down`, then `open`). When it gives up (its state
 *   is closed: an answer that is not a stream, such as a `401` or the `502` of a proxy while the BFF is down), a new one
 *   is opened after 5 s.
 * - A stream that gives no event for 30 s counts as dead (`down`), and a new `EventSource` is opened at once. A proxy can
 *   keep the browser's request open after the BFF behind it ended (the dev server of `npm start` does), and then no
 *   error ever comes. The keep-alive of the BFF (`ping`, every 15 s, with its time as data) counts as an event: a stream
 *   that is only quiet (the agent offline) stays open. A ping gives the subscriber nothing.
 * - Unsubscribing closes the `EventSource` and ends the timers.
 */
@Injectable({ providedIn: 'root' })
export class EpicWpAgentEventsClient {

    // DI
    protected readonly ngZone = inject(NgZone)
    protected readonly createSource = inject(EPIC_WP_AGENT_EVENT_SOURCE_FACTORY)

    connect(wpMachineName: string): Observable<EpicWpAgentEvents.Event> {
        const url = epicWpAgentMachineUrl(wpMachineName, 'events')
        return new Observable<EpicWpAgentEvents.Event>((subscriber) => {
            const connection = new EpicWpAgentEventsConnection(url, this.createSource, (event) => {
                if (!subscriber.closed) {
                    this.ngZone.run(() => subscriber.next(event))
                }
            })
            this.ngZone.runOutsideAngular(() => connection.open())
            return () => connection.close()
        })
    }

}
