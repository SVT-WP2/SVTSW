import moment from 'moment'
import { asyncScheduler, distinctUntilChanged, filter, map, Observable, skip, throttleTime } from 'rxjs'
import { EpicSupervisorSetupPhase, EpicSvtDutEntityName, EpicSvtTestQueuePage } from 'svt-ts-types'

import { EpicSupervisorLive } from './epic-supervisor-live.models'
import { EpicTestProcessingLive } from './epic-test-processing-live.models'

import SupervisorLive = EpicSupervisorLive


/**
 * The card "Queue" of the details page of a test setup (#489): the waiting tests of the setup in the order in which they
 * run, as the DB has them (`GET /api/svt-tests/queue`). Pure functions of the page of the queue that the page read and
 * of the state of the Supervisor; the card shows them and reads nothing itself. Since #491 the card is live: one line of
 * the Supervisor above the list, a Cancel per row, and a read of the queue by itself when the Supervisor shows a change
 * of the queue of the setup (`reloads`); Refresh stays.
 */
export namespace EpicSvtTestSetupQueue {

    /** How many waiting tests the card shows: the first of the queue. */
    export const LIMIT = 50

    export const TEXT = {
        title: 'Queue',
        titleWithCount: (totalCount: number) => `Queue (${totalCount})`,
        empty: 'No test waits for this test setup',
        more: (count: number) => `and ${count} more`,
        refresh: 'Refresh',
        loading: 'Reading the queue…',
        failed: (message: string) => `The queue could not be read: ${message}`,
        // The line of the Supervisor above the list (#491).
        runs: (testId: number) => `Runs test ${testId}`,
        starts: (testId: number) => `Starts test ${testId}`,
        waitsSince: (since: string, reason: string) => `Waits since ${since}: ${reason}`,
        // The Cancel of a row (#491): the question and the call of the lists of tests (#490).
        cancel: 'Cancel',
        cancelTooltip: 'Cancel: take the test out of the queue',
    } as const

    /** The card reads the queue by itself at most this often: the first change at once, the last one of a burst at its end. */
    export const RELOAD_INTERVAL_MS = 1000

    /** The line of the Supervisor above the list: what it does with the setup now. */
    export type SupervisorLine = {
        text: string
        /** The queue waits: the colour of a warning. */
        warning: boolean
    }

    /** One waiting test of the card. */
    export type Row = {
        /** Its place in the queue of the setup: 1 runs next. */
        position: number
        testId: number
        /** The kind and the id of the device: `Asic 1`; `-` for a test whose device rows are missing. */
        device: string
        /** The page of the device; `null` without a device. */
        deviceLink: string[] | null
        queuedAt: string
        queuedBy: string
    }

    export type View = {
        /** `Queue (12)`, or `Queue` before the first read. */
        title: string
        rows: Row[]
        /** The waiting tests after the rows: `and <n> more`; `null` when the card shows them all. */
        more: string | null
        /** `No test waits for this test setup` for an empty queue; `null` otherwise and before the first read. */
        empty: string | null
    }

    export function viewOf(queue: EpicSvtTestQueuePage | null | undefined): View {
        if (!queue) {
            return { title: TEXT.title, rows: [], more: null, empty: null }
        }
        const rows = queue.items.slice(0, LIMIT).map<Row>(({ test }, index) => ({
            position: index + 1,
            testId: test.id,
            device: test.dutEntityName && test.dutId ? `${test.dutEntityName} ${test.dutId}` : '-',
            deviceLink: deviceLinkOf(test.dutEntityName, test.dutId),
            queuedAt: test.queuedAt ? moment(test.queuedAt).format('DD.MM.YY - HH:mm:ss') : '-',
            queuedBy: test.queuedByUserName || '-',
        }))
        const moreCount = queue.totalCount - rows.length
        return {
            title: TEXT.titleWithCount(queue.totalCount),
            rows,
            more: moreCount > 0 ? TEXT.more(moreCount) : null,
            empty: queue.totalCount === 0 ? TEXT.empty : null,
        }
    }

