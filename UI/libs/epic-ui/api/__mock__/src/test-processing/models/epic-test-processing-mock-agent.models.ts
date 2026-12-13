import { HttpStatusCode } from '@angular/common/http'
import { BehaviorSubject, defer, delay, ignoreElements, interval, map, merge, Observable, of, share, tap, throwError } from 'rxjs'
import {
    EpicSvtTest,
    EpicSvtTestResultStatus,
    EpicSvtTestType,
    EpicTestProcessingAbortResult,
    EpicTestProcessingCurrentTest,
    EpicTestProcessingPhase,
    EpicTestProcessingSetupState,
    EpicTestProcessingState,
} from 'svt-ts-types'

import { EpicTestProcessingMock } from './epic-test-processing.mock.models'

import Mock = EpicTestProcessingMock


/** What a pretend agent writes into the "DB": the start and the finish of a test, as `UpdateSvtTestStart` and `UpdateSvtTestFinish`. */
export type EpicTestProcessingMockRecorder = {
    recordStart(testId: number, startedAt: string): void
    recordFinish(testId: number, finish: Pick<EpicSvtTest, 'finishedAt' | 'pathToResult' | 'testResultStatus' | 'resultMessage'>): void
}

/** What a pretend agent reads of a test that the BFF found: the test and its test type. */
export type EpicTestProcessingMockTest = {
    test: Pick<EpicSvtTest, 'id' | 'startedAt' | 'testResultStatus'>
    testType: Pick<EpicSvtTestType, 'name' | 'family' | 'familyTestType'>
}

type EpicTimer = ReturnType<typeof setTimeout>

/**
 * The pretend agent of one test setup in the mock mode, in memory, with the Dummy tool. It sends its state at every change
 * and every 5 s while somebody listens (`setupStates$`), and runs one test at a time: `starting` for 1 s, `running` for
 * 10 steps of 1 s each with a progress, `recording` for 0.5 s, then the finish `SUCCESS` in the "DB" (`recorder`), and
 * the test in `last`. An abort while `starting` cancels at once (`CANCELLED`, `Cancelled before the test started`); while
 * `running` it is `aborting` for 1.5 s, then `CANCELLED` with the steps done. It checks what the agent checks after it
 * read the test, in its order and with its texts and statuses: a busy setup (423), a test that ran (409), no family
 * (409), no tool of the family or a tool that cannot run tests (503: a person corrects them at the setup, #486), a test
 * type that the tool does not have (409); an abort of a test that does not run here is 409. Only the pretend Supervisor
 * starts a test (#490); an abort comes from the route of the BFF or from the pretend Supervisor.
 */
export class EpicTestProcessingMockAgent {

    /** The state now, then every change and every 5 s while somebody listens. */
    readonly setupStates$: Observable<EpicTestProcessingSetupState>
    /** The state document now, then every new one (the changes, and the timer while somebody listens to `setupStates$`). */
    readonly states$: Observable<EpicTestProcessingState>

    protected readonly state$: BehaviorSubject<EpicTestProcessingState>
    protected timer: EpicTimer | null = null

    constructor(
        readonly testSetupId: number,
        protected readonly recorder: EpicTestProcessingMockRecorder,
        startedAt = new Date().toISOString(),
    ) {
        this.state$ = new BehaviorSubject(Mock.newState(testSetupId, {}, startedAt))
        this.states$ = this.state$.asObservable()
        const ticks$ = interval(Mock.PERIOD_MS)
            .pipe(
                tap(() => this.update({})),
                ignoreElements(),
                share(),
            )
        this.setupStates$ = merge(
            this.state$.pipe(map((state) => this.toSetupState(state))),
            ticks$,
        )
    }

    get state(): EpicTestProcessingState {
        return this.state$.getValue()
    }

    /** `GET .../setups/:id/state` and an item of `GET .../setups`: the state now, online. */
    currentSetupState(): EpicTestProcessingSetupState {
        return this.toSetupState(this.state)
    }

    /** `StartTest`, after the agent read the test and its test type: the checks of the agent, then the run. */
    start(found: EpicTestProcessingMockTest, userId: number): Observable<Mock.StartResult> {
        return defer(() => {
            const refusal = this.startRefusal(found)
            if (refusal) {
                return throwError(() => Mock.httpError(refusal.status, refusal.message))
            }
            const testId = found.test.id
            const acceptedAt = new Date().toISOString()
            this.recorder.recordStart(testId, acceptedAt)
            this.update({
                current: {
                    testId,
                    userId,
                    family: found.testType.family!,
                    testType: found.testType.familyTestType!,
                    phase: EpicTestProcessingPhase.Starting,
                    acceptedAt,
                    progress: null,
                },
            })
            this.schedule(Mock.STARTING_MS, () => this.step(1))
            return of<Mock.StartResult>({ testId, testSetupId: this.testSetupId, acceptedAt })
                .pipe(
                    delay(Mock.DELAY_MS),
                )
        })
    }

