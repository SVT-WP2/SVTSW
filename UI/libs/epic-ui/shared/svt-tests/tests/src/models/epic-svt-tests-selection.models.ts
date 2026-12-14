import { EpicSupervisorLive } from 'epic-ui/shared/svt-tests'

import { EpicSvtTestsLive } from './epic-svt-tests-live.models'

import Live = EpicSvtTestsLive


/**
 * Several tests at once (#491): what the buttons "Run selected" and "Cancel selected" above a list of tests send, how many
 * tests each one names, when they are off and why. Pure functions of the picked rows (as the list has them now), of the
 * live view of the list (the same rules as Run, Cancel and Abort of a row: `EpicSvtTestsLive`), and of the state of the
 * calls and of the Supervisor (`EpicSupervisorFacade`).
 *
 * - **Run selected** sends the picked tests that Run of their row would send (Pending, not being sent) with one `run`.
 * - **Cancel selected** sends the picked waiting tests (Queued, Cancel of their row) and the picked running tests (Abort
 *   of their row) with one `cancel`: the Supervisor cancels the waiting ones and asks the agents to abort the running ones.
 * - Each button is off while a call of the facade runs, when it would send nothing, more than `LIMIT` tests, and while no
 *   Supervisor runs (or the page does not know yet); its tooltip says why. While a call runs, each button counts the
 *   picked tests that it would send without the call: the tests of the call are in `sending` then (`EpicSupervisorFacade`),
 *   and the button that made the call must not read "(0)" and "Pick ... tests" over the rows that are still picked
 *   (SHOULD-1 of the review).
 */
export namespace EpicSvtTestsSelection {

    /** The BFF takes at most this many tests in one `run` or `cancel` (#488). */
    export const LIMIT = 100

    /** Whether a Supervisor runs, as the page knows it (`known` and `online` of `EpicSupervisorFacade`). */
    export type SupervisorStatus = 'online' | 'down' | 'unknown'

    /** What the buttons need besides the rows. */
    export type Context = {
        /** A call of `run` or `cancel` of the facade is on its way (`calling`). */
        calling: boolean
        supervisor: SupervisorStatus
    }

    /** Before the page knows anything: both buttons are off. */
    export const IDLE: Context = { calling: false, supervisor: 'unknown' }

    export type Button = {
        /** `Run selected (3)`: the number of tests that the button sends. */
        label: string
        /** The tests that the button sends, by id. */
        testIds: number[]
        disabled: boolean
        /** What the button does, or why it is off. */
        tooltip: string
    }

    export type CancelButton = Button & {
        /** The picked waiting tests: the Supervisor takes them out of their queues. */
        waitingIds: number[]
        /** The picked running tests: the Supervisor asks their agents to abort them. */
        runningIds: number[]
    }

    export type View = {
        run: Button
        cancel: CancelButton
    }

    /**
     * A click of "Run selected" or "Cancel selected": the button (what it sends), and the rows that were picked at the click.
     * After an answered call the page lets go of those rows only: a row that the person picked while the call ran stays
     * picked (found in the run by hand: the answer let go of them too).
     */
    export type Click<TButton extends Button = Button> = {
        button: TButton
        pickedIds: number[]
    }

    export const TEXT = {
        runSelected: (count: number) => `Run selected (${count})`,
        cancelSelected: (count: number) => `Cancel selected (${count})`,
        run: 'Run the picked Pending tests: each one goes into the queue of its test setup',
        cancel: 'Cancel the picked waiting tests, and abort the picked running tests',
        noneToRun: 'Pick Pending tests to run them',
        noneToCancel: 'Pick waiting or running tests to cancel them',
        limit: `At most ${LIMIT} tests in one request`,
        calling: 'A request is on its way: wait for its answer',
        unknown: 'The state of the Supervisor is being read',
        notRunning: EpicSupervisorLive.TEXT.notRunning,
    } as const

    /** `unknown` before the page knows the state of the Supervisor, then `online` or `down`. */
    export function supervisorStatusOf(known: boolean, online: boolean): SupervisorStatus {
        if (online) {
            return 'online'
        }
        return known ? 'down' : 'unknown'
    }

    /**
     * The two buttons for the picked rows. A row picked twice counts once; the ids go in their order (the order of a queue).
     * While a call runs, the rows are counted as if no request were on its way (both buttons are off then).
     */
    export function viewOf(rows: readonly Live.Row[], live: Live.View, context: Context): View {
        const view: Live.View = context.calling ? { ...live, sending: new Set() } : live
        const idsOf = (keep: (row: Live.Row, liveView: Live.View) => boolean) => sortedIds(rows.filter((row) => keep(row, view)))
        const runIds = idsOf(Live.canRun)
        const waitingIds = idsOf(Live.canCancel)
        const runningIds = idsOf(Live.canAbort)
        const cancelIds = sortedIds([...waitingIds, ...runningIds].map((id) => ({ id })))
        return {
            run: buttonOf(TEXT.runSelected(runIds.length), runIds, TEXT.run, TEXT.noneToRun, context),
            cancel: {
                ...buttonOf(TEXT.cancelSelected(cancelIds.length), cancelIds, TEXT.cancel, TEXT.noneToCancel, context),
                waitingIds,
                runningIds,
            },
        }
    }

    function buttonOf(label: string, testIds: number[], tooltip: string, noneTooltip: string, context: Context): Button {
        const reason = offReasonOf(testIds.length, noneTooltip, context)
        return { label, testIds, disabled: reason !== null, tooltip: reason ?? tooltip }
    }

    /** Why a button is off, in this order: a call on its way, nothing to send, too many tests, no Supervisor; `null`: on. */
    function offReasonOf(count: number, noneTooltip: string, context: Context): string | null {
        if (context.calling) {
            return TEXT.calling
        }
        if (!count) {
            return noneTooltip
        }
        if (count > LIMIT) {
            return TEXT.limit
        }
        switch (context.supervisor) {
            case 'online':
                return null
            case 'down':
                return TEXT.notRunning
            default:
                return TEXT.unknown
        }
    }

    function sortedIds(rows: readonly Pick<Live.Row, 'id'>[]): number[] {
        return [...new Set(rows.map((row) => row.id))].sort((left, right) => left - right)
    }

}
