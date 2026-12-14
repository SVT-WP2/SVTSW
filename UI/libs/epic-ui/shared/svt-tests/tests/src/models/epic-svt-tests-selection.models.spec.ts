import { EpicTestProcessingLive } from 'epic-ui/shared/svt-tests'
import { EpicSvtTestStatus, EpicTestProcessingPhase } from 'svt-ts-types'

import { EpicSvtTestsLive } from './epic-svt-tests-live.models'
import { EpicSvtTestsSelection } from './epic-svt-tests-selection.models'

import Live = EpicSvtTestsLive
import Selection = EpicSvtTestsSelection


const AT = '2026-12-13T08:00:00.000Z'

function row(id: number, status: EpicSvtTestStatus): Live.Row {
    return { id, status, resultMessage: null }
}

function rows(status: EpicSvtTestStatus, ids: number[]): Live.Row[] {
    return ids.map((id) => row(id, status))
}

function range(from: number, count: number): number[] {
    return Array.from({ length: count }, (_, index) => from + index)
}

function view(change: Partial<Live.View> = {}): Live.View {
    return { ...Live.EMPTY_VIEW, ...change }
}

function running(testId: number): EpicTestProcessingLive.RunningTest {
    return { testId, testSetupId: 1, phase: EpicTestProcessingPhase.Running, progress: null, userId: 2, acceptedAt: AT }
}

const ONLINE: Selection.Context = { calling: false, supervisor: 'online' }

describe('EpicSvtTestsSelection (#491)', () => {

    const picked = [
        row(7, EpicSvtTestStatus.Pending),
        row(3, EpicSvtTestStatus.Pending),
        row(9, EpicSvtTestStatus.Queued),
        row(4, EpicSvtTestStatus.Queued),
        row(5, EpicSvtTestStatus.Running),
        row(6, EpicSvtTestStatus.Completed),
        row(8, EpicSvtTestStatus.Cancelled),
    ]

    describe('what each button sends', () => {

        it('Run selected sends the picked Pending tests, Cancel selected the waiting and the running ones, by their ids', () => {
            const selection = Selection.viewOf(picked, view(), ONLINE)

            expect(selection.run).toEqual({
                label: 'Run selected (2)',
                testIds: [3, 7],
                disabled: false,
                tooltip: 'Run the picked Pending tests: each one goes into the queue of its test setup',
            })
            expect(selection.cancel).toEqual({
                label: 'Cancel selected (3)',
                testIds: [4, 5, 9],
                waitingIds: [4, 9],
                runningIds: [5],
                disabled: false,
                tooltip: 'Cancel the picked waiting tests, and abort the picked running tests',
            })
        })

        it('follows the live view as the buttons of a row: a test that an agent shows runs, and a test being sent is left out', () => {
            const live = view({ running: new Map([[9, running(9)], [3, running(3)]]), sending: new Set([7, 4]) })

            const selection = Selection.viewOf(picked, live, ONLINE)

            expect(selection.run.testIds).toEqual([])
            expect(selection.cancel).toMatchObject({ testIds: [3, 5, 9], waitingIds: [], runningIds: [3, 5, 9] })
        })

        it('counts a row picked twice once', () => {
            const selection = Selection.viewOf([...picked, row(7, EpicSvtTestStatus.Pending)], view(), ONLINE)

            expect(selection.run).toMatchObject({ label: 'Run selected (2)', testIds: [3, 7] })
        })

    })

    describe('when the buttons are off, and why', () => {

        it('is off when it would send nothing', () => {
            const none = Selection.viewOf([row(6, EpicSvtTestStatus.Completed)], view(), ONLINE)

            expect(none.run).toMatchObject({ label: 'Run selected (0)', disabled: true, tooltip: 'Pick Pending tests to run them' })
            expect(none.cancel).toMatchObject({
                label: 'Cancel selected (0)',
                disabled: true,
                tooltip: 'Pick waiting or running tests to cancel them',
            })
            expect(Selection.viewOf([], view(), ONLINE).run.disabled).toBe(true)
        })

        it('sends at most 100 tests in one request: with 101 the button is off and says so', () => {
            const hundred = Selection.viewOf(rows(EpicSvtTestStatus.Pending, range(1, 100)), view(), ONLINE)
            expect(hundred.run).toMatchObject({ label: 'Run selected (100)', disabled: false })

            const tooMany = Selection.viewOf(
                [...rows(EpicSvtTestStatus.Pending, range(1, 101)), ...rows(EpicSvtTestStatus.Queued, range(201, 60)),
                    ...rows(EpicSvtTestStatus.Running, range(301, 41))],
                view(),
                ONLINE,
            )
            expect(tooMany.run).toMatchObject({ label: 'Run selected (101)', disabled: true, tooltip: 'At most 100 tests in one request' })
            expect(tooMany.run.testIds).toHaveLength(101)
            expect(tooMany.cancel)
                .toMatchObject({ label: 'Cancel selected (101)', disabled: true, tooltip: 'At most 100 tests in one request' })
        })

        it('is off while a call runs, and keeps the count of the picked tests that it would send (SHOULD-1 of the review)', () => {
            const calling: Selection.Context = { calling: true, supervisor: 'online' }
            const onItsWay = 'A request is on its way: wait for its answer'

            // the call of "Run selected" holds its own tests in `sending` (the facade puts them there at once)
            const ownCall = Selection.viewOf(picked, view({ sending: new Set([3, 7]) }), calling)
            expect(ownCall.run).toMatchObject({ label: 'Run selected (2)', disabled: true, tooltip: onItsWay })
            expect(ownCall.cancel).toMatchObject({ label: 'Cancel selected (3)', disabled: true, tooltip: onItsWay })

            // the same over the tests of another call, and with nothing to send
            expect(Selection.viewOf(picked, view(), calling).cancel).toMatchObject({ label: 'Cancel selected (3)', tooltip: onItsWay })
            expect(Selection.viewOf([row(6, EpicSvtTestStatus.Completed)], view(), calling).run)
                .toMatchObject({ label: 'Run selected (0)', disabled: true, tooltip: onItsWay })

            // the answer came: the tests of the call wait for their rows to be read, and the button counts them no more
            expect(Selection.viewOf(picked, view({ sending: new Set([3, 7]) }), ONLINE).run)
                .toMatchObject({ label: 'Run selected (0)', disabled: true, tooltip: 'Pick Pending tests to run them' })
        })

        it('is off while no Supervisor runs, and while the page does not know yet', () => {
            const down = Selection.viewOf(picked, view(), { calling: false, supervisor: 'down' })
            expect(down.run).toMatchObject({ label: 'Run selected (2)', disabled: true, tooltip: 'The Supervisor does not run' })
            expect(down.cancel).toMatchObject({ label: 'Cancel selected (3)', disabled: true, tooltip: 'The Supervisor does not run' })

            const unknown = Selection.viewOf(picked, view(), Selection.IDLE)
            expect(unknown.run).toMatchObject({ disabled: true, tooltip: 'The state of the Supervisor is being read' })
        })

        it('knows the Supervisor from known and online of the facade', () => {
            expect(Selection.supervisorStatusOf(false, false)).toBe('unknown')
            expect(Selection.supervisorStatusOf(true, false)).toBe('down')
            expect(Selection.supervisorStatusOf(true, true)).toBe('online')
        })

    })

})
