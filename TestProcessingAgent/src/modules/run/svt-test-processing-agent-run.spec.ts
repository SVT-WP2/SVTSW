// @vitest-environment node
import { EpicSvtTestResultStatus } from 'svt-ts-types'

import { SvtTestProcessingAgentRun } from './svt-test-processing-agent-run'
import { SVT_TEST_PROCESSING_AGENT_MAX_TIMER_MS, svtTestProcessingAgentAbortLimitMs } from './svt-test-processing-agent-run.models'


/** Whether a wait ends within 0.5 s. */
async function endsSoon(done: Promise<void>): Promise<string> {
    return Promise.race([done.then(() => 'woken'), new Promise<string>((resolve) => setTimeout(() => resolve('waits'), 500))])
}

const OUTCOME = { resultStatus: EpicSvtTestResultStatus.Success, message: 'Run SUCCESS', finishedAt: '2026-12-12T10:00:00.000Z' }

describe('SvtTestProcessingAgentRun', () => {

    afterEach(() => {
        vi.useRealTimers()
    })

    it('takes its outcome once, and is in recording from then on; replaceOutcome changes it', async () => {
        const run = new SvtTestProcessingAgentRun(5, 4)
        expect(run.current).toBeNull()

        expect(run.setOutcome(OUTCOME)).toBe(true)
        expect(run.setOutcome({ ...OUTCOME, resultStatus: EpicSvtTestResultStatus.Error })).toBe(false)

        await run.settled
        expect(run.outcome).toEqual(OUTCOME)
        expect(run.phase).toBe('recording')
        run.replaceOutcome({ ...OUTCOME, message: 'other' })
        expect(run.last).toEqual({ testId: 5, ...OUTCOME, message: 'other' })
        expect(run.file).toMatchObject({ testId: 5, userId: 4, outcome: { message: 'other' } })
    })

    it('ends a wait at wake(), also when an earlier wait ended by its own timer meanwhile', async () => {
        const run = new SvtTestProcessingAgentRun(5, 4)
        const first = run.nap(10)
        const second = run.nap(10_000)
        await first.done

        run.wake()

        expect(await endsSoon(second.done)).toBe('woken')
    })

    it('a wait that ends by its timer does not take the wake-up of a later wait', async () => {
        const run = new SvtTestProcessingAgentRun(5, 4)
        // The first wait is the older one: its timer ends after the second wait began.
        const first = run.nap(20)
        const later = run.nap(10_000)
        await first.done
        const third = run.nap(10_000)

        run.wake()

        expect(await endsSoon(third.done)).toBe('woken')
        later.cancel()
    })

    it('cancel ends a wait at once and clears its timer', async () => {
        vi.useFakeTimers()
        const run = new SvtTestProcessingAgentRun(5, 4)
        const nap = run.nap(10_000)
        expect(vi.getTimerCount()).toBe(1)

        nap.cancel()

        await nap.done
        expect(vi.getTimerCount()).toBe(0)
    })

    it('keeps its abort time in current.json, and takes it back; a file without it gives 0', () => {
        const run = new SvtTestProcessingAgentRun(5, 4)
        run.family = 'Dummy'
        run.testType = 'VoltageSweep'
        run.outputDir = '/data/test-5'
        run.acceptedAt = '2026-12-12T10:00:00.000Z'
        run.abortLimitMs = 15_000

        expect(run.file).toEqual({
            testId: 5, family: 'Dummy', testType: 'VoltageSweep', outputDir: '/data/test-5', acceptedAt: '2026-12-12T10:00:00.000Z',
            userId: 4, abortLimitMs: 15_000,
        })
        expect(SvtTestProcessingAgentRun.fromFile(run.file).abortLimitMs).toBe(15_000)
        const older = run.file
        delete older.abortLimitMs
        expect(SvtTestProcessingAgentRun.fromFile(older).abortLimitMs).toBe(0)
    })

    it('gives an abort the grace of its test type plus abortExtraMs, in whole ms, and never more than a timer can wait', () => {
        expect(svtTestProcessingAgentAbortLimitMs(10, 5000)).toBe(15_000)
        expect(svtTestProcessingAgentAbortLimitMs(1.1, 300)).toBe(1400)
        expect(svtTestProcessingAgentAbortLimitMs(0, 300)).toBe(300)
        // Node fires a timer of more than 2^31 - 1 ms after 1 ms: a grace of 30 days would end every abort at once.
        expect(svtTestProcessingAgentAbortLimitMs(30 * 24 * 3600, 5000)).toBe(SVT_TEST_PROCESSING_AGENT_MAX_TIMER_MS)
        expect(svtTestProcessingAgentAbortLimitMs(Number.MAX_VALUE, 5000)).toBe(SVT_TEST_PROCESSING_AGENT_MAX_TIMER_MS)
    })

})
