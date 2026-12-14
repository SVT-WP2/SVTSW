import { EpicSupervisorMock } from 'epic-ui/api/__mock__'
import moment from 'moment'
import {
    EpicSupervisorSetup,
    EpicSupervisorSetupPhase,
    EpicSupervisorStateReceived,
    EpicSupervisorTestOutcome,
    EpicSupervisorTestResult,
} from 'svt-ts-types'

import { EpicSupervisorLive } from './epic-supervisor-live.models'

import Live = EpicSupervisorLive
import Mock = EpicSupervisorMock


const AT = '2026-12-13T08:00:00.000Z'

function received(setups: EpicSupervisorSetup[], online = true): EpicSupervisorStateReceived {
    return { online, receivedAt: AT, state: Mock.newState({ setups }, AT) }
}

function item(testId: number, outcome: EpicSupervisorTestOutcome, testSetupId: number | null = 1, message: string | null = null) {
    return { testId, outcome, testSetupId, message } satisfies EpicSupervisorTestResult
}

const HOLD = { reason: 'No agent of test setup 3 was seen since the Supervisor started', since: AT }

describe('EpicSupervisorLive', () => {

    describe('the maps from a state', () => {

        const state = received([
            Mock.newSetup(1, { phase: EpicSupervisorSetupPhase.Running, testId: 11, waiting: 2, next: [12, 13] }),
            Mock.newSetup(3, {
                agent: { seen: false, online: false, lastSeenAt: null },
                phase: EpicSupervisorSetupPhase.Waiting,
                waiting: 1,
                next: [31],
                hold: HOLD,
            }),
        ])

        it('says online from `online`, never from a missing state', () => {
            expect(Live.isOnline(state)).toBe(true)
            expect(Live.isOnline(received([], false))).toBe(false)
            expect(Live.isOnline({ online: false, receivedAt: null, state: null })).toBe(false)
            expect(Live.isOnline(null)).toBe(false)
        })

        it('gives each setup its phase, its test, the number of waiting tests and its hold', () => {
            expect([...Live.setupById(state).values()]).toEqual([
                { testSetupId: 1, phase: 'running', testId: 11, waiting: 2, next: [12, 13], hold: null, agentOnline: true },
                { testSetupId: 3, phase: 'waiting', testId: null, waiting: 1, next: [31], hold: HOLD, agentOnline: false },
            ])
        })

        it('gives each test of a next list its place (1 is the next test) and its setup', () => {
            expect([...Live.placeByTestId(state)]).toEqual([
                [12, { place: 1, testSetupId: 1 }],
                [13, { place: 2, testSetupId: 1 }],
                [31, { place: 1, testSetupId: 3 }],
            ])
        })

        it('gives nothing without a state, and does not break on a state of another version (no list, no setup id)', () => {
            expect(Live.setupById(null).size).toBe(0)
            expect(Live.placeByTestId({ online: false, receivedAt: null, state: null }).size).toBe(0)
            const odd = { online: true, receivedAt: AT, state: { seq: 1, setups: 'none' } } as unknown as EpicSupervisorStateReceived
            expect(Live.setupById(odd).size).toBe(0)
            const partial = { online: true, receivedAt: AT, state: { seq: 1, setups: [null, { testSetupId: 2 }] } } as unknown as
                EpicSupervisorStateReceived
            expect([...Live.setupById(partial).values()])
                .toEqual([{ testSetupId: 2, phase: undefined, testId: null, waiting: 0, next: [], hold: null, agentOnline: false }])
            expect(Live.placeByTestId(partial).size).toBe(0)
        })

    })

    describe('the tests that changed between two states', () => {

        it('gives a test that enters a next list and one that leaves it, not one that moves up', () => {
            const before = received([Mock.newSetup(1, { next: [12, 13, 14] }), Mock.newSetup(2, { next: [21] })])
            const after = received([Mock.newSetup(1, { next: [13, 14, 15] }), Mock.newSetup(2, { next: [21] })])

            expect(Live.changedTestIds(before, after).sort((left, right) => left - right)).toEqual([12, 15])
            expect(Live.changedTestIds(after, after)).toEqual([])
        })

        it('gives nothing for the first state (the list was read just now), and every test that a state without one drops', () => {
            const state = received([Mock.newSetup(1, { next: [12, 13] })])

            expect(Live.changedTestIds(null, state)).toEqual([])
            expect(Live.changedTestIds({ online: false, receivedAt: null, state: null }, state)).toEqual([])
            expect(Live.changedTestIds(state, { online: false, receivedAt: null, state: null })).toEqual([12, 13])
        })

        it('gives the tests of the answered items that were not refused', () => {
            expect(Live.changedByItems([
                item(5, EpicSupervisorTestOutcome.Queued),
                item(6, EpicSupervisorTestOutcome.Refused, 1, 'Test 6 runs already'),
                item(7, EpicSupervisorTestOutcome.Cancelled),
                item(8, EpicSupervisorTestOutcome.Aborting),
            ])).toEqual([5, 7, 8])
        })

    })

    describe('the column "Queue" of a setup (#491)', () => {

        const setups = Live.setupById(received([
            Mock.newSetup(1, { phase: EpicSupervisorSetupPhase.Running, testId: 11, waiting: 2, next: [12, 13] }),
            Mock.newSetup(2),
            Mock.newSetup(3, { phase: EpicSupervisorSetupPhase.Waiting, waiting: 1, next: [31], hold: HOLD }),
        ]))

        it('says how many tests wait, nothing when none waits, and the reason and the time of a hold as a warning', () => {
            expect(Live.queueSummaryOf(setups.get(1), true, true))
                .toEqual({ kind: 'waiting', text: '2 waiting', tooltip: null, warning: false })
            expect(Live.queueSummaryOf(setups.get(2), true, true)).toEqual({ kind: 'empty', text: null, tooltip: null, warning: false })
            expect(Live.queueSummaryOf(undefined, true, true)).toEqual({ kind: 'empty', text: null, tooltip: null, warning: false })
            expect(Live.queueSummaryOf(setups.get(3), true, true)).toEqual({
                kind: 'held',
                text: '1 waiting',
                tooltip: `The queue waits since ${moment(AT).format('DD.MM.YY - HH:mm:ss')}: ${HOLD.reason}`,
                warning: true,
            })
        })

        it('says "…" while the state is being read, and "no Supervisor" as a warning when none runs', () => {
            expect(Live.queueSummaryOf(setups.get(1), false, false))
                .toEqual({ kind: 'unknown', text: '…', tooltip: 'The state of the Supervisor is being read', warning: false })
            expect(Live.queueSummaryOf(setups.get(1), true, false)).toEqual({
                kind: 'down',
                text: 'no Supervisor',
                tooltip: 'The Supervisor does not run: the tests in the queues wait until it runs again',
                warning: true,
            })
            expect(Live.queueSummaryOf(undefined, true, false).text).toBe('no Supervisor')
        })

        it('compares two summaries by what the cell shows', () => {
            const held = Live.queueSummaryOf(setups.get(3), true, true)
            expect(Live.isSameQueueSummary(held, Live.queueSummaryOf(setups.get(3), true, true))).toBe(true)
            expect(Live.isSameQueueSummary(held, Live.queueSummaryOf({ ...setups.get(3)!, hold: null }, true, true))).toBe(false)
            expect(Live.isSameQueueSummary(held, Live.queueSummaryOf({ ...setups.get(3)!, waiting: 2 }, true, true))).toBe(false)
        })

    })

    describe('the notices', () => {

        it('says where a queued test waits, or how many are in the queue', () => {
            expect(Live.runNotice([5], [item(5, EpicSupervisorTestOutcome.Queued, 2)]))
                .toEqual({ kind: 'success', title: 'Run test 5', message: 'Test 5 is in the queue of test setup 2' })
            expect(Live.runNotice([5, 6, 7], [5, 6, 7].map((testId) => item(testId, EpicSupervisorTestOutcome.Queued))))
                .toEqual({ kind: 'success', title: 'Run 3 tests', message: '3 tests are in the queue' })
        })

        it('says that a test is cancelled or aborting, or the counts', () => {
            expect(Live.cancelNotice([5], [item(5, EpicSupervisorTestOutcome.Cancelled)]))
                .toEqual({ kind: 'success', title: 'Cancel test 5', message: 'Test 5 is cancelled' })
            expect(Live.cancelNotice([5], [item(5, EpicSupervisorTestOutcome.Aborting, 2)]).message)
                .toBe('Test 5 is aborting on test setup 2')

            const many = [
                ...[1, 2, 3, 4, 5, 6].map((testId) => item(testId, EpicSupervisorTestOutcome.Cancelled)),
                item(7, EpicSupervisorTestOutcome.Aborting),
                item(8, EpicSupervisorTestOutcome.Aborting),
            ]
            expect(Live.cancelNotice(many.map(({ testId }) => testId), many))
                .toEqual({ kind: 'success', title: 'Cancel 8 tests', message: '6 tests are cancelled, 2 are aborting' })
            expect(Live.countsText(1, 0)).toBe('1 test is cancelled')
            expect(Live.countsText(0, 2)).toBe('2 tests are aborting')
            expect(Live.countsText(2, 1)).toBe('2 tests are cancelled, 1 is aborting')
        })

        it('warns once with the count and the message of each refused test, at most five, then "and <n> more"', () => {
            const items = [
                ...[1, 2, 3].map((testId) => item(testId, EpicSupervisorTestOutcome.Queued)),
                ...[4, 5, 6, 7, 8, 9, 10]
                    .map((testId) => item(testId, EpicSupervisorTestOutcome.Refused, 1, `Test ${testId} runs already`)),
            ]

            expect(Live.runNotice(items.map(({ testId }) => testId), items)).toEqual({
                kind: 'warning',
                title: 'Run 10 tests',
                message: '3 of 10 tests are in the queue: Test 4 runs already; Test 5 runs already; Test 6 runs already; '
                    + 'Test 7 runs already; Test 8 runs already; and 2 more',
            })
            const ended = 'Test 2 has ended already (SUCCESS)'
            const cancel = [item(1, EpicSupervisorTestOutcome.Cancelled), item(2, EpicSupervisorTestOutcome.Refused, 1, ended)]
            expect(Live.cancelNotice([1, 2], cancel).message).toBe(`1 of 2 tests is cancelled or aborting: ${ended}`)
        })

        it('shows the message of the one refused test of a call of one test as it is', () => {
            const refused = item(5, EpicSupervisorTestOutcome.Refused, 1, 'Test 5 is in the queue already')

            expect(Live.runNotice([5], [refused]))
                .toEqual({ kind: 'warning', title: 'Run test 5', message: 'Test 5 is in the queue already' })
            expect(Live.cancelNotice([5], [{ ...refused, message: null }]).message).toBe('Test 5: refused')
        })

    })

})
