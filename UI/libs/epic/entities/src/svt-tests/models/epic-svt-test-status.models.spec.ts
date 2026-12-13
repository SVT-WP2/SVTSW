// @vitest-environment node
import { EpicSvtTestResultStatus, EpicSvtTestState, EpicSvtTestStatus } from 'svt-ts-types'

import { resolveEpicSvtTestState, resolveEpicSvtTestStates, resolveEpicSvtTestStatus } from './epic-svt-test-status.models'


const STARTED_AT = '2026-12-13T10:00:00.000Z'

describe('The status of an SVT test', () => {

    describe('resolveEpicSvtTestStatus', () => {

        it.each([
            [EpicSvtTestResultStatus.Success, STARTED_AT, EpicSvtTestStatus.Completed],
            [EpicSvtTestResultStatus.PartialSuccess, STARTED_AT, EpicSvtTestStatus.Completed],
            [EpicSvtTestResultStatus.Failure, STARTED_AT, EpicSvtTestStatus.Failed],
            [EpicSvtTestResultStatus.Error, STARTED_AT, EpicSvtTestStatus.Failed],
            [EpicSvtTestResultStatus.Cancelled, STARTED_AT, EpicSvtTestStatus.Cancelled],
            [null, STARTED_AT, EpicSvtTestStatus.Running],
            [null, null, EpicSvtTestStatus.Pending],
        ])('a result %s and a start %s give %s', (testResultStatus, startedAt, status) => {
            expect(resolveEpicSvtTestStatus(testResultStatus, startedAt)).toBe(status)
        })

        it('reads the result before the start: a result without a start is that result', () => {
            expect(resolveEpicSvtTestStatus(EpicSvtTestResultStatus.Cancelled, null)).toBe(EpicSvtTestStatus.Cancelled)
            expect(resolveEpicSvtTestStatus(EpicSvtTestResultStatus.Error, null)).toBe(EpicSvtTestStatus.Failed)
        })

    })

    describe('resolveEpicSvtTestState', () => {

        it('is the result when there is one, else RUNNING with a start, else PENDING', () => {
            expect(resolveEpicSvtTestState(EpicSvtTestResultStatus.PartialSuccess, STARTED_AT)).toBe(EpicSvtTestState.PartialSuccess)
            expect(resolveEpicSvtTestState(EpicSvtTestResultStatus.Cancelled, null)).toBe(EpicSvtTestState.Cancelled)
            expect(resolveEpicSvtTestState(null, STARTED_AT)).toBe(EpicSvtTestState.Running)
            expect(resolveEpicSvtTestState(null, null)).toBe(EpicSvtTestState.Pending)
        })

    })

    describe('resolveEpicSvtTestStates', () => {

        it.each([
            [EpicSvtTestStatus.Pending, [EpicSvtTestState.Pending]],
            [EpicSvtTestStatus.Running, [EpicSvtTestState.Running]],
            [EpicSvtTestStatus.Completed, [EpicSvtTestState.Success, EpicSvtTestState.PartialSuccess]],
            [EpicSvtTestStatus.Failed, [EpicSvtTestState.Failure, EpicSvtTestState.Error]],
            [EpicSvtTestStatus.Cancelled, [EpicSvtTestState.Cancelled]],
        ])('%s is the states %j', (status, states) => {
            expect(resolveEpicSvtTestStates([status])).toEqual(states)
        })

        it('joins two statuses, in the order of the states', () => {
            expect(resolveEpicSvtTestStates([EpicSvtTestStatus.Failed, EpicSvtTestStatus.Running]))
                .toEqual([EpicSvtTestState.Running, EpicSvtTestState.Failure, EpicSvtTestState.Error])
        })

        it('gives every state for all statuses, and nothing for none', () => {
            expect(resolveEpicSvtTestStates(Object.values(EpicSvtTestStatus))).toEqual(Object.values(EpicSvtTestState))
            expect(resolveEpicSvtTestStates([])).toEqual([])
        })

        it('goes back to the same status: each state of a status resolves to that status', () => {
            for (const status of Object.values(EpicSvtTestStatus)) {
                for (const state of resolveEpicSvtTestStates([status])) {
                    const testResultStatus = [EpicSvtTestState.Pending, EpicSvtTestState.Running].includes(state)
                        ? null
                        : state as string as EpicSvtTestResultStatus
                    const startedAt = state === EpicSvtTestState.Pending ? null : STARTED_AT

                    expect(resolveEpicSvtTestStatus(testResultStatus, startedAt)).toBe(status)
                }
            }
        })

    })

})
