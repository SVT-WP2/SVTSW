import { computed, inject, Injectable, OnDestroy, signal } from '@angular/core'
import { EpicTestProcessingApiClient, EpicTestProcessingEventsClient, toEpicApiErrorMessage } from 'epic-ui/api'
import { EpicNotificationService } from 'epic-ui/common/components'
import {
    BehaviorSubject,
    catchError,
    defer,
    distinctUntilChanged,
    exhaustMap,
    firstValueFrom,
    map,
    Observable,
    of,
    Subject,
    switchMap,
    takeUntil,
    timer,
} from 'rxjs'
import { EpicTestProcessingAbortResult, EpicTestProcessingSetupState, EpicTestProcessingStartResult } from 'svt-ts-types'

import { EpicTestProcessingLive } from '../models'

import Live = EpicTestProcessingLive


/** The error of a call whose page was left before its answer. */
const PAGE_LEFT = Symbol('page left')


/**
 * The live state of the agents of the test setups (#479), and Run and Abort, for one place that shows tests or setups:
 * the page `/svt-tests`, the tests of a device (`epic-svt-dut-tests-container`), and the admin pages of the test setups.
 * **Provided by that place, not in root** (pattern 3 of `UI/CLAUDE.md`): one instance each, with its own stream and
 * timers, all ended with it (`ngOnDestroy`). Its components get the data as inputs; they never read the stream.
 *
 * - `connect()` opens the one stream of all setups (D2 of #470) and keeps a map from a setup id to its state. When the
 *   stream opens it reads `GET .../setups` once (a setup that the BFF does not know any more is offline); while it is not
 *   open (down, or paused in a hidden tab), every 5 s. The answer of a read does not change a setup that the stream gave
 *   while the read was on its way: the stream is newer. The pages work without the stream, as after #478 (D3): `stream`
 *   says so, and `streamUp` and `streamDown` come from it. `statesKnown` says that the map holds what the BFF knows: a
 *   read of the setups answered (or failed while the stream is open: its first events were the states).
 * - `runningByTestId`, `lastByTestId` and `setups` are pure functions of that map (`EpicTestProcessingLive`).
 * - `testChanged$` gives a test id when the record of the test may have changed (`EpicTestProcessingLive.changedTestIds`):
 *   a list reads that test again.
 * - `start(testId)` and `abort(testId)` call the BFF, show a notice (the agent's refusal as it is, as an error), and give
 *   back the result or the text. While a call runs, `sending` holds the test id, and a second call of it is not sent.
 */
@Injectable()
export class EpicTestProcessingFacade implements OnDestroy {

    /** The state of each setup that the page knows, by the setup id. */
    readonly states = signal<Live.States>(new Map())
    readonly stream = signal<Live.StreamStatus>('connecting')
    /** The tests whose `start` or `abort` is on its way. */
    readonly sending = signal<ReadonlySet<number>>(new Set())

    /** The stream works: the page is live. */
    readonly streamUp = computed(() => this.stream() === 'open')
    /** The stream broke and is not open again: the lists show what the DB has, and say so ("No live updates"). */
    readonly streamDown = computed(() => this.stream() === 'down')
    /**
     * The map holds what the BFF knows: a read of the setups answered, or failed while the stream is open (its first
     * events, which come before the answer, are the states now). Not on `open` itself: the states come after it. Before,
     * a setup without a state is not known yet, rather than without an agent.
     */
    readonly statesKnown = signal(false)
    readonly runningByTestId = computed(() => Live.runningByTestId(this.states()))
    readonly lastByTestId = computed(() => Live.lastByTestId(this.states()))
    /**
     * Every setup that the page knows, sorted by the setup id. The pages of #479 read `states` (a map by setup id: the
     * column "Agent" and the panel look a setup up); this list is for a page that shows the setups that the BFF knows.
     */
    readonly setups = computed(() => Live.setupsOf(this.states()))

    readonly testChanged$: Observable<number>

    // DI
    protected readonly api = inject(EpicTestProcessingApiClient)
    protected readonly eventsClient = inject(EpicTestProcessingEventsClient)
    protected readonly notifications = inject(EpicNotificationService)

    protected readonly testChanged = new Subject<number>()
    protected readonly destroyed$ = new Subject<void>()
    protected readonly streamStatus$ = new BehaviorSubject<Live.StreamStatus>('connecting')
    /** How many states the stream gave, and the number of the last one of each setup: what a read must not undo. */
    protected streamStates = 0
    protected readonly lastStreamStateOf = new Map<number, number>()
    protected connected = false
    protected isDestroyed = false

    constructor() {
        this.testChanged$ = this.testChanged.asObservable()
    }

