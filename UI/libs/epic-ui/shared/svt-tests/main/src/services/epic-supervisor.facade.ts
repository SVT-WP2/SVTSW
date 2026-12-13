import { computed, inject, Injectable, OnDestroy, signal } from '@angular/core'
import { EpicSupervisorApiClient, toEpicApiErrorMessage } from 'epic-ui/api'
import { EpicNotificationService } from 'epic-ui/common/components'
import { catchError, firstValueFrom, map, Observable, of, pairwise, Subject, takeUntil } from 'rxjs'
import { EpicSupervisorTestsResult } from 'svt-ts-types'

import { EpicSupervisorLive } from '../models'

import { EpicTestProcessingFacade } from './epic-test-processing.facade'

import Live = EpicSupervisorLive


/** The error of a call whose page was left before its answer. */
const PAGE_LEFT = Symbol('page left')


/**
 * The live state of the Supervisor (#490), and Run and Cancel, for one place that shows tests: provided next to
 * `EpicTestProcessingFacade` (the page `/svt-tests`, the tests of a device, the two pages of the test setups), and ended
 * with it (pattern 3 of `UI/CLAUDE.md`). **It opens no stream** (D18 of #471): it builds on the last state of the
 * Supervisor that `EpicTestProcessingFacade` keeps from the one stream (or from its reads while the stream is down).
 *
 * - `online`, `known`, `down`, `setupById` and `placeByTestId` are pure functions of that state (`EpicSupervisorLive`).
 * - `run(testIds)` and `cancel(testIds)` call the BFF (`RunTests`, `CancelTests` of the Supervisor), show one notice by
 *   the items of the answer (all done; some refused: a warning with the count and their messages; the refusal of the
 *   whole request: the text of the BFF as it is, as an error), and give back the items or the text. While a call runs,
 *   `calling` is true and `sending` holds its test ids, and a call that names one of them is not sent. A test that the
 *   answer changed stays in `sending` until the page read its row again (`rowRead`), at most `ROW_READ_WAIT_MS`: until
 *   then the row still shows the status before the call (Pending, Queued), and Run or Cancel must not turn on again for it.
 * - `testChanged$` gives a test id when the record of the test may have changed, or its row may be older than the record:
 *   each test of an answered call (a refused one too: its row may show Pending for a test that another page queued behind
 *   the `next` list, and Run would stay on), each test of a call whose whole request was refused (a `503 The Supervisor
 *   does not answer` may have been served: a read shows it), and each test that enters or leaves a `next` list between
 *   two states. A list reads that test again (merged with the `testChanged$` of the agents).
 *
 * Abort of a running test is not here: it stays direct to the agent (`EpicTestProcessingFacade.abort`, D17 of #471), so
 * that it works also when the Supervisor does not run.
 */
@Injectable()
export class EpicSupervisorFacade implements OnDestroy {

    /** The tests whose `run` or `cancel` is on its way, or whose answer changed them and whose row was not read again yet. */
    readonly sending = signal<ReadonlySet<number>>(new Set())
    /** A call of `run` or `cancel` is on its way: the buttons of a selection of tests are off until its answer (#491). */
    readonly calling = computed(() => this.calls() > 0)

    /** A Supervisor runs: the BFF got a state of it in the last 15 s. */
    readonly online = computed(() => Live.isOnline(this.processing.supervisor()))
    /** A state of the Supervisor was read or came, or the first read failed. */
    readonly known = computed(() => this.processing.supervisorKnown())
    /** The page knows that no Supervisor runs: the mark next to a list. */
    readonly down = computed(() => this.known() && !this.online())
    /** What the Supervisor does with each setup of its state. */
    readonly setupById = computed(() => Live.setupById(this.processing.supervisor()))
    /** The place of each test of a `next` list in the queue of its setup. */
    readonly placeByTestId = computed(() => Live.placeByTestId(this.processing.supervisor()))

    readonly testChanged$: Observable<number>

    // DI
    protected readonly processing = inject(EpicTestProcessingFacade)
    protected readonly api = inject(EpicSupervisorApiClient)
    protected readonly notifications = inject(EpicNotificationService)

    protected readonly testChanged = new Subject<number>()
    protected readonly destroyed$ = new Subject<void>()
    /** The calls of `run` and `cancel` that are on their way. */
    protected readonly calls = signal(0)
    /** The tests that an answer changed, until the page read their rows again (or the wait ended). */
    protected readonly awaitingRead = new Map<number, ReturnType<typeof setTimeout>>()
    protected isDestroyed = false

    constructor() {
        this.testChanged$ = this.testChanged.asObservable()
        this.processing.supervisor$
            .pipe(
                pairwise(),
                takeUntil(this.destroyed$),
            )
            .subscribe(([previous, next]) => Live.changedTestIds(previous, next).forEach((testId) => this.testChanged.next(testId)))
    }

