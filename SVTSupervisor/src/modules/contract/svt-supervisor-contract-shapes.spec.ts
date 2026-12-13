// @vitest-environment node
import { ConfigService } from '@nestjs/config'
import {
    EpicSupervisorReplyStatus,
    EpicSupervisorSetupPhase,
    EpicSupervisorState,
    EpicSupervisorTestOutcome,
} from 'svt-ts-types'
import { SvtSupervisorKafka } from 'svt-ts-types/kafka'

import { SvtSupervisorConfig } from '../../config'
import { failureReply, successReply } from '../dispatch'
import { SvtSupervisorStateService } from '../state'

import {
    shapeOfState,
    shapeOfStateEvent,
    SVT_SUPERVISOR_REPLY_DATA_SHAPES,
    svtSupervisorReplyProblems,
} from './svt-supervisor-contract-shapes'


const config: Partial<SvtSupervisorConfig> = { version: '0.1.0' }
const configService = {
    get: (key: keyof SvtSupervisorConfig) => config[key],
} as unknown as ConfigService<SvtSupervisorConfig, true>

/** A state with every part that #486 fills, as the plan (#471, "The Kafka interface and the state") shows it. */
const FULL: EpicSupervisorState = {
    seq: 42,
    sentAt: '2026-12-13T10:00:02.100Z',
    supervisor: { version: '0.1.0', startedAt: '2026-12-13T09:00:00.000Z' },
    db: { reachable: true, checkedAt: '2026-12-13T10:00:00.000Z', lastError: null },
    queue: { readAt: '2026-12-13T10:00:00.000Z', waiting: 3 },
    setups: [
        {
            testSetupId: 1,
            agent: { seen: true, online: true, lastSeenAt: '2026-12-13T10:00:01.000Z' },
            phase: EpicSupervisorSetupPhase.Running,
            testId: 33,
            waiting: 2,
            next: [34, 35],
            hold: null,
        },
        {
            testSetupId: 2,
            agent: { seen: false, online: false, lastSeenAt: null },
            phase: EpicSupervisorSetupPhase.Waiting,
            testId: null,
            waiting: 1,
            next: [40],
            hold: { reason: 'No agent of test setup 2 is seen', since: '2026-12-13T09:00:05.000Z' },
        },
    ],
}

describe('the shapes of the contract', () => {

    const state = new SvtSupervisorStateService(configService).snapshot()

    it('accept the state of the Supervisor as it starts, and the state of the plan with every part filled', () => {
        expect(shapeOfState.problems(state, 'state')).toEqual([])
        expect(shapeOfState.problems(FULL, 'state')).toEqual([])
    })

    it('find a key that is missing, one that is not in the contract, a wrong type, and keys out of order', () => {
        const { setups: _setups, ...withoutSetups } = state
        expect(shapeOfState.problems(withoutSetups, 'state')).toEqual(['state.setups is missing'])
        expect(shapeOfState.problems({ ...state, extra: 1 }, 'state')).toEqual(['state.extra is not a key of the contract'])
        expect(shapeOfState.problems({ ...state, seq: '1' }, 'state')).toEqual(['state.seq must be an integer, not "1"'])
        expect(shapeOfState.problems({ ...state, db: { ...state.db, reachable: null } }, 'state'))
            .toEqual(['state.db.reachable must be true or false, not null'])
        expect(shapeOfState.problems({ ...state, sentAt: '2026-12-13 14:00' }, 'state'))
            .toEqual(['state.sentAt must be an ISO 8601 date-time in UTC, not "2026-12-13 14:00"'])
        const [first, second] = FULL.setups
        expect(shapeOfState.problems({ ...FULL, setups: [{ ...first, phase: 'done' }, second] }, 'state'))
            .toEqual(['state.setups[0].phase must be one of idle, starting, running, waiting, not "done"'])
        expect(shapeOfState.problems({ ...FULL, setups: [first, { ...second, next: [40, '41'] }] }, 'state'))
            .toEqual(['state.setups[1].next[1] must be an integer, not "41"'])
        expect(shapeOfState.problems({ ...FULL, setups: [first, { ...second, hold: { reason: 'x' } }] }, 'state'))
            .toEqual(['state.setups[1].hold.since is missing'])
        const { testId, ...rest } = first
        expect(shapeOfState.problems({ ...FULL, setups: [{ ...rest, testId }, second] }, 'state'))
            .toEqual([expect.stringMatching(/^state\.setups\[0] must have its keys in the order testSetupId, agent, phase, /)])
        const { seq, ...others } = state
        expect(shapeOfState.problems({ ...others, seq }, 'state'))
            .toEqual([expect.stringMatching(/^state must have its keys in the order seq, sentAt, /)])
    })

    it('check the envelope of a reply and the data of a Success of each of the three messages', () => {
        expect(svtSupervisorReplyProblems('GetState', successReply('GetStateReply', { state }))).toEqual([])
        const items = [
            { testId: 33, outcome: EpicSupervisorTestOutcome.Queued, testSetupId: 1, message: null },
            { testId: 99, outcome: EpicSupervisorTestOutcome.Refused, testSetupId: null, message: 'Test 99 is not in the database' },
        ]
        expect(svtSupervisorReplyProblems('RunTests', successReply('RunTestsReply', { items }))).toEqual([])
        expect(svtSupervisorReplyProblems('CancelTests', successReply('CancelTestsReply', { items: [] }))).toEqual([])
        const refused = failureReply('RunTestsReply', EpicSupervisorReplyStatus.Unavailable, 'The DB agent does not answer')
        expect(svtSupervisorReplyProblems('RunTests', refused)).toEqual([])
        expect(svtSupervisorReplyProblems('GetState', successReply('GetStateReply', { state: { ...state, seq: -0.5 } })))
            .toEqual(['reply.data.state.seq must be an integer, not -0.5'])
        expect(svtSupervisorReplyProblems('CancelTests', successReply('CancelReply', {
            items: [{ testId: 1, outcome: 'gone', testSetupId: 1, message: null }],
        }))).toEqual([
            'reply.type must be CancelTestsReply, not CancelReply',
            'reply.data.items[0].outcome must be one of queued, cancelled, aborting, refused, not "gone"',
        ])
        const wrong = { type: 'GetStateReply', status: 'Conflict', data: {}, error: { code: 400, message: '' } }
        expect(svtSupervisorReplyProblems('GetState', wrong)).toEqual([
            'reply.error.code must be 409 for Conflict, not 400',
            'reply.data must be null for Conflict',
            'reply.error.message must say why for Conflict',
        ])
        expect(svtSupervisorReplyProblems('StartTest', successReply('StartTestReply', {})))
            .toEqual(['StartTest is not a request type of the contract'])
        const reordered = { status: 'Success', type: 'GetStateReply', data: null, error: { code: 0, message: '' } }
        expect(svtSupervisorReplyProblems('GetState', reordered))
            .toEqual([expect.stringMatching(/^reply must have its keys in the order type, status, data, error/)])
    })

    it('has a shape for the data of the reply of every request type of the contract, and of nothing else', () => {
        expect(Object.keys(SVT_SUPERVISOR_REPLY_DATA_SHAPES)).toEqual([...SvtSupervisorKafka.REQUEST_TYPES])
    })

    it('check the value of a state event: its type and its state, in this order', () => {
        expect(shapeOfStateEvent.problems({ type: 'SupervisorState', data: { state } }, 'event')).toEqual([])
        expect(shapeOfStateEvent.problems({ type: 'TestSetupState', data: { state } }, 'event'))
            .toEqual(['event.type must be one of SupervisorState, not "TestSetupState"'])
    })

})