    /**
     * The line of the Supervisor: `Runs test <n>`, `Starts test <n>`, `Waits since <time>: <reason>` (a hold, as a
     * warning), or nothing (nothing runs and nothing waits, the setup is not in the state, or no Supervisor runs: the page
     * shows the mark of #490 then, and the last state says nothing that holds now).
     */
    export function supervisorLineOf(setup: SupervisorLive.SetupView | null | undefined, online: boolean): SupervisorLine | null {
        if (!online || !setup) {
            return null
        }
        if (setup.phase === EpicSupervisorSetupPhase.Running && setup.testId !== null) {
            return { text: TEXT.runs(setup.testId), warning: false }
        }
        if (setup.phase === EpicSupervisorSetupPhase.Starting && setup.testId !== null) {
            return { text: TEXT.starts(setup.testId), warning: false }
        }
        if (setup.hold) {
            return { text: TEXT.waitsSince(EpicTestProcessingLive.formatTime(setup.hold.since), setup.hold.reason), warning: true }
        }
        return null
    }

    /**
     * What the queue of a setup is in the state of the Supervisor: the number of its waiting tests and the ids of its
     * `next` list; empty for a setup that the state does not name, and `null` while the page does not know the state
     * (`known` of `EpicSupervisorFacade`). The card reads the queue again when it changes (`reloads`).
     */
    export function queueKeyOf(setup: SupervisorLive.SetupView | null | undefined, known: boolean): string | null {
        if (!known) {
            return null
        }
        return setup ? `${setup.waiting}:${setup.next.join(',')}` : ''
    }

    /**
     * The reads of the queue by itself: one for each change of the key of the setup (`queueKeyOf`), not for the first key
     * that the page knows (it read the queue when it opened), and at most one per `ms` (the first change at once, the last
     * change of a burst at its end).
     */
    export function reloads(keys$: Observable<string | null>, ms = RELOAD_INTERVAL_MS): Observable<void> {
        return keys$.pipe(
            filter((key) => key !== null),
            distinctUntilChanged(),
            skip(1),
            throttleTime(ms, asyncScheduler, { leading: true, trailing: true }),
            map(() => undefined),
        )
    }

    /**
     * The tests whose Cancel in the card is off: those whose request is on its way (`sending` of `EpicSupervisorFacade`),
     * and the test that the Supervisor starts or runs on the setup. Its row stays until the next read of the queue (at most
     * a second and the time of the read), and the question "The test has not started" would be false for it (NIT-1 of the
     * review of #491).
     */
    export function cancelOffIds(sending: ReadonlySet<number>, setup: SupervisorLive.SetupView | null | undefined): ReadonlySet<number> {
        const startedId = setup && setup.testId !== null
            && (setup.phase === EpicSupervisorSetupPhase.Starting || setup.phase === EpicSupervisorSetupPhase.Running)
            ? setup.testId
            : null
        return startedId === null || sending.has(startedId) ? sending : new Set([...sending, startedId])
    }

    /**
     * The tests whose request is on its way or was answered (`sending` of `EpicSupervisorFacade`) that a new read of the
     * queue does not list: the card shows their new state, so the page tells the facade that their rows were read
     * (`rowRead`). A test that the read still lists stays: its Cancel must not turn on again for a moment.
     */
    export function readTestIds(sending: ReadonlySet<number>, queue: EpicSvtTestQueuePage | null | undefined): number[] {
        if (!queue) {
            return []
        }
        const listed = new Set(queue.items.map(({ test }) => test.id))
        return [...sending].filter((testId) => !listed.has(testId))
    }

    /** The details page of a device, as the lists of tests link it. */
    export function deviceLinkOf(dutEntityName: EpicSvtDutEntityName | null, dutId: number | null): string[] | null {
        if (!dutEntityName || !dutId) {
            return null
        }
        switch (dutEntityName) {
            case EpicSvtDutEntityName.Asic:
                return ['/asics/details', String(dutId)]
            case EpicSvtDutEntityName.Chip:
                return ['/chips/details', String(dutId)]
            case EpicSvtDutEntityName.ChipBlock:
                return ['/chip-blocks/details', String(dutId)]
            default:
                return null
        }
    }

}
