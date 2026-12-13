import {
    EpicSupervisorSetup,
    EpicSupervisorSetupHold,
    EpicSupervisorSetupPhase,
    EpicSupervisorStateReceived,
    EpicSupervisorTestOutcome,
    EpicSupervisorTestResult,
} from 'svt-ts-types'

import { EpicTestProcessingLive } from './epic-test-processing-live.models'


/**
 * The rules of the live state of the Supervisor (#490), for `EpicSupervisorFacade` and the pages that show tests: pure
 * functions of what the BFF knows of the Supervisor (`EpicSupervisorStateReceived`, the event `supervisor` of the one
 * stream, or `GET /api/supervisor/state`), the notices of Run and Cancel, and every text that they show. "No Supervisor"
 * is `online: false`, never a missing state (§13 of `UI/docs/ARCHITECTURE.md`).
 */
export namespace EpicSupervisorLive {

    /** What the Supervisor does with one test setup now, from its state (`setups`). */
    export type SetupView = {
        testSetupId: number
        phase: EpicSupervisorSetupPhase
        /** The test that starts or runs; `null` for none. */
        testId: number | null
        /** The number of the waiting tests of the setup, at the last read of the queue. */
        waiting: number
        /** The ids of the first waiting tests (at most 20), in their order, at the last read of the queue. */
        next: readonly number[]
        /** Why the first waiting test is not started, and since when; `null` when the queue does not wait. */
        hold: EpicSupervisorSetupHold | null
        /** The agent of the setup sent a state in the last 15 s, as the Supervisor sees it. */
        agentOnline: boolean
    }

    /** The place of a waiting test in the queue of its setup: 1 is the next test (`next` of the setup). */
    export type Place = {
        place: number
        testSetupId: number
    }

    /** The answer of `run` or `cancel` of the facade: the items of the Supervisor, or the text of the refusal of the request. */
    export type CallResult = { ok: true; items: EpicSupervisorTestResult[] } | { ok: false; message: string }

    /** A notice of an answered call: all done (`success`), or some tests refused (`warning`). */
    export type Notice = {
        kind: 'success' | 'warning'
        title: string
        message: string
    }

    /** The messages of the refused tests that a notice shows; the others are counted (`and <n> more`). */
    export const MAX_REFUSED_MESSAGES = 5

    /**
     * A test that an answer of `run` or `cancel` changed stays in `sending` until the page read its row again, at most this
     * long (a row that the list has not loaded is never read): the row reads come at most a second after the change.
     */
    export const ROW_READ_WAIT_MS = 5000

    export const TEXT = {
        runTitle: (testIds: readonly number[]) => testIds.length === 1 ? `Run test ${testIds[0]}` : `Run ${testIds.length} tests`,
        cancelTitle: (testIds: readonly number[]) => testIds.length === 1 ? `Cancel test ${testIds[0]}` : `Cancel ${testIds.length} tests`,
        queuedOne: (testId: number, testSetupId: number | null) => testSetupId === null
            ? `Test ${testId} is in the queue`
            : `Test ${testId} is in the queue of test setup ${testSetupId}`,
        queuedMany: (count: number) => `${count} tests are in the queue`,
        cancelledOne: (testId: number) => `Test ${testId} is cancelled`,
        abortingOne: (testId: number, testSetupId: number | null) => testSetupId === null
            ? `Test ${testId} is aborting`
            : `Test ${testId} is aborting on test setup ${testSetupId}`,
        someQueued: (done: number, total: number) => `${done} of ${total} tests ${done === 1 ? 'is' : 'are'} in the queue`,
        someCancelled: (done: number, total: number) => `${done} of ${total} tests ${done === 1 ? 'is' : 'are'} cancelled or aborting`,
        andMore: (count: number) => `and ${count} more`,
        runFailed: 'The tests could not be put into the queue: the BFF did not answer',
        cancelFailed: 'The tests could not be cancelled: the BFF did not answer',
        alreadySending: (testId: number) => `The request of test ${testId} is on its way: wait for its answer`,
        pageLeft: 'The page was left before the answer came',
        // The status cell of a waiting test.
        queued: (place: number | null) => place === null ? 'Queued' : `Queued (${place})`,
        place: (place: number, testSetupId: number) => `Place ${place} in the queue of test setup ${testSetupId}`,
        queueWaits: (reason: string) => `The queue waits: ${reason}`,
        // The mark next to a list.
        notRunning: 'The Supervisor does not run',
        notRunningTooltip: 'The Supervisor does not run: Run and Cancel do not work now, and the tests in the queues wait. '
            + 'Abort of a running test still works.',
        // The column "Queue" of the setups page (#491).
        queueUnknown: '…',
        queueUnknownTooltip: 'The state of the Supervisor is being read',
        noSupervisor: 'no Supervisor',
        noSupervisorTooltip: 'The Supervisor does not run: the tests in the queues wait until it runs again',
        waiting: (count: number) => `${count} waiting`,
        queueWaitsSince: (since: string, reason: string) => `The queue waits since ${since}: ${reason}`,
    } as const

