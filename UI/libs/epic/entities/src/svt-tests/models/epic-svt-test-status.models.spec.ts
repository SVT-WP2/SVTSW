// @vitest-environment node
import { EpicSvtTestResultStatus, EpicSvtTestState, EpicSvtTestStatus } from 'svt-ts-types'

import { resolveEpicSvtTestState, resolveEpicSvtTestStates, resolveEpicSvtTestStatus } from './epic-svt-test-status.models'


const QUEUED_AT = '2026-12-13T09:00:00.000Z'
const STARTED_AT = '2026-12-13T10:00:00.000Z'

/** The three columns of a test that the rule reads, for each state: a test as the DB agent would give it in that state. */
const COLUMNS_OF_STATE: Record<EpicSvtTestState, [EpicSvtTestResultStatus | null, string | null, string | null]> = {
    [EpicSvtTestState.Pending]: [null, null, null],
    [EpicSvtTestState.Queued]: [null, null, QUEUED_AT],
    [EpicSvtTestState.Running]: [null, STARTED_AT, QUEUED_AT],
    [EpicSvtTestState.Success]: [EpicSvtTestResultStatus.Success, STARTED_AT, null],
    [EpicSvtTestState.PartialSuccess]: [EpicSvtTestResultStatus.PartialSuccess, STARTED_AT, QUEUED_AT],
    [EpicSvtTestState.Failure]: [EpicSvtTestResultStatus.Failure, STARTED_AT, null],
    [EpicSvtTestState.Error]: [EpicSvtTestResultStatus.Error, null, QUEUED_AT],
    [EpicSvtTestState.Cancelled]: [EpicSvtTestResultStatus.Cancelled, null, QUEUED_AT],
}