    /** Opens the stream (once), and reads the setups while it is not open. */
    connect(): void {
        if (this.connected || this.isDestroyed) {
            return
        }
        this.connected = true

        this.eventsClient.connect()
            .pipe(takeUntil(this.destroyed$))
            .subscribe((event) => {
                if (event.kind === 'status') {
                    this.stream.set(event.status)
                    this.streamStatus$.next(event.status)
                }
                else {
                    this.lastStreamStateOf.set(event.setupState.testSetupId, ++this.streamStates)
                    this.take(Live.withSetupState(this.states(), event.setupState))
                }
            })

        // open: one read; down, paused (a hidden tab) or still connecting: a read every 5 s
        this.streamStatus$
            .pipe(
                distinctUntilChanged(),
                switchMap((status) => status === 'open'
                    ? this.readSetups()
                    : timer(Live.POLL_INTERVAL_MS, Live.POLL_INTERVAL_MS).pipe(exhaustMap(() => this.readSetups()))),
                takeUntil(this.destroyed$),
            )
            .subscribe((read) => {
                if (read) {
                    this.take(Live.withSetups(this.states(), read.list, read.fresher))
                }
                if (read || this.stream() === 'open') {
                    this.statesKnown.set(true)
                }
            })
    }

    /** `StartTest` through the BFF; the run is in the state events. */
    start(testId: number): Promise<Live.CallResult<EpicTestProcessingStartResult>> {
        return this.send(
            testId,
            () => this.api.startTest(testId),
            Live.TEXT.runTitle(testId),
            Live.TEXT.startFailed(testId),
            Live.TEXT.started,
        )
    }

    /**
     * `AbortTest` through the BFF (the page asks first); the end is in the state events. The notice of an answer
     * `recording` follows the phase that the page showed before the call (`EpicTestProcessingLive.abortedText`).
     */
    abort(testId: number): Promise<Live.CallResult<EpicTestProcessingAbortResult>> {
        const phaseBefore = this.runningByTestId().get(testId)?.phase ?? null
        return this.send(
            testId,
            () => this.api.abortTest(testId),
            Live.TEXT.abortTitle(testId),
            Live.TEXT.abortFailed(testId),
            (result) => Live.abortedText(result, phaseBefore),
        )
    }

    ngOnDestroy(): void {
        this.isDestroyed = true
        this.destroyed$.next()
        this.destroyed$.complete()
        this.streamStatus$.complete()
        this.testChanged.complete()
    }

    /**
     * `GET .../setups`, with the setups that the stream gave while the read was on its way (`fresher`): the answer was
     * made before those states, so it must not undo them. `null` when the read failed.
     */
    protected readSetups(): Observable<{ list: EpicTestProcessingSetupState[]; fresher: ReadonlySet<number> } | null> {
        return defer(() => {
            const sentAfter = this.streamStates
            return this.api.fetchSetups()
                .pipe(
                    map((list) => ({ list, fresher: this.streamSetupsAfter(sentAfter) })),
                    catchError(() => of(null)),
                )
        })
    }

    /** The setups whose last state from the stream came after its state number `count`. */
    protected streamSetupsAfter(count: number): ReadonlySet<number> {
        return new Set([...this.lastStreamStateOf].filter(([, last]) => last > count).map(([testSetupId]) => testSetupId))
    }

    /** Keeps a new map, and gives `testChanged` for every test whose record may have changed. */
    protected take(next: Live.States): void {
        const previous = this.states()
        if (next === previous) {
            return
        }
        this.states.set(next)
        Live.changedTestIds(previous, next).forEach((testId) => this.testChanged.next(testId))
    }

    protected async send<TValue>(
        testId: number,
        request: () => Observable<TValue>,
        title: string,
        fallback: string,
        doneText: (value: TValue) => string,
    ): Promise<Live.CallResult<TValue>> {
        if (this.sending().has(testId)) {
            return { ok: false, message: Live.TEXT.alreadySending(testId) }
        }
        this.sending.update((ids) => new Set([...ids, testId]))
        try {
            const reply = await this.call(request())
            if (reply.ok === false) {
                const message = reply.error === PAGE_LEFT ? Live.TEXT.pageLeft : toEpicApiErrorMessage(reply.error, fallback)
                this.notify((notifications) => notifications.error(message, title, false))
                return { ok: false, message }
            }
            this.notify((notifications) => notifications.success(doneText(reply.value), title, false))
            return reply
        }
        finally {
            this.sending.update((ids) => new Set([...ids].filter((id) => id !== testId)))
        }
    }

    /**
     * The first value of a call, or its error, or an error when the page is left before the answer. It never rejects:
     * zone.js reports a promise that rejects at once (a mock answer) as unhandled before `await` takes it.
     */
    protected call<TValue>(request$: Observable<TValue>): Promise<{ ok: true; value: TValue } | { ok: false; error: unknown }> {
        return firstValueFrom(
            request$.pipe(
                map((value) => ({ ok: true as const, value })),
                catchError((error: unknown) => of({ ok: false as const, error })),
                takeUntil(this.destroyed$),
            ),
            { defaultValue: { ok: false as const, error: PAGE_LEFT } },
        )
    }

    protected notify(show: (notifications: EpicNotificationService) => void): void {
        if (!this.isDestroyed) {
            show(this.notifications)
        }
    }

}
