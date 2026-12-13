// @vitest-environment node
import { ConfigService } from '@nestjs/config'
import { EpicSvtTestResultStatus, EpicTestProcessingPhase, EpicTestProcessingReplyStatus, EpicTestProcessingState } from 'svt-ts-types'
import { SvtTestProcessingAgentKafka } from 'svt-ts-types/kafka'

import { SvtTestProcessingAgentConfig } from '../../config'
import { failureReply, successReply } from '../dispatch'
import { SvtTestProcessingAgentStateService } from '../state'

import {
    shapeOfState,
    shapeOfStateEvent,
    SVT_TEST_PROCESSING_AGENT_REPLY_DATA_SHAPES,
    svtTestProcessingAgentReplyProblems,
} from './svt-test-processing-agent-contract-shapes'


const config: Partial<SvtTestProcessingAgentConfig> = { testSetupId: 7, version: '0.1.0' }
const configService = {
    get: (key: keyof SvtTestProcessingAgentConfig) => config[key],
} as unknown as ConfigService<SvtTestProcessingAgentConfig, true>

/** A state with every part that #475 fills, as the plan (#469, "The state of an instance") shows it. */
const FULL: EpicTestProcessingState = {
    testSetupId: 7,
    seq: 42,
    sentAt: '2026-12-12T10:00:02.100Z',
    agent: { version: '0.1.0', startedAt: '2026-12-12T09:00:00.000Z' },
    db: { reachable: true, checkedAt: '2026-12-12T10:00:00.000Z', lastError: null },
    setup: { found: true, name: 'Dummy bench 1', generalLocation: 'CERN', readAt: '2026-12-12T10:00:00.000Z' },
    tools: [{
        family: 'Dummy',
        tool: 'dummy-tool',
        version: '0.1.0',
        ok: true,
        error: null,
        testTypes: [{ name: 'SelfCheck', summary: 'Both instruments answer', abortGraceSeconds: 5 }],
    }],
    current: {
        testId: 123,
        userId: 4,
        family: 'Dummy',
        testType: 'VoltageSweep',
        phase: EpicTestProcessingPhase.Running,
        acceptedAt: '2026-12-12T10:00:00.000Z',
        progress: { step: 2, totalSteps: 19, percent: 10.5, message: '15 V', at: '2026-12-12T10:00:02.000Z' },
    },
    last: {
        testId: 122,
        resultStatus: EpicSvtTestResultStatus.Success,
        message: 'SelfCheck SUCCESS: Both instruments answer',
        finishedAt: '2026-12-12T09:59:00.000Z',
    },
}

describe('the shapes of the contract', () => {

    const state = new SvtTestProcessingAgentStateService(configService).snapshot()

    it('accept the state of the agent as it starts, and the state of the plan with every part filled', () => {
        expect(shapeOfState.problems(state, 'state')).toEqual([])
        expect(shapeOfState.problems(FULL, 'state')).toEqual([])
    })

    it('find a key that is missing, one that is not in the contract, a wrong type, and keys out of order', () => {
        const { last: _last, ...withoutLast } = state
        expect(shapeOfState.problems(withoutLast, 'state')).toEqual(['state.last is missing'])
        expect(shapeOfState.problems({ ...state, extra: 1 }, 'state')).toEqual(['state.extra is not a key of the contract'])
        expect(shapeOfState.problems({ ...state, seq: '1' }, 'state')).toEqual(['state.seq must be an integer, not "1"'])
        expect(shapeOfState.problems({ ...state, db: { ...state.db, reachable: null } }, 'state'))
            .toEqual(['state.db.reachable must be true or false, not null'])
        expect(shapeOfState.problems({ ...state, sentAt: '2026-12-12 14:00' }, 'state'))
            .toEqual(['state.sentAt must be an ISO 8601 date-time in UTC, not "2026-12-12 14:00"'])
        expect(shapeOfState.problems({ ...FULL, current: { ...FULL.current, phase: 'done' } }, 'state'))
            .toEqual(['state.current.phase must be one of starting, running, aborting, recording, not "done"'])
        expect(shapeOfState.problems({ ...FULL, last: { ...FULL.last, resultStatus: 'OK' } }, 'state'))
            .toEqual([expect.stringMatching(/^state\.last\.resultStatus must be one of SUCCESS, /)])
        const { seq, ...rest } = state
        expect(shapeOfState.problems({ ...rest, seq }, 'state')).toEqual(
            [expect.stringMatching(/^state must have its keys in the order testSetupId, seq, /)],
        )
    })

    it('check the envelope of a reply and the data of a Success of each of the three messages', () => {
        expect(svtTestProcessingAgentReplyProblems('GetState', successReply('GetStateReply', { state }))).toEqual([])
        expect(svtTestProcessingAgentReplyProblems('StartTest', successReply('StartTestReply', {
            testId: 123,
            acceptedAt: '2026-12-12T10:00:00.000Z',
        }))).toEqual([])
        const aborting = successReply('AbortTestReply', { testId: 123, phase: 'aborting' })
        expect(svtTestProcessingAgentReplyProblems('AbortTest', aborting)).toEqual([])
        const locked = failureReply('StartTestReply', EpicTestProcessingReplyStatus.Locked, 'busy')
        expect(svtTestProcessingAgentReplyProblems('StartTest', locked)).toEqual([])
        expect(svtTestProcessingAgentReplyProblems('GetState', successReply('GetStateReply', { state: { ...state, seq: -0.5 } })))
            .toEqual(['reply.data.state.seq must be an integer, not -0.5'])
        expect(svtTestProcessingAgentReplyProblems('AbortTest', successReply('AbortReply', { testId: 1, phase: 'gone' }))).toEqual([
            'reply.type must be AbortTestReply, not AbortReply',
            'reply.data.phase must be one of starting, running, aborting, recording, not "gone"',
        ])
        const wrong = { type: 'GetStateReply', status: 'Conflict', data: {}, error: { code: 400, message: '' } }
        expect(svtTestProcessingAgentReplyProblems('GetState', wrong)).toEqual([
            'reply.error.code must be 409 for Conflict, not 400',
            'reply.data must be null for Conflict',
            'reply.error.message must say why for Conflict',
        ])
        expect(svtTestProcessingAgentReplyProblems('ExecuteCommand', successReply('ExecuteCommandReply', {})))
            .toEqual(['ExecuteCommand is not a request type of the contract'])
        expect(
            svtTestProcessingAgentReplyProblems(
                'GetState',
                { status: 'Success', type: 'GetStateReply', data: null, error: { code: 0, message: '' } },
            ),
        )
            .toEqual([expect.stringMatching(/^reply must have its keys in the order type, status, data, error/)])
    })

    it('has a shape for the data of the reply of every request type of the contract, and of nothing else', () => {
        expect(Object.keys(SVT_TEST_PROCESSING_AGENT_REPLY_DATA_SHAPES)).toEqual([...SvtTestProcessingAgentKafka.REQUEST_TYPES])
    })

    it('check the value of a state event: its type and its state, in this order', () => {
        expect(shapeOfStateEvent.problems({ type: 'TestSetupState', data: { state } }, 'event')).toEqual([])
        expect(shapeOfStateEvent.problems({ type: 'WpMachineState', data: { state } }, 'event'))
            .toEqual(['event.type must be one of TestSetupState, not "WpMachineState"'])
    })

})
