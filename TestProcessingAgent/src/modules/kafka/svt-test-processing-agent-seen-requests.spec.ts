// @vitest-environment node
import { SvtTestProcessingAgentSeenRequests } from './svt-test-processing-agent-seen-requests'


describe('SvtTestProcessingAgentSeenRequests', () => {

    it('takes a new id and refuses it again within 10 minutes', () => {
        let now = 0
        const seen = new SvtTestProcessingAgentSeenRequests(undefined, undefined, () => now)

        expect(seen.take('a')).toBe(true)
        now = 9 * 60_000
        expect(seen.take('a')).toBe(false)
        now = 10 * 60_000
        expect(seen.take('a')).toBe(true)
    })

    it('keeps at most 1000 ids, forgetting the oldest', () => {
        const seen = new SvtTestProcessingAgentSeenRequests(undefined, undefined, () => 0)
        for (let index = 0; index < 1001; index++) {
            expect(seen.take(`id-${index}`)).toBe(true)
        }

        expect(seen.size).toBe(1000)
        expect(seen.take('id-1000')).toBe(false)
        expect(seen.take('id-0')).toBe(true)
    })

})
