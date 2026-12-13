import { describe, expect, it } from 'vitest'

import { setupLine, stateLine } from './state-lines.mjs'


const STATE = {
    testSetupId: 7,
    seq: 42,
    sentAt: '2026-12-12T10:00:02.100Z',
    agent: { version: '0.1.0', startedAt: '2026-12-12T09:00:00.000Z' },
    db: { reachable: true, checkedAt: '2026-12-12T10:00:00.000Z', lastError: null },
    setup: { found: true, name: 'Dummy bench 1', generalLocation: 'CERN', readAt: '2026-12-12T10:00:00.000Z' },
    tools: [{
        family: 'Dummy', tool: 'dummy-tool', version: '0.1.0', ok: true, error: null,
        testTypes: [{ name: 'SelfCheck', summary: '', abortGraceSeconds: 5 }, { name: 'VoltageSweep', summary: '', abortGraceSeconds: 10 }],
    }],
    current: {
        testId: 123, userId: 4, family: 'Dummy', testType: 'VoltageSweep', phase: 'running', acceptedAt: '2026-12-12T10:00:00.000Z',
        progress: { step: 2, totalSteps: 19, percent: 10.5, message: '15 V', at: '2026-12-12T10:00:02.000Z' },
    },
    last: { testId: 122, resultStatus: 'SUCCESS', message: 'SelfCheck SUCCESS: Both instruments answer', finishedAt: '2026-12-12T09:59:00.000Z' },
}

describe('the lines of run-test.mjs watch', () => {

    it('says the setup, the DB agent and the tools', () => {
        expect(setupLine(STATE)).toBe(
            'Test setup 7: "Dummy bench 1" at CERN; the DB agent answers; tools: Dummy ok (SelfCheck, VoltageSweep)',
        )
        expect(setupLine({
            ...STATE,
            db: { reachable: false, checkedAt: null, lastError: 'The DB client is not ready' },
            setup: { found: false, name: null, generalLocation: null, readAt: null },
            tools: [{ family: 'Dummy', ok: false, error: 'The agent has not asked the tool for its describe yet', testTypes: [] }],
        })).toBe(
            'Test setup 7: not in the DB (or not read yet); the DB agent does not answer (The DB client is not ready); '
            + 'tools: Dummy cannot run tests (The agent has not asked the tool for its describe yet)',
        )
    })

    it('says the test that runs with its progress, and the last test', () => {
        expect(stateLine(STATE)).toBe(
            '10:00:02 #42  test 123 (Dummy VoltageSweep) running 2/19 10.5 % "15 V"  | last: test 122 SUCCESS: SelfCheck SUCCESS: Both instruments answer',
        )
    })

    it('says free when no test holds the setup, and leaves out what a progress does not have', () => {
        expect(stateLine({ ...STATE, current: null, last: null })).toBe('10:00:02 #42  free  | last: none')
        expect(stateLine({
            ...STATE,
            current: { ...STATE.current, phase: 'starting', progress: null },
        })).toContain('test 123 (Dummy VoltageSweep) starting  |')
        expect(stateLine({
            ...STATE,
            current: { ...STATE.current, progress: { step: null, totalSteps: null, percent: null, message: 'warming up', at: '' } },
        })).toContain('running "warming up"  |')
    })

})