    /** A Supervisor runs: the BFF got a state of it in the last 15 s. */
    export function isOnline(received: EpicSupervisorStateReceived | null | undefined): boolean {
        return received?.online === true
    }

    /**
     * The setups of the state, as the Supervisor sent them; none without a state. The BFF checks only `seq`, `sentAt` and
     * `supervisor.startedAt` and passes the rest on as it came: a Supervisor of another version of the contract must not
     * break a page.
     */
    export function setupsOf(received: EpicSupervisorStateReceived | null | undefined): EpicSupervisorSetup[] {
        const setups = received?.state?.setups
        return Array.isArray(setups) ? setups.filter((setup) => !!setup && typeof setup.testSetupId === 'number') : []
    }

    /** For each setup of the state: its phase, its test, the number of waiting tests, and the reason and time of a hold. */
    export function setupById(received: EpicSupervisorStateReceived | null | undefined): ReadonlyMap<number, SetupView> {
        return new Map(setupsOf(received).map((setup) => [setup.testSetupId, {
            testSetupId: setup.testSetupId,
            phase: setup.phase,
            testId: setup.testId ?? null,
            waiting: typeof setup.waiting === 'number' ? setup.waiting : 0,
            next: Array.isArray(setup.next) ? setup.next.filter((testId) => typeof testId === 'number') : [],
            hold: setup.hold?.reason ? setup.hold : null,
            agentOnline: setup.agent?.online === true,
        }]))
    }

    /** For each test of a `next` list: its place (1 is the next test) and its setup. */
    export function placeByTestId(received: EpicSupervisorStateReceived | null | undefined): ReadonlyMap<number, Place> {
        const result = new Map<number, Place>()
        for (const setup of setupsOf(received)) {
            const next = Array.isArray(setup.next) ? setup.next : []
            next.forEach((testId, index) => {
                if (!result.has(testId)) {
                    result.set(testId, { place: index + 1, testSetupId: setup.testSetupId })
                }
            })
        }
        return result
    }

    /** What the column "Queue" of the setups page says of one setup (#491). */
    export type QueueKind = 'unknown' | 'down' | 'empty' | 'waiting' | 'held'

    export type QueueSummary = {
        kind: QueueKind
        /** `3 waiting`, `…` or `no Supervisor`; `null` when nothing waits: the cell is empty. */
        text: string | null
        /** Why the queue waits and since when; what `…` and `no Supervisor` mean; `null` for none. */
        tooltip: string | null
        /** The queue waits (`hold`), or no Supervisor runs: the colours of a warning. */
        warning: boolean
    }

    /**
     * The column "Queue" of a setup: `…` while the page does not know the state of the Supervisor yet (`known`), `no
     * Supervisor` when none runs (`online`), empty when nothing waits, `<n> waiting`, and `<n> waiting` as a warning with
     * `The queue waits since <time>: <reason>` when the queue waits (`hold`).
     */
    export function queueSummaryOf(setup: SetupView | null | undefined, known: boolean, online: boolean): QueueSummary {
        if (!known) {
            return { kind: 'unknown', text: TEXT.queueUnknown, tooltip: TEXT.queueUnknownTooltip, warning: false }
        }
        if (!online) {
            return { kind: 'down', text: TEXT.noSupervisor, tooltip: TEXT.noSupervisorTooltip, warning: true }
        }
        if (!setup || setup.waiting <= 0) {
            return { kind: 'empty', text: null, tooltip: null, warning: false }
        }
        if (setup.hold) {
            const tooltip = TEXT.queueWaitsSince(EpicTestProcessingLive.formatTime(setup.hold.since), setup.hold.reason)
            return { kind: 'held', text: TEXT.waiting(setup.waiting), tooltip, warning: true }
        }
        return { kind: 'waiting', text: TEXT.waiting(setup.waiting), tooltip: null, warning: false }
    }

    /** Two summaries show the same cell: the cell need not be drawn again. */
    export function isSameQueueSummary(left: QueueSummary, right: QueueSummary): boolean {
        return left.kind === right.kind && left.text === right.text && left.tooltip === right.tooltip && left.warning === right.warning
    }

