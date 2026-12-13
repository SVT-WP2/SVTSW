import { describe, expect, it } from 'vitest'

import { exitCodeOf, itemLine, replyLines, setupPart, stateLine, supervisorLine } from './lines.mjs'


const AGENT_ONLINE = { seen: true, online: true, lastSeenAt: '2026-12-13T16:00:01.000Z' }

const STATE = {
    seq: 42,
    sentAt: '2026-12-13T16:00:02.100Z',
    supervisor: { version: '0.1.0', startedAt: '2026-12-13T15:00:00.000Z' },
    db: { reachable: true, checkedAt: '2026-12-13T16:00:01.500Z', lastError: null },
    queue: { readAt: '2026-12-13T16:00:01.500Z', waiting: 9 },
    setups: [
        { testSetupId: 1, agent: AGENT_ONLINE, phase: 'running', testId: 96, waiting: 4, next: [104, 114, 122, 132], hold: null },
        {
            testSetupId: 2,
            agent: { seen: true, online: false, lastSeenAt: '2026-12-13T15:59:40.000Z' },
            phase: 'waiting',
            testId: null,
            waiting: 5,
            next: [105, 113, 123, 131, 141],
            hold: { reason: 'The agent of test setup 2 sent no state since 2026-12-13T15:59:40.000Z', since: '2026-12-13T15:59:55.000Z' },
        },
    ],
}

describe('the lines of the replies of run and cancel', () => {

    it('says each test with its setup, its outcome and the message of a refusal', () => {
        expect(itemLine({ testId: 96, outcome: 'queued', testSetupId: 1, message: null })).toBe('test 96 (setup 1): queued')
        expect(itemLine({ testId: 158, outcome: 'cancelled', testSetupId: 1, message: null })).toBe('test 158 (setup 1): cancelled')
        expect(itemLine({ testId: 115, outcome: 'aborting', testSetupId: 2, message: null })).toBe('test 115 (setup 2): aborting')
        expect(itemLine({
            testId: 999, outcome: 'refused', testSetupId: null, message: 'Test 999 is not in the database: check the id of the test',
        })).toBe('test 999 (no setup): refused: Test 999 is not in the database: check the id of the test')
    })

    it('gives one line per item of a Success, in the order of the reply', () => {
        expect(replyLines({
            type: 'RunTestsReply',
            status: 'Success',
            data: {
                items: [
                    { testId: 96, outcome: 'queued', testSetupId: 1, message: null },
                    { testId: 33, outcome: 'refused', testSetupId: 2, message: 'Test 33 runs already' },
                ],
            },
            error: { code: 0, message: '' },
        })).toEqual(['test 96 (setup 1): queued', 'test 33 (setup 2): refused: Test 33 runs already'])
    })

    it('gives one line with the status and the message when the whole request is refused', () => {
        expect(replyLines({
            type: 'CancelTestsReply',
            status: 'Unauthorized',
            data: null,
            error: { code: 401, message: 'CancelTests needs a user: send the header svt_userId' },
        })).toEqual(['CancelTestsReply: Unauthorized (401): CancelTests needs a user: send the header svt_userId'])
    })

    it('exits with 0 only for a Success in which no test is refused', () => {
        const items = (...outcomes) => outcomes.map((outcome, index) => ({ testId: index + 1, outcome, testSetupId: 1, message: null }))
        expect(exitCodeOf({ status: 'Success', data: { items: items('queued', 'queued') } })).toBe(0)
        expect(exitCodeOf({ status: 'Success', data: { items: items('cancelled', 'aborting') } })).toBe(0)
        expect(exitCodeOf({ status: 'Success', data: { items: items('queued', 'refused') } })).toBe(1)
        expect(exitCodeOf({ status: 'Success', data: { state: STATE } })).toBe(0)
        expect(exitCodeOf({ status: 'Unavailable', data: null })).toBe(1)
        expect(exitCodeOf({ status: 'BadRequest', data: null })).toBe(1)
    })

})

describe('the lines of the state', () => {

    it('says the run of the Supervisor', () => {
        expect(supervisorLine(STATE)).toBe('Supervisor 0.1.0, started at 2026-12-13T15:00:00.000Z')
    })

    it('says for each setup its phase, its test, the waiting tests and why the queue waits', () => {
        expect(stateLine(STATE)).toBe(
            '16:00:02 #42  queue: 9 waiting  | setup 1 running test 96, 4 in the queue (104,114,122,132) | setup 2 (agent offline) '
            + 'waiting, 5 in the queue (105,113,123,131,141); held since 15:59:55: The agent of test setup 2 sent no state since '
            + '2026-12-13T15:59:40.000Z',
        )
    })

    it('says an idle setup, a setup without an agent, and shows the first five waiting tests', () => {
        expect(setupPart({ testSetupId: 3, agent: AGENT_ONLINE, phase: 'idle', testId: null, waiting: 0, next: [], hold: null }))
            .toBe('setup 3 idle')
        expect(setupPart({ testSetupId: 3, agent: AGENT_ONLINE, phase: 'starting', testId: 7, waiting: 1, next: [8], hold: null }))
            .toBe('setup 3 starting test 7, 1 in the queue (8)')
        expect(setupPart({
            testSetupId: 4,
            agent: { seen: false, online: false, lastSeenAt: null },
            phase: 'waiting',
            testId: null,
            waiting: 25,
            next: Array.from({ length: 20 }, (_, index) => index + 1),
            hold: { reason: 'No agent of test setup 4 was seen since the Supervisor started', since: '2026-12-13T16:00:00.000Z' },
        })).toBe(
            'setup 4 (no agent seen) waiting, 25 in the queue (1,2,3,4,5,...); held since 16:00:00: No agent of test setup 4 was '
            + 'seen since the Supervisor started',
        )
    })

    it('says when the DB agent does not answer, and when no setup is known', () => {
        expect(stateLine({
            ...STATE,
            db: { reachable: false, checkedAt: null, lastError: null },
            queue: { readAt: null, waiting: 0 },
            setups: [],
        })).toBe('16:00:02 #42  the DB agent does not answer (not asked yet); queue at the last read: 0 waiting  | no setup')
        expect(stateLine({
            ...STATE,
            db: { reachable: false, checkedAt: '2026-12-13T16:00:01.000Z', lastError: 'The DB agent did not answer within 5000 ms' },
            setups: [],
        })).toBe(
            '16:00:02 #42  the DB agent does not answer (The DB agent did not answer within 5000 ms); queue at the last read: 9 '
            + 'waiting  | no setup',
        )
    })

})
