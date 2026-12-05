// @vitest-environment node
import { ConfigService } from '@nestjs/config'

import { SvtWpAgentNextConfig } from '../../config'
import { failureReply, successReply } from '../dispatch'
import { SvtWpAgentNextStateService } from '../state'

import { shapeOfCommand, shapeOfState, svtWpAgentNextReplyProblems } from './svt-wp-agent-next-contract-shapes'


const config: Partial<SvtWpAgentNextConfig> = { machineName: 'WPSIM', version: '0.1.0', toolMock: false }
const configService = { get: (key: keyof SvtWpAgentNextConfig) => config[key] } as unknown as ConfigService<SvtWpAgentNextConfig, true>

describe('the shapes of the contract', () => {

    const state = new SvtWpAgentNextStateService(configService).snapshot()

    it('accept the state of the agent of #428 as it starts', () => {
        expect(shapeOfState.problems(state, 'state')).toEqual([])
    })

    it('find a key that is missing, one that is not in the contract, a wrong type, and keys out of order', () => {
        const { hints: _hints, ...withoutHints } = state
        expect(shapeOfState.problems(withoutHints, 'state')).toEqual(['state.hints is missing'])
        expect(shapeOfState.problems({ ...state, extra: 1 }, 'state')).toEqual(['state.extra is not a key of the contract'])
        expect(shapeOfState.problems({ ...state, seq: '1' }, 'state')).toEqual(['state.seq must be an integer, not "1"'])
        expect(shapeOfState.problems({ ...state, tool: { ...state.tool, restarts: null } }, 'state'))
            .toEqual(['state.tool.restarts must be an integer, not null'])
        expect(shapeOfState.problems({ ...state, unmet: ['session'] }, 'state'))
            .toEqual(['state.unmet[0] must be one of toolRunning, connected, idle, waferLoaded, aligned, not "session"'])
        expect(shapeOfState.problems({ ...state, sentAt: '2026-12-02 14:00' }, 'state'))
            .toEqual(['state.sentAt must be an ISO 8601 date-time in UTC, not "2026-12-02 14:00"'])
        const { seq, ...rest } = state
        expect(shapeOfState.problems({ ...rest, seq }, 'state')).toEqual(
            [expect.stringMatching(/^state must have its keys in the order wpMachineName, seq, /)],
        )
    })

    it('accept a command entry with its optional parameter keys, and refuse an unknown requirement', () => {
        const command = {
            name: 'X',
            origin: 'tool',
            group: 'Other',
            summary: 's',
            level: 'User',
            changesMachine: false,
            movesChuck: false,
            long: false,
            needsConnection: false,
            params: {
                a: { type: 'string', required: false },
                b: { type: 'integer', required: true, minimum: 1, choices: [1, 2], default: 1 },
            },
            requires: ['user', 'role'],
            hints: [],
        }
        expect(shapeOfCommand.problems(command, 'command')).toEqual([])
        expect(shapeOfCommand.problems({ ...command, requires: ['admin'] }, 'command')).toEqual(
            [expect.stringMatching(/^command.requires\[0\] must be one of /)],
        )
        expect(shapeOfCommand.problems({ ...command, level: 'Admin' }, 'command')).toEqual(
            ['command.level must be one of User, Expert, Developer, not "Admin"'],
        )
    })

    it('check the envelope of a reply and the data of a Success', () => {
        expect(svtWpAgentNextReplyProblems('GetState', successReply('GetStateReply', { state }))).toEqual([])
        expect(svtWpAgentNextReplyProblems('GetState', failureReply('GetStateReply', 'Locked' as never, 'held'))).toEqual([])
        expect(svtWpAgentNextReplyProblems('GetState', successReply('GetStateReply', { state: { ...state, seq: -0.5 } })))
            .toEqual(['reply.data.state.seq must be an integer, not -0.5'])
        expect(svtWpAgentNextReplyProblems('OpenSession', successReply('OpenReply', { session: null }))).toEqual([
            'reply.type must be OpenSessionReply, not OpenReply',
            'reply.data.session must be an object, not null',
        ])
        const wrong = { type: 'GetStateReply', status: 'Conflict', data: {}, error: { code: 400, message: '' } }
        expect(svtWpAgentNextReplyProblems('GetState', wrong)).toEqual([
            'reply.error.code must be 409 for Conflict, not 400',
            'reply.data must be null for Conflict',
            'reply.error.message must say why for Conflict',
        ])
        expect(
            svtWpAgentNextReplyProblems(
                'GetState',
                { status: 'Success', type: 'GetStateReply', data: null, error: { code: 0, message: '' } },
            ),
        )
            .toEqual([expect.stringMatching(/^reply must have its keys in the order type, status, data, error/)])
    })

})
