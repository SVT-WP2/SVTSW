import {
    EpicTestProcessingCurrentTest,
    EpicTestProcessingLastTest,
    EpicTestProcessingPhase,
    EpicTestProcessingProgress,
} from 'svt-ts-types'

import { SvtTestProcessingAgentToolClient } from '../tool'

import { SvtTestProcessingAgentCurrentFile, SvtTestProcessingAgentOutcome } from './svt-test-processing-agent-run.models'


/**
 * One test in the slot of the setup (#475): from step 4 of its `StartTest` (or from the `current.json` that a start of
 * the agent found) until its finish is recorded. A plain object: `SvtTestProcessingAgentRuns` changes it and shows it in
 * the state.
 */
export class SvtTestProcessingAgentRun {

    family = ''
    /** The name of the test type inside the tool. */
    testType = ''
    outputDir = ''
    acceptedAt = ''
    /** The time the test gets to end after an abort: `abortGraceSeconds` of its test type plus `abortExtraMs`. */
    abortLimitMs = 0
    /** The `params` of `RunTest`. */
    params: Record<string, unknown> = {}
    /** `null` while its `StartTest` still checks (steps 4 to 12): the test is not in the state yet. */
    phase: EpicTestProcessingPhase | null = null
    progress: EpicTestProcessingProgress | null = null
    /** How the test ended, once that is known (set once). */
    outcome: SvtTestProcessingAgentOutcome | null = null
    /** The instance gave its setup up, or the agent stops: the test is aborted, and its finish is tried once. */
    released = false
    /** A task works on it (the run of the tool, the record of the finish): no second one may start. */
    working = false
    client: SvtTestProcessingAgentToolClient | null = null
    abortTimer?: NodeJS.Timeout
    /** Resolves once {@link outcome} is set. */
    readonly settled: Promise<void>
    private resolveSettled!: () => void
    private wakeUp: (() => void) | null = null

    constructor(readonly testId: number, readonly userId: number) {
        this.settled = new Promise((resolve) => {
            this.resolveSettled = resolve
        })
    }

    /** The run of a test that `current.json` names: its finish is still to be recorded. */
    static fromFile(file: SvtTestProcessingAgentCurrentFile): SvtTestProcessingAgentRun {
        const run = new SvtTestProcessingAgentRun(file.testId, file.userId)
        run.family = file.family
        run.testType = file.testType
        run.outputDir = file.outputDir
        run.acceptedAt = file.acceptedAt
        run.abortLimitMs = file.abortLimitMs ?? 0
        run.phase = EpicTestProcessingPhase.Recording
        if (file.outcome) {
            run.setOutcome(file.outcome)
        }
        return run
    }

    /**
     * The outcome that the agent records instead, when the DB agent refused the one of the tool (`UpdateSvtTestFinish`
     * answered `BadRequest`): the only change of an outcome once it is set.
     */
    replaceOutcome(outcome: SvtTestProcessingAgentOutcome): void {
        this.outcome = outcome
    }

    /** Sets the outcome once; false when it was set already. */
    setOutcome(outcome: SvtTestProcessingAgentOutcome): boolean {
        if (this.outcome) {
            return false
        }
        this.outcome = outcome
        clearTimeout(this.abortTimer)
        this.phase = EpicTestProcessingPhase.Recording
        this.resolveSettled()
        return true
    }

    /** `current` of the state, or `null` while the test is not accepted. */
    get current(): EpicTestProcessingCurrentTest | null {
        if (this.phase === null) {
            return null
        }
        return {
            testId: this.testId,
            userId: this.userId,
            family: this.family,
            testType: this.testType,
            phase: this.phase,
            acceptedAt: this.acceptedAt,
            progress: this.progress,
        }
    }

    /** `last` of the state, once the outcome is known. */
    get last(): EpicTestProcessingLastTest | null {
        return this.outcome && {
            testId: this.testId,
            resultStatus: this.outcome.resultStatus,
            message: this.outcome.message,
            finishedAt: this.outcome.finishedAt,
        }
    }

    /** What `current.json` holds for this test (with the outcome when it is known). */
    get file(): SvtTestProcessingAgentCurrentFile {
        return {
            testId: this.testId,
            family: this.family,
            testType: this.testType,
            outputDir: this.outputDir,
            acceptedAt: this.acceptedAt,
            userId: this.userId,
            abortLimitMs: this.abortLimitMs,
            ...(this.outcome ? { outcome: this.outcome } : {}),
        }
    }

    /** Waits `ms`, or less when {@link wake} is called meanwhile (a release). */
    sleep(ms: number): Promise<void> {
        return this.nap(ms).done
    }

    /**
     * A wait of `ms` that {@link wake} ends early, and that `cancel` ends at once (its timer cleared, so that it keeps
     * nothing alive). Each wait clears only its own wake-up: a wait that ends never takes the wake-up of a later one.
     */
    nap(ms: number): { done: Promise<void>; cancel: () => void } {
        let end!: () => void
        const done = new Promise<void>((resolve) => {
            end = resolve
        })
        let timer: NodeJS.Timeout | undefined = undefined
        const finish = () => {
            clearTimeout(timer)
            if (this.wakeUp === finish) {
                this.wakeUp = null
            }
            end()
        }
        timer = setTimeout(finish, ms)
        this.wakeUp = finish
        return { done, cancel: finish }
    }

    /** Ends the wait of {@link sleep} at once. */
    wake(): void {
        const wakeUp = this.wakeUp
        this.wakeUp = null
        wakeUp?.()
    }

}