    /** `AbortTest`: 409 when the test does not run here; else the phase it left (`recording`, `aborting`, or as it was). */
    abort(testId: number): Observable<EpicTestProcessingAbortResult> {
        return defer(() => {
            const current = this.state.current
            if (current?.testId !== testId) {
                return throwError(() => Mock.httpError(HttpStatusCode.Conflict, Mock.TEXT.notRunning(testId, this.testSetupId)))
            }
            if (current.phase === EpicTestProcessingPhase.Starting) {
                this.setPhase(EpicTestProcessingPhase.Recording)
                this.schedule(Mock.RECORDING_MS, () => this.finish(EpicSvtTestResultStatus.Cancelled, Mock.TEXT.cancelledBeforeStart))
            }
            else if (current.phase === EpicTestProcessingPhase.Running) {
                this.setPhase(EpicTestProcessingPhase.Aborting)
                const done = current.progress?.step ?? 0
                this.schedule(Mock.ABORTING_MS, () => {
                    this.setPhase(EpicTestProcessingPhase.Recording)
                    this.schedule(Mock.RECORDING_MS, () => this.finish(
                        EpicSvtTestResultStatus.Cancelled,
                        Mock.TEXT.cancelled(current.testType, done, Mock.STEPS),
                    ))
                })
            }
            return of<EpicTestProcessingAbortResult>({ testId, testSetupId: this.testSetupId, phase: this.state.current!.phase })
                .pipe(
                    delay(Mock.DELAY_MS),
                )
        })
    }

    /** Ends the timer of a run (the mock agents are left). */
    stop(): void {
        if (this.timer !== null) {
            clearTimeout(this.timer)
            this.timer = null
        }
    }

    /** The first check of the agent that the test fails, in the order of the contract (steps 4, 7, 8, 9, 10), or `null`. */
    protected startRefusal({ test, testType }: EpicTestProcessingMockTest): { status: number; message: string } | null {
        const running = this.state.current
        if (running) {
            return { status: HttpStatusCode.Locked, message: Mock.TEXT.busy(this.testSetupId, running.testId) }
        }
        if (test.startedAt) {
            return { status: HttpStatusCode.Conflict, message: Mock.TEXT.started(test.id) }
        }
        if (test.testResultStatus) {
            return { status: HttpStatusCode.Conflict, message: Mock.TEXT.hasResult(test.id) }
        }
        if (!testType.family || !testType.familyTestType) {
            return { status: HttpStatusCode.Conflict, message: Mock.TEXT.noFamily(testType.name) }
        }
        const tool = this.state.tools.find((item) => item.family === testType.family)
        if (!tool) {
            return { status: HttpStatusCode.ServiceUnavailable, message: Mock.TEXT.noTool(this.testSetupId, testType.family) }
        }
        if (!tool.ok) {
            return { status: HttpStatusCode.ServiceUnavailable, message: Mock.TEXT.toolNotOk(testType.family, tool.error ?? 'no reason') }
        }
        const names = tool.testTypes.map((item) => item.name)
        if (!names.includes(testType.familyTestType)) {
            return {
                status: HttpStatusCode.Conflict,
                message: Mock.TEXT.noTestType(testType.family, testType.familyTestType, testType.name, names),
            }
        }
        return null
    }

    /** One step of the pretend tool: its progress, then the next step, or `recording` and the finish after the last. */
    protected step(step: number): void {
        const current = this.state.current
        if (!current) {
            return
        }
        this.updateCurrent({
            phase: EpicTestProcessingPhase.Running,
            progress: {
                step,
                totalSteps: Mock.STEPS,
                percent: Math.round(100 * step / Mock.STEPS),
                message: Mock.TEXT.progress(step),
                at: new Date().toISOString(),
            },
        })
        if (step < Mock.STEPS) {
            this.schedule(Mock.STEP_MS, () => this.step(step + 1))
            return
        }
        this.schedule(Mock.STEP_MS, () => {
            this.setPhase(EpicTestProcessingPhase.Recording)
            this.schedule(Mock.RECORDING_MS, () => this.finish(
                EpicSvtTestResultStatus.Success,
                Mock.TEXT.success(current.testType, Mock.STEPS),
            ))
        })
    }

    /** The finish in the "DB" first, then the setup is free and `last` names the test, as the agent does. */
    protected finish(resultStatus: EpicSvtTestResultStatus, message: string): void {
        const current = this.state.current
        if (!current) {
            return
        }
        const finishedAt = new Date().toISOString()
        this.recorder.recordFinish(current.testId, {
            finishedAt,
            pathToResult: Mock.pathOf(current.testId),
            testResultStatus: resultStatus,
            resultMessage: message,
        })
        this.update({ current: null, last: { testId: current.testId, resultStatus, message, finishedAt } })
    }

    protected setPhase(phase: EpicTestProcessingPhase): void {
        this.updateCurrent({ phase })
    }

    protected updateCurrent(change: Partial<EpicTestProcessingCurrentTest>): void {
        const current = this.state.current
        if (current) {
            this.update({ current: { ...current, ...change } })
        }
    }

    /** A new state document: the next `seq`, sent now. */
    protected update(change: Partial<EpicTestProcessingState>): void {
        const state = this.state
        this.state$.next({ ...state, ...change, seq: state.seq + 1, sentAt: new Date().toISOString() })
    }

    protected schedule(ms: number, next: () => void): void {
        this.stop()
        this.timer = setTimeout(() => {
            this.timer = null
            next()
        }, ms)
    }

    protected toSetupState(state: EpicTestProcessingState): EpicTestProcessingSetupState {
        return { testSetupId: this.testSetupId, online: true, receivedAt: state.sentAt, state }
    }

}