    /**
     * The tests whose record may have changed between two states of the Supervisor (`testChanged` of the facade), each
     * once: a test that enters a `next` list (it was queued: by this page or another), and one that leaves it (it
     * started, or ended in the queue). A test that only moves up in its queue gives nothing, and neither does the first
     * state (the list was read just now). A state of a new run of the Supervisor compares as any other.
     */
    export function changedTestIds(
        previous: EpicSupervisorStateReceived | null | undefined,
        next: EpicSupervisorStateReceived | null | undefined,
    ): number[] {
        if (!previous?.state) {
            return []
        }
        const before = placeByTestId(previous)
        const after = placeByTestId(next)
        const result = new Set<number>()
        for (const testId of new Set([...before.keys(), ...after.keys()])) {
            if (before.get(testId)?.testSetupId !== after.get(testId)?.testSetupId) {
                result.add(testId)
            }
        }
        return [...result]
    }

    /** The tests of the items that were not refused: their records changed (`testChanged` of the facade). */
    export function changedByItems(items: readonly EpicSupervisorTestResult[]): number[] {
        return items.filter((item) => item.outcome !== EpicSupervisorTestOutcome.Refused).map((item) => item.testId)
    }

    /**
     * The notice of an answered `run`: `Test <n> is in the queue of test setup <m>`, or `<k> tests are in the queue`; when
     * some are refused, one warning with the count and the message of each refused test (`refusedNotice`).
     */
    export function runNotice(testIds: readonly number[], items: readonly EpicSupervisorTestResult[]): Notice {
        const title = TEXT.runTitle(testIds)
        const refused = items.filter((item) => item.outcome === EpicSupervisorTestOutcome.Refused)
        if (refused.length) {
            return refusedNotice(title, items, refused, TEXT.someQueued)
        }
        const [only] = items
        const message = items.length === 1 ? TEXT.queuedOne(only.testId, only.testSetupId) : TEXT.queuedMany(items.length)
        return { kind: 'success', title, message }
    }

    /**
     * The notice of an answered `cancel`: `Test <n> is cancelled`, `Test <n> is aborting on test setup <m>`, or the counts
     * (`6 tests are cancelled, 2 are aborting`); when some are refused, one warning as for `run`.
     */
    export function cancelNotice(testIds: readonly number[], items: readonly EpicSupervisorTestResult[]): Notice {
        const title = TEXT.cancelTitle(testIds)
        const refused = items.filter((item) => item.outcome === EpicSupervisorTestOutcome.Refused)
        if (refused.length) {
            return refusedNotice(title, items, refused, TEXT.someCancelled)
        }
        const [only] = items
        if (items.length === 1) {
            const message = only.outcome === EpicSupervisorTestOutcome.Aborting
                ? TEXT.abortingOne(only.testId, only.testSetupId)
                : TEXT.cancelledOne(only.testId)
            return { kind: 'success', title, message }
        }
        const cancelled = items.filter((item) => item.outcome === EpicSupervisorTestOutcome.Cancelled).length
        const aborting = items.filter((item) => item.outcome === EpicSupervisorTestOutcome.Aborting).length
        return { kind: 'success', title, message: countsText(cancelled, aborting) }
    }

    /** `6 tests are cancelled, 2 are aborting`, `1 test is cancelled`, `2 tests are aborting`. */
    export function countsText(cancelled: number, aborting: number): string {
        const tests = (count: number) => `${count} ${count === 1 ? 'test is' : 'tests are'}`
        const verb = (count: number) => `${count} ${count === 1 ? 'is' : 'are'}`
        if (!aborting) {
            return `${tests(cancelled)} cancelled`
        }
        if (!cancelled) {
            return `${tests(aborting)} aborting`
        }
        return `${tests(cancelled)} cancelled, ${verb(aborting)} aborting`
    }

    /**
     * A warning for a call with refused tests: one refused test of one: its message as it is; else the count (`7 of 10
     * tests are in the queue`) and the message of each refused test, at most five, then `and <n> more`.
     */
    function refusedNotice(
        title: string,
        items: readonly EpicSupervisorTestResult[],
        refused: readonly EpicSupervisorTestResult[],
        countText: (done: number, total: number) => string,
    ): Notice {
        const messageOf = (item: EpicSupervisorTestResult) => item.message || `Test ${item.testId}: ${item.outcome}`
        if (items.length === 1) {
            return { kind: 'warning', title, message: messageOf(refused[0]) }
        }
        const shown = refused.slice(0, MAX_REFUSED_MESSAGES).map(messageOf)
        const more = refused.length > MAX_REFUSED_MESSAGES ? [TEXT.andMore(refused.length - MAX_REFUSED_MESSAGES)] : []
        const count = countText(items.length - refused.length, items.length)
        return { kind: 'warning', title, message: `${count}: ${[...shown, ...more].join('; ')}` }
    }

}
