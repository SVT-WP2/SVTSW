import {
    SVT_TEST_PROCESSING_AGENT_SEEN_REQUESTS_MAX,
    SVT_TEST_PROCESSING_AGENT_SEEN_REQUESTS_MS,
} from './svt-test-processing-agent-kafka.models'


/**
 * The correlation ids of the requests that the agent took for its test setup, for 10 minutes, at most 1000 of them: the
 * producer of a sender sends a record again when the broker's answer was lost, so one request can be in the topic
 * twice. A request whose id is here is dropped: it is never run twice.
 */
export class SvtTestProcessingAgentSeenRequests {

    /** Each id with the time it was taken, oldest first (a `Map` keeps the order of insertion). */
    private readonly seen = new Map<string, number>()

    constructor(
        private readonly keepMs = SVT_TEST_PROCESSING_AGENT_SEEN_REQUESTS_MS,
        private readonly max = SVT_TEST_PROCESSING_AGENT_SEEN_REQUESTS_MAX,
        private readonly now: () => number = Date.now,
    ) {
    }

    get size(): number {
        return this.seen.size
    }

    /**
     * Takes an id: `true` when it is new (and is now kept), `false` when it was taken in the last 10 minutes. The oldest
     * ids go when there are more than 1000.
     */
    take(id: string): boolean {
        const now = this.now()
        this.forgetOld(now)
        if (this.seen.has(id)) {
            return false
        }
        this.seen.set(id, now)
        while (this.seen.size > this.max) {
            const oldest = this.seen.keys().next().value!
            this.seen.delete(oldest)
        }
        return true
    }

    private forgetOld(now: number): void {
        for (const [id, takenAt] of this.seen) {
            if (now - takenAt < this.keepMs) {
                return
            }
            this.seen.delete(id)
        }
    }

}
