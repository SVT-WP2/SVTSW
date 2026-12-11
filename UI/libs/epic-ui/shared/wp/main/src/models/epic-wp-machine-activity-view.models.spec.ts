import { EpicWpAgentMock } from 'epic-ui/api/__mock__'
import { SvtAuthUser, SvtUserRole, EpicWpAgentReplyStatus, EpicWpAgentState } from 'svt-ts-types'

import { EpicWpMachineActivityView } from './epic-wp-machine-activity-view.models'
import { EpicWpMachineAgent } from './epic-wp-machine-agent.models'

import ActivityView = EpicWpMachineActivityView


// The specs run in UTC (vitest.config.ts).
const T0 = '2026-12-01T10:00:00.000Z'
const T1 = '2026-12-01T10:00:05.000Z'
const ME: SvtAuthUser = { id: 4, login: 'user', name: 'Mock User', role: SvtUserRole.User }

function state(change: Partial<EpicWpAgentState> = {}): EpicWpAgentState {
    return EpicWpAgentMock.newState(change, T0)
}

function entry(change: Partial<EpicWpMachineAgent.Activity>): EpicWpMachineAgent.Activity {
    return {
        requestId: 'r1',
        command: 'ShowStatus',
        userId: ME.id,
        sentHere: true,
        startedAt: T0,
        outcome: 'running',
        status: null,
        code: null,
        message: null,
        warnings: [],
        result: null,
        finishedAt: null,
        ...change,
    }
}

describe('EpicWpMachineActivityView', () => {

    describe('the running command', () => {

        it('none without an operation', () => {
            expect(ActivityView.runningOf(state(), [], ME)).toBeNull()
            expect(ActivityView.runningOf(null, [], ME)).toBeNull()
        })

        it('a command of another user: who sent it, since when, its progress', () => {
            const progress = { step: 2, of: 7, what: 'Open the project' }
            const operation = { requestId: 'x', command: 'InitProbing', userId: 99, startedAt: T0, progress }
            const session = { id: 7, userId: 99, userName: 'Mock Operator', process: 'Manual', openedAt: T0 }
            expect(ActivityView.runningOf(state({ operation, session }), [], ME)).toEqual({
                requestId: 'x',
                command: 'InitProbing',
                who: 'Mock Operator (user 99)',
                since: 'since 01.12.26 - 10:00:00',
                progress: 'step 2 of 7: Open the project',
                percent: 29,
                sentHere: false,
                isFunction: false,
            })
            expect(ActivityView.runningOf(state({ operation: { ...operation, userId: 12 } }), [], ME)?.who).toBe('user 12')
        })

        it('mine: "you", also for a command of my user from another browser', () => {
            const operation = { requestId: 'r1', command: 'RunPTPA', userId: ME.id, startedAt: T0, progress: null }
            expect(ActivityView.runningOf(state({ operation }), [entry({ command: 'RunPTPA' })], ME))
                .toMatchObject({ who: 'you', sentHere: true, progress: null, percent: null })
            expect(ActivityView.runningOf(state({ operation: { ...operation, requestId: 'elsewhere' } }), [], ME))
                .toMatchObject({ who: 'you', sentHere: false })
        })

    })

    describe('the entries', () => {

        it('the newest first, without the one that runs now', () => {
            const list = [
                entry({ requestId: 'a', outcome: 'done', status: EpicWpAgentReplyStatus.Success, code: 0, finishedAt: T0 }),
                entry({ requestId: 'b', command: 'RunPTPA', outcome: 'pending' }),
                entry({ requestId: 'c', command: 'MoveChuckWide' }),
            ]
            const operation = { requestId: 'b', command: 'RunPTPA', userId: ME.id, startedAt: T0, progress: null }
            expect(ActivityView.entriesOf(list, state({ operation }), ME).map((row) => [row.requestId, row.outcome])).toEqual([
                ['c', 'sent: waiting for the answer of the agent'],
                ['a', 'Success'],
            ])
            expect(ActivityView.entriesOf(list, state(), ME).map((row) => row.requestId)).toEqual(['c', 'b', 'a'])
        })

        it('a success with its result as formatted JSON; it can be opened', () => {
            const row = ActivityView.entryOf(entry({
                outcome: 'done',
                status: EpicWpAgentReplyStatus.Success,
                code: 0,
                message: 'The status was read',
                result: { facts: { x: 1 } },
                finishedAt: T1,
            }), state(), ME)
            expect(row).toMatchObject({
                time: '01.12.26 - 10:00:05',
                outcome: 'Success',
                severity: 'success',
                code: null,
                message: 'The status was read',
                who: null,
                canOpen: true,
            })
            expect(row.result).toBe('{\n  "facts": {\n    "x": 1\n  }\n}')
        })

        it('an error with its code and message as the agent gave them', () => {
            const row = ActivityView.entryOf(entry({
                command: 'MoveChuckContact',
                outcome: 'failed',
                status: EpicWpAgentReplyStatus.Conflict,
                code: 409,
                message: 'Contact only in the probing area (SENTIO reports \'OffAxis\'): run MoveChuckWide first',
                finishedAt: T1,
            }), state(), ME)
            expect(row).toMatchObject({
                outcome: 'Conflict',
                severity: 'error',
                code: 409,
                message: 'Contact only in the probing area (SENTIO reports \'OffAxis\'): run MoveChuckWide first',
                canOpen: false,
            })
        })

        it('a result of another user, marked with its user id; warnings make it open', () => {
            const row = ActivityView.entryOf(entry({
                sentHere: false,
                userId: 12,
                outcome: 'done',
                status: EpicWpAgentReplyStatus.Success,
                warnings: ['The orientation was not checked: the wafer orientation is not recorded'],
                finishedAt: T1,
            }), state(), ME)
            expect(row).toMatchObject({ who: 'user 12', severity: 'warning', canOpen: true, result: null })
        })

        it('a function that this page sent is marked as one (#463); a command and another client\'s result are not', () => {
            expect(ActivityView.entryOf(entry({ command: 'Disconnect', isFunction: true }), state(), ME).isFunction).toBe(true)
            expect(ActivityView.entryOf(entry({ command: 'Disconnect' }), state(), ME).isFunction).toBe(false)
            const operation = { requestId: 'f1', command: 'AlignLoadedWafer', userId: ME.id, startedAt: T0, progress: null }
            expect(ActivityView.runningOf(state({ operation }), [entry({ requestId: 'f1', isFunction: true })], ME))
                .toMatchObject({ isFunction: true, sentHere: true })
            expect(ActivityView.runningOf(state({ operation }), [], ME)).toMatchObject({ isFunction: false, sentHere: false })
        })

        it('pending and "result not known"', () => {
            expect(ActivityView.entryOf(entry({ outcome: 'pending' }), state(), ME))
                .toMatchObject({ outcome: 'still running: the result comes with the state', severity: 'info', time: '01.12.26 - 10:00:00' })
            expect(ActivityView.entryOf(entry({ outcome: 'unknown', message: 'Result not known: check the state' }), state(), ME))
                .toMatchObject({ outcome: 'Result not known: check the state', severity: 'warning' })
        })

    })

})