describe('The status of an SVT test', () => {

    describe('resolveEpicSvtTestStatus: every row of the table', () => {

        it.each([
            // a result SUCCESS or PARTIAL_SUCCESS: Completed
            [EpicSvtTestResultStatus.Success, STARTED_AT, null, EpicSvtTestStatus.Completed],
            [EpicSvtTestResultStatus.PartialSuccess, STARTED_AT, QUEUED_AT, EpicSvtTestStatus.Completed],
            // a result FAILURE or ERROR: Failed
            [EpicSvtTestResultStatus.Failure, STARTED_AT, null, EpicSvtTestStatus.Failed],
            [EpicSvtTestResultStatus.Error, STARTED_AT, QUEUED_AT, EpicSvtTestStatus.Failed],
            // a result CANCELLED: Cancelled
            [EpicSvtTestResultStatus.Cancelled, STARTED_AT, null, EpicSvtTestStatus.Cancelled],
            // no result, and a start: Running, queued or not
            [null, STARTED_AT, null, EpicSvtTestStatus.Running],
            [null, STARTED_AT, QUEUED_AT, EpicSvtTestStatus.Running],
            // no result, no start, and a request of a run: Queued
            [null, null, QUEUED_AT, EpicSvtTestStatus.Queued],
            // none of them: Pending
            [null, null, null, EpicSvtTestStatus.Pending],
        ])('a result %s, a start %s and a queuedAt %s give %s', (testResultStatus, startedAt, queuedAt, status) => {
            expect(resolveEpicSvtTestStatus(testResultStatus, startedAt, queuedAt)).toBe(status)
        })

        it('reads the result before the start and the queue: a test that waited and ended in the queue is that result', () => {
            expect(resolveEpicSvtTestStatus(EpicSvtTestResultStatus.Cancelled, null, QUEUED_AT)).toBe(EpicSvtTestStatus.Cancelled)
            expect(resolveEpicSvtTestStatus(EpicSvtTestResultStatus.Error, null, QUEUED_AT)).toBe(EpicSvtTestStatus.Failed)
            expect(resolveEpicSvtTestStatus(EpicSvtTestResultStatus.Error, null, null)).toBe(EpicSvtTestStatus.Failed)
        })

        it('reads the start before the queue: a queued test that started is Running', () => {
            expect(resolveEpicSvtTestStatus(null, STARTED_AT, QUEUED_AT)).toBe(EpicSvtTestStatus.Running)
        })

    })

    describe('resolveEpicSvtTestState', () => {

        it('is the result when there is one, else RUNNING with a start, else QUEUED with a queuedAt, else PENDING', () => {
            expect(resolveEpicSvtTestState(EpicSvtTestResultStatus.PartialSuccess, STARTED_AT, null)).toBe(EpicSvtTestState.PartialSuccess)
            expect(resolveEpicSvtTestState(EpicSvtTestResultStatus.Cancelled, null, QUEUED_AT)).toBe(EpicSvtTestState.Cancelled)
            expect(resolveEpicSvtTestState(null, STARTED_AT, QUEUED_AT)).toBe(EpicSvtTestState.Running)
            expect(resolveEpicSvtTestState(null, STARTED_AT, null)).toBe(EpicSvtTestState.Running)
            expect(resolveEpicSvtTestState(null, null, QUEUED_AT)).toBe(EpicSvtTestState.Queued)
            expect(resolveEpicSvtTestState(null, null, null)).toBe(EpicSvtTestState.Pending)
        })

        it('gives each state for the columns of a test in that state', () => {
            for (const [state, columns] of Object.entries(COLUMNS_OF_STATE)) {
                expect(resolveEpicSvtTestState(...columns)).toBe(state)
            }
        })

    })

    describe('resolveEpicSvtTestStates: the filter, the other way', () => {

        it.each([
            [EpicSvtTestStatus.Pending, [EpicSvtTestState.Pending]],
            [EpicSvtTestStatus.Queued, [EpicSvtTestState.Queued]],
            [EpicSvtTestStatus.Running, [EpicSvtTestState.Running]],
            [EpicSvtTestStatus.Completed, [EpicSvtTestState.Success, EpicSvtTestState.PartialSuccess]],
            [EpicSvtTestStatus.Failed, [EpicSvtTestState.Failure, EpicSvtTestState.Error]],
            [EpicSvtTestStatus.Cancelled, [EpicSvtTestState.Cancelled]],
        ])('%s is the states %j', (status, states) => {
            expect(resolveEpicSvtTestStates([status])).toEqual(states)
        })

        it('asks for PENDING alone with Pending, QUEUED alone with Queued, and both with both', () => {
            expect(resolveEpicSvtTestStates([EpicSvtTestStatus.Pending])).toEqual([EpicSvtTestState.Pending])
            expect(resolveEpicSvtTestStates([EpicSvtTestStatus.Queued])).toEqual([EpicSvtTestState.Queued])
            expect(resolveEpicSvtTestStates([EpicSvtTestStatus.Queued, EpicSvtTestStatus.Pending]))
                .toEqual([EpicSvtTestState.Pending, EpicSvtTestState.Queued])
            expect(resolveEpicSvtTestStates([EpicSvtTestStatus.Running, EpicSvtTestStatus.Completed]))
                .not.toContain(EpicSvtTestState.Queued)
        })

        it('joins two statuses, in the order of the states', () => {
            expect(resolveEpicSvtTestStates([EpicSvtTestStatus.Failed, EpicSvtTestStatus.Running]))
                .toEqual([EpicSvtTestState.Running, EpicSvtTestState.Failure, EpicSvtTestState.Error])
        })

        it('gives every state for all statuses, and nothing for none', () => {
            expect(resolveEpicSvtTestStates(Object.values(EpicSvtTestStatus))).toEqual(Object.values(EpicSvtTestState))
            expect(resolveEpicSvtTestStates([])).toEqual([])
        })

        it('goes back to the same status: a test in each state of a status resolves to that status, and to no other', () => {
            for (const status of Object.values(EpicSvtTestStatus)) {
                for (const state of Object.values(EpicSvtTestState)) {
                    const inFilter = resolveEpicSvtTestStates([status]).includes(state)

                    expect(resolveEpicSvtTestStatus(...COLUMNS_OF_STATE[state]) === status).toBe(inFilter)
                }
            }
        })

    })

})