    /** `RunTests`: each test into the queue of its setup (Run of a list: no question). */
    run(testIds: number[]): Promise<Live.CallResult> {
        return this.send(testIds, () => this.api.runTests(testIds), Live.TEXT.runTitle(testIds), Live.TEXT.runFailed, Live.runNotice)
    }

    /** `CancelTests` (the page asks first): a waiting test ends as `CANCELLED`, a running one is aborted by its agent. */
    cancel(testIds: number[]): Promise<Live.CallResult> {
        return this.send(
            testIds,
            () => this.api.cancelTests(testIds),
            Live.TEXT.cancelTitle(testIds),
            Live.TEXT.cancelFailed,
            Live.cancelNotice,
        )
    }

    /**
     * The page read the row of a test again (`rowReads` gave it): a test that an answer changed leaves `sending` now, as
     * the row shows its new status. A test that waits for no read is left alone.
     */
    rowRead(testId: number): void {
        const timer = this.awaitingRead.get(testId)
        if (timer === undefined) {
            return
        }
        clearTimeout(timer)
        this.awaitingRead.delete(testId)
        this.release([testId])
    }

    ngOnDestroy(): void {
        this.isDestroyed = true
        this.awaitingRead.forEach((timer) => clearTimeout(timer))
        this.awaitingRead.clear()
        this.destroyed$.next()
        this.destroyed$.complete()
        this.testChanged.complete()
    }

    protected async send(
        testIds: number[],
        request: () => Observable<EpicSupervisorTestsResult>,
        title: string,
        fallback: string,
        noticeOf: (testIds: readonly number[], items: EpicSupervisorTestsResult['items']) => Live.Notice,
    ): Promise<Live.CallResult> {
        const busy = testIds.find((testId) => this.sending().has(testId))
        if (busy !== undefined) {
            return { ok: false, message: Live.TEXT.alreadySending(busy) }
        }
        this.sending.update((ids) => new Set([...ids, ...testIds]))
        this.calls.update((count) => count + 1)
        try {
            const reply = await this.call(request())
            if (reply.ok === false) {
                if (reply.error === PAGE_LEFT) {
                    return { ok: false, message: Live.TEXT.pageLeft }
                }
                const message = toEpicApiErrorMessage(reply.error, fallback)
                this.notify((notifications) => notifications.error(message, title, false))
                testIds.forEach((testId) => this.changed(testId))
                return { ok: false, message }
            }
            const items = Array.isArray(reply.value?.items) ? reply.value.items : []
            const notice = noticeOf(testIds, items)
            this.notify((notifications) => notice.kind === 'success'
                ? notifications.success(notice.message, notice.title, false)
                : notifications.warning(notice.message, notice.title, false))
            // a test that the answer changed waits for the read of its row; a refused one is read again too (its row may be
            // older than the DB: a test queued on another page behind the `next` list still shows Pending), but waits for nothing
            Live.changedByItems(items).forEach((testId) => this.awaitRead(testId))
            items.forEach((item) => this.changed(item.testId))
            return { ok: true, items }
        }
        finally {
            this.calls.update((count) => count - 1)
            this.release(testIds.filter((testId) => !this.awaitingRead.has(testId)))
        }
    }

    /** Keeps a test that the answer changed in `sending` until its row is read again, at most `ROW_READ_WAIT_MS`. */
    protected awaitRead(testId: number): void {
        if (this.isDestroyed) {
            return
        }
        clearTimeout(this.awaitingRead.get(testId))
        this.awaitingRead.set(testId, setTimeout(() => {
            this.awaitingRead.delete(testId)
            this.release([testId])
        }, Live.ROW_READ_WAIT_MS))
    }

    protected release(testIds: readonly number[]): void {
        if (testIds.length) {
            this.sending.update((ids) => new Set([...ids].filter((id) => !testIds.includes(id))))
        }
    }

    /**
     * The first value of a call, or its error, or an error when the page is left before the answer. It never rejects:
     * zone.js reports a promise that rejects at once (a mock answer) as unhandled before `await` takes it.
     */
    protected call(
        request$: Observable<EpicSupervisorTestsResult>,
    ): Promise<{ ok: true; value: EpicSupervisorTestsResult } | { ok: false; error: unknown }> {
        return firstValueFrom(
            request$.pipe(
                map((value) => ({ ok: true as const, value })),
                catchError((error: unknown) => of({ ok: false as const, error })),
                takeUntil(this.destroyed$),
            ),
            { defaultValue: { ok: false as const, error: PAGE_LEFT } },
        )
    }

    protected changed(testId: number): void {
        if (!this.isDestroyed) {
            this.testChanged.next(testId)
        }
    }

    protected notify(show: (notifications: EpicNotificationService) => void): void {
        if (!this.isDestroyed) {
            show(this.notifications)
        }
    }

}
