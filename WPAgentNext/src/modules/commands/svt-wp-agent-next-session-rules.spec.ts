// @vitest-environment node
import { SvtUserRole } from 'svt-ts-types'

import {
    SVT_WP_AGENT_NEXT_MANUAL_PROCESS,
    svtWpAgentNextCheckSession,
    svtWpAgentNextIsManualProcess,
    svtWpAgentNextOpenOutcome,
    svtWpAgentNextSessionIdOf,
    svtWpAgentNextTakeOverLevel,
} from './svt-wp-agent-next-session-rules'


const MANUAL = { id: 88, userId: 12, process: 'Manual' }
const EXCLUSIVE = { id: 88, userId: 12, process: 'Measurement 1' }
const OTHER = { id: 88, userId: 13, process: 'Manual' }

describe('the rules of manual and exclusive sessions (#459)', () => {

    it('has one manual process, Manual, compared exactly', () => {
        expect(SVT_WP_AGENT_NEXT_MANUAL_PROCESS).toBe('Manual')
        expect(svtWpAgentNextIsManualProcess('Manual')).toBe(true)
        for (const process of ['manual', 'MANUAL', 'Manual 1', 'Measurement 1']) {
            expect(svtWpAgentNextIsManualProcess(process), process).toBe(false)
        }
    })

    it('reads sessionId: an integer from 1 to 2147483647; absent or null is none; anything else is not a session id', () => {
        expect(svtWpAgentNextSessionIdOf({})).toEqual({ ok: true, sessionId: null })
        expect(svtWpAgentNextSessionIdOf({ sessionId: null })).toEqual({ ok: true, sessionId: null })
        expect(svtWpAgentNextSessionIdOf({ sessionId: undefined })).toEqual({ ok: true, sessionId: null })
        expect(svtWpAgentNextSessionIdOf({ sessionId: 1 })).toEqual({ ok: true, sessionId: 1 })
        expect(svtWpAgentNextSessionIdOf({ sessionId: 2147483647 })).toEqual({ ok: true, sessionId: 2147483647 })
        for (const value of [0, -1, 1.5, 2147483648, Number.NaN, Infinity, '7', '', true, false, {}, [], [7]]) {
            expect(svtWpAgentNextSessionIdOf({ sessionId: value }), JSON.stringify(value)).toEqual({ ok: false })
        }
    })

    it('answers the check session by its table', () => {
        expect(svtWpAgentNextCheckSession(null, 12, null)).toBe('none')
        expect(svtWpAgentNextCheckSession(null, 12, 88)).toBe('none')
        expect(svtWpAgentNextCheckSession(OTHER, 12, null)).toBe('otherUser')
        expect(svtWpAgentNextCheckSession(OTHER, 12, 88)).toBe('otherUser')
        expect(svtWpAgentNextCheckSession(MANUAL, null, null)).toBe('otherUser')
        expect(svtWpAgentNextCheckSession(MANUAL, 12, null)).toBe('passes')
        expect(svtWpAgentNextCheckSession(MANUAL, 12, 88)).toBe('passes')
        expect(svtWpAgentNextCheckSession(MANUAL, 12, 89)).toBe('otherId')
        expect(svtWpAgentNextCheckSession(EXCLUSIVE, 12, 88)).toBe('passes')
        expect(svtWpAgentNextCheckSession(EXCLUSIVE, 12, 89)).toBe('otherId')
        expect(svtWpAgentNextCheckSession(EXCLUSIVE, 12, null)).toBe('needsId')
        expect(svtWpAgentNextCheckSession({ ...MANUAL, process: 'manual' }, 12, null)).toBe('needsId')
    })

    it('answers OpenSession and TakeOverSession by their table: an open session is returned only Manual to Manual', () => {
        expect(svtWpAgentNextOpenOutcome(null, 12, 'Manual')).toBe('open')
        expect(svtWpAgentNextOpenOutcome(null, 12, 'Measurement 1')).toBe('open')
        expect(svtWpAgentNextOpenOutcome(MANUAL, 12, 'Manual')).toBe('return')
        expect(svtWpAgentNextOpenOutcome(MANUAL, 12, 'Measurement 1')).toBe('own')
        expect(svtWpAgentNextOpenOutcome(EXCLUSIVE, 12, 'Manual')).toBe('own')
        expect(svtWpAgentNextOpenOutcome(EXCLUSIVE, 12, 'Measurement 1')).toBe('own')
        expect(svtWpAgentNextOpenOutcome(OTHER, 12, 'Manual')).toBe('otherUser')
        expect(svtWpAgentNextOpenOutcome({ ...OTHER, process: 'Measurement 1' }, 12, 'Measurement 1')).toBe('otherUser')
    })

    it('asks Expert to take over only the session of another user (decision 6)', () => {
        expect(svtWpAgentNextTakeOverLevel(null, 12)).toBe(SvtUserRole.User)
        expect(svtWpAgentNextTakeOverLevel(MANUAL, 12)).toBe(SvtUserRole.User)
        expect(svtWpAgentNextTakeOverLevel(EXCLUSIVE, 12)).toBe(SvtUserRole.User)
        expect(svtWpAgentNextTakeOverLevel(OTHER, 12)).toBe(SvtUserRole.Expert)
        expect(svtWpAgentNextTakeOverLevel(OTHER, null)).toBe(SvtUserRole.Expert)
    })

})
