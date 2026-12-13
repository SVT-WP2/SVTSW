import { HttpErrorResponse, HttpStatusCode } from '@angular/common/http'
import { inject, Injectable, Injector, OnDestroy } from '@angular/core'
import { EpicSvtTestSetupConfigsApiClient, toEpicApiErrorMessage } from 'epic-ui/api'
import {
    BehaviorSubject,
    catchError,
    defer,
    delay,
    filter,
    finalize,
    forkJoin,
    ignoreElements,
    interval,
    map,
    merge,
    Observable,
    of,
    share,
    Subject,
    Subscription,
    switchMap,
    take,
    tap,
    throwError,
} from 'rxjs'
import {
    EpicSupervisorSetup,
    EpicSupervisorSetupHold,
    EpicSupervisorSetupPhase,
    EpicSupervisorState,
    EpicSupervisorStateReceived,
    EpicSupervisorTestOutcome,
    EpicSupervisorTestResult,
    EpicSupervisorTestsResult,
    EpicSvtTest,
    EpicSvtTestResultStatus,
    EpicSvtTestStatus,
    EpicTestProcessingState,
    SvtAuthUser,
} from 'svt-ts-types'

import { EpicSvtTestsMockDb } from '../../svt-tests'
import { EpicTestProcessingMock, EpicTestProcessingMockAgents } from '../../test-processing'
import { EpicSupervisorMock } from '../models'

import Mock = EpicSupervisorMock


/** A waiting test of the last read of the queue, with its setup. */
type EpicSupervisorMockQueueItem = {
    testSetupId: number
    testId: number
}

/** What the loop of one setup does now. */
type EpicSupervisorMockLoop = {
    /** The test of a `StartTest` that waits for its answer. */
    starting: number | null
    /**
     * Why the first waiting test does not start now: a busy setup (`Locked`, until the next state of the agent), or a
     * "later" (400, 500, 503, no answer: until the start is tried again after `RETRY_MS`). The hold stays until the next
     * start is sent, so that the state shows its reason (and its `since`) also while the queue is read for the retry.
     */
    hold: { reason: string; until: 'agent' | 'retry' } | null
    retry: ReturnType<typeof setTimeout> | null
    /** The wait of a "later" has ended: the next read may start the first test again. */
    retryDue: boolean
}

/** The statuses of a refusal of `StartTest` that mean "this test will not start as it is" (D14 of #471). */
const REFUSED_FOR_GOOD: readonly number[] = [
    HttpStatusCode.Unauthorized,
    HttpStatusCode.Forbidden,
    HttpStatusCode.NotFound,
    HttpStatusCode.Conflict,
]

/**
 * The pretend Supervisor of the mock mode (D16 of #471: no mock Supervisor service; a Supervisor in the browser, next to
 * the pretend agents of the test setups), with the rules of `SVTSupervisor/docs/messages.md` §3 and §4:
 *
 * - **The queue** is in the mock tests (`EpicSvtTestsMockDb`): `run` queues a Pending test (`queuedAt`, the user, as
 *   `QueueSvtTests`); `cancel` ends a waiting test with `CANCELLED` (`Cancelled in the queue by user <id>`, as
 *   `FinishQueuedSvtTests`), and aborts a running one through the pretend agent of its setup. Each answers one item per
 *   test, with the texts of the real Supervisor.
 * - **The loop of a setup** starts the first waiting test (by `queuedAt`, then the id) when the pretend agent of the setup
 *   is free, with the user who queued it (`EpicTestProcessingMockAgents.start`). A refusal that means "this test will not
 *   start" (401, 403, 404, 409) ends the test with `ERROR` and the reason (`The agent of test setup <m> refused the test:
 *   <message>`), and the next test starts; `423` waits for the next state of the agent; 503 and the other statuses keep
 *   the queue with the message as the reason of the hold, and try again after 10 s. A setup without a pretend agent (3, 4)
 *   keeps its queue: `No agent of test setup <m> was seen since the Supervisor started`.
 * - **The state** (`EpicSupervisorState`) after every change and every 5 s while somebody listens (`states`); it travels in
 *   the mock of the stream of the test setups as the event `supervisor` does in the real one (`received`).
 *
 * It starts with its first use (a page that opens the stream, a request) and runs while the app runs: then it starts the
 * tests that wait in the mock data. The pretend agents do not check the user; every mock user has the role `User` or
 * above. Not pretended: a Supervisor that does not run (the BFF's `503`s), the DB agent away, a standby instance.
 */
@Injectable({ providedIn: 'root' })
export class EpicSupervisorMockSupervisor implements OnDestroy {

    protected readonly db = inject(EpicSvtTestsMockDb)
    protected readonly agents = inject(EpicTestProcessingMockAgents)
    protected readonly injector = inject(Injector)

    protected readonly startedAt = new Date().toISOString()
    protected readonly state$: BehaviorSubject<EpicSupervisorState>
    protected readonly ticks$: Observable<never>
    protected readonly subscriptions = new Subscription()
    protected readonly loops = new Map<number, EpicSupervisorMockLoop>()
    /** The tests that a `cancel` being served names, with the number of such calls: the loops start none of them. */
    protected readonly noted = new Map<number, number>()
    /** The reason and the start of the hold of each setup, so that `since` stays while the reason stays. */
    protected readonly holdSince = new Map<number, { reason: string; since: string }>()
    /** A start ended (accepted or refused): a `cancel` that waits for it goes on. */
    protected readonly startEnded = new Subject<void>()
    /** The current and the last test that each pretend agent showed in its last state: what frees a setup. */
    protected readonly agentTests = new Map<number, string>()

    protected queue: EpicSupervisorMockQueueItem[] = []
    protected readAt: string | null = null
    protected started = false
    protected reading = false
    protected readAgain = false
    protected destroyed = false

    constructor() {
        this.state$ = new BehaviorSubject<EpicSupervisorState>(this.documentNow(0))
        this.ticks$ = interval(Mock.PERIOD_MS)
            .pipe(
                tap(() => this.publish(true)),
                ignoreElements(),
                share(),
            )
    }

    /** What the BFF would know of it now: a running Supervisor and its last state. */
    received(): EpicSupervisorStateReceived {
        this.start()
        return this.toReceived(this.state$.getValue())
    }

    /** The state now, then every change and every 5 s while somebody listens: the events `supervisor` of the stream. */
    states(): Observable<EpicSupervisorStateReceived> {
        return defer(() => {
            this.start()
            return merge(
                this.state$.pipe(map((state) => this.toReceived(state))),
                this.ticks$,
            )
        })
    }

    /**
     * `RunTests` of the user (`POST /api/supervisor/tests/run`): one item per test, in the order of the request; a Pending
     * test is queued, any other is refused with the text of the Supervisor. The ids are checked as the BFF does (`400`).
     */
    run(user: SvtAuthUser | null, testIds: number[]): Observable<EpicSupervisorTestsResult> {
        return defer(() => {
            this.start()
            const refusal = this.requestRefusal('RunTests', user, testIds)
            if (refusal) {
                return throwError(() => refusal)
            }
            return this.setupIdOfConfig()
                .pipe(
                    map((setupIdOf) => {
                        const queuedAt = new Date().toISOString()
                        return { items: testIds.map((testId) => this.queueOne(testId, queuedAt, user!, setupIdOf)) }
                    }),
                    tap(() => this.read()),
                    delay(Mock.DELAY_MS),
                )
        })
    }

    /**
     * `CancelTests` of the user (`POST /api/supervisor/tests/cancel`): one item per test, in the order of the request. A
     * waiting test ends with `CANCELLED`; a running test is aborted through the pretend agent of its setup (`aborting`, or
     * `refused` with the text of the agent); a test whose start is on its way waits for the answer of the start first. No
     * loop starts a test of the request while it is served.
     */
    cancel(user: SvtAuthUser | null, testIds: number[]): Observable<EpicSupervisorTestsResult> {
        return defer(() => {
            this.start()
            const refusal = this.requestRefusal('CancelTests', user, testIds)
            if (refusal) {
                return throwError(() => refusal)
            }
            testIds.forEach((testId) => this.noted.set(testId, (this.noted.get(testId) ?? 0) + 1))
            return this.startsEndedOf(testIds)
                .pipe(
                    switchMap(() => this.setupIdOfConfig()),
                    switchMap((setupIdOf) => {
                        const finishedAt = new Date().toISOString()
                        // the waiting tests end first, all of them; then the aborts go at the same time
                        const items = testIds.map((testId) => this.cancelOne(testId, finishedAt, user!, setupIdOf))
                        return forkJoin(items)
                    }),
                    map((items) => ({ items })),
                    finalize(() => {
                        testIds.forEach((testId) => {
                            const count = (this.noted.get(testId) ?? 1) - 1
                            if (count > 0) {
                                this.noted.set(testId, count)
                            }
                            else {
                                this.noted.delete(testId)
                            }
                        })
                        this.read()
                    }),
                    delay(Mock.DELAY_MS),
                )
        })
    }

    ngOnDestroy(): void {
        this.destroyed = true
        this.subscriptions.unsubscribe()
        this.loops.forEach((loop) => {
            if (loop.retry !== null) {
                clearTimeout(loop.retry)
            }
        })
        this.startEnded.complete()
        this.state$.complete()
    }

    /** At its first use: it follows the states of the pretend agents, and reads the queue. */
    protected start(): void {
        if (this.started || this.destroyed) {
            return
        }
        this.started = true
        this.subscriptions.add(this.agents.agentStates().subscribe((state) => this.onAgentState(state)))
        this.publish()
        this.read()
    }

    /** A state of a pretend agent: a change of its current or last test frees the setup, or makes it busy. */
    protected onAgentState(state: EpicTestProcessingState): void {
        const tests = JSON.stringify([state.current?.testId ?? null, state.last?.testId ?? null, state.last?.finishedAt ?? null])
        if (this.agentTests.get(state.testSetupId) === tests) {
            return
        }
        this.agentTests.set(state.testSetupId, tests)
        const loop = this.loopOf(state.testSetupId)
        if (loop.hold?.until === 'agent') {
            loop.hold = null
        }
        this.publish()
        this.read()
    }

    /** One read of the queue at a time; a request meanwhile makes one more read after it. Then the loops decide. */
    protected read(): void {
        if (this.destroyed) {
            return
        }
        if (this.reading) {
            this.readAgain = true
            return
        }
        this.reading = true
        this.subscriptions.add(this.setupIdOfConfig().subscribe({
            next: (setupIdOf) => {
                this.queue = this.queueOf(setupIdOf)
                this.readAt = new Date().toISOString()
            },
            complete: () => this.afterRead(),
            error: () => this.afterRead(),
        }))
    }

    protected afterRead(): void {
        this.reading = false
        new Set(this.queue.map((item) => item.testSetupId)).forEach((testSetupId) => this.decide(testSetupId))
        this.publish()
        if (this.readAgain) {
            this.readAgain = false
            this.read()
        }
    }

    /**
     * The rule of a start: the agent of the setup is there and free, nothing is on its way, no hold (or the wait of a
     * "later" has ended), and a test waits.
     */
    protected decide(testSetupId: number): void {
        const loop = this.loopOf(testSetupId)
        const held = loop.hold !== null && !loop.retryDue
        if (loop.starting !== null || held || !this.agents.hasAgent(testSetupId) || this.agents.currentOf(testSetupId)) {
            return
        }
        const [first] = this.waitingOf(testSetupId)
        if (first) {
            this.sendStart(testSetupId, first.testId)
        }
    }

    /** `StartTest` to the pretend agent of the setup, with the user who queued the test (D6 of #471). */
    protected sendStart(testSetupId: number, testId: number): void {
        const loop = this.loopOf(testSetupId)
        loop.starting = testId
        loop.hold = null
        loop.retryDue = false
        this.publish()
        const userId = this.db.find(testId)?.queuedByUserId ?? 0
        this.subscriptions.add(this.agents.start(testSetupId, testId, userId).subscribe({
            next: () => {
                loop.starting = null
                loop.hold = null
                this.startEnded.next()
                this.publish()
                this.read()
            },
            error: (error: unknown) => {
                loop.starting = null
                this.onStartRefused(testSetupId, testId, error)
                this.startEnded.next()
            },
        }))
    }

    /** What a refusal of `StartTest` means (D14 of #471): an end with `ERROR`, a wait for the agent, or a try later. */
    protected onStartRefused(testSetupId: number, testId: number, error: unknown): void {
        const loop = this.loopOf(testSetupId)
        const status = error instanceof HttpErrorResponse ? error.status : 0
        const message = toEpicApiErrorMessage(error, Mock.TEXT.noStartAnswer(testSetupId, testId))
        if (REFUSED_FOR_GOOD.includes(status)) {
            // as the real one: a test that a `CancelTests` being served names gets no ERROR; the cancel ends it (CANCELLED)
            if (!this.noted.has(testId)) {
                const resultMessage = Mock.TEXT.refusedByAgent(testSetupId, message).slice(0, Mock.MAX_RESULT_MESSAGE)
                this.db.recordFinishInQueue(testId, EpicSvtTestResultStatus.Error, resultMessage, new Date().toISOString())
            }
            this.read()
            return
        }
        if (status === HttpStatusCode.Locked) {
            loop.hold = { reason: message, until: 'agent' }
        }
        else {
            loop.hold = { reason: message, until: 'retry' }
            loop.retry = setTimeout(() => {
                loop.retry = null
                loop.retryDue = true
                this.read()
            }, Mock.RETRY_MS)
        }
        this.publish()
    }

    /** One item of `RunTests`: a Pending test is queued; any other test is refused with the reason. */
    protected queueOne(
        testId: number,
        queuedAt: string,
        user: SvtAuthUser,
        setupIdOf: ReadonlyMap<number, number>,
    ): EpicSupervisorTestResult {
        const test = this.db.find(testId)
        if (!test) {
            return this.item(testId, EpicSupervisorTestOutcome.Refused, null, Mock.TEXT.notFound(testId))
        }
        const testSetupId = setupIdOf.get(test.testSetupConfigId) ?? null
        if (this.db.recordQueued(testId, queuedAt, user)) {
            return this.item(testId, EpicSupervisorTestOutcome.Queued, testSetupId, null)
        }
        switch (test.status) {
            case EpicSvtTestStatus.Queued:
                return this.item(testId, EpicSupervisorTestOutcome.Refused, testSetupId, Mock.TEXT.inQueue(testId))
            case EpicSvtTestStatus.Running:
                return this.item(testId, EpicSupervisorTestOutcome.Refused, testSetupId, Mock.TEXT.runs(testId))
            default:
                return this.item(testId, EpicSupervisorTestOutcome.Refused, testSetupId, Mock.TEXT.ended(testId, stateOf(test)))
        }
    }

    /** One item of `CancelTests`: a waiting test ends now; a running one is aborted (the observable gives its item). */
    protected cancelOne(
        testId: number,
        finishedAt: string,
        user: SvtAuthUser,
        setupIdOf: ReadonlyMap<number, number>,
    ): Observable<EpicSupervisorTestResult> {
        const test = this.db.find(testId)
        if (!test) {
            return of(this.item(testId, EpicSupervisorTestOutcome.Refused, null, Mock.TEXT.notFound(testId)))
        }
        const testSetupId = setupIdOf.get(test.testSetupConfigId) ?? null
        if (this.db.recordFinishInQueue(testId, EpicSvtTestResultStatus.Cancelled, Mock.TEXT.cancelledBy(user.id), finishedAt)) {
            return of(this.item(testId, EpicSupervisorTestOutcome.Cancelled, testSetupId, null))
        }
        switch (test.status) {
            case EpicSvtTestStatus.Pending:
                return of(this.item(testId, EpicSupervisorTestOutcome.Refused, testSetupId, Mock.TEXT.notQueuedNow(testId)))
            case EpicSvtTestStatus.Running:
                return this.abortOne(testId, testSetupId)
            default:
                return of(this.item(testId, EpicSupervisorTestOutcome.Refused, testSetupId, Mock.TEXT.endedAlready(testId, stateOf(test))))
        }
    }

    /** `AbortTest` to the pretend agent of the setup of a running test: `aborting`, or `refused` with the text. */
    protected abortOne(testId: number, testSetupId: number | null): Observable<EpicSupervisorTestResult> {
        const abort$ = testSetupId === null ? null : this.agents.abortOn(testSetupId, testId)
        if (!abort$ || testSetupId === null) {
            return of(this.item(testId, EpicSupervisorTestOutcome.Refused, testSetupId, Mock.TEXT.noAgent(testSetupId ?? 0, testId)))
        }
        return abort$.pipe(
            map(() => this.item(testId, EpicSupervisorTestOutcome.Aborting, testSetupId, null)),
            catchError((error: unknown) => of(this.item(
                testId,
                EpicSupervisorTestOutcome.Refused,
                testSetupId,
                toEpicApiErrorMessage(error, Mock.TEXT.abortNoAnswer(testSetupId, testId)),
            ))),
        )
    }

    /** Waits until no loop has a start of these tests on its way. */
    protected startsEndedOf(testIds: number[]): Observable<unknown> {
        const isStarting = () => [...this.loops.values()].some((loop) => loop.starting !== null && testIds.includes(loop.starting))
        return defer(() => isStarting()
            ? this.startEnded.pipe(filter(() => !isStarting()), take(1))
            : of(null))
    }

    /** The refusal of a whole request, as the BFF and the Supervisor answer it: the ids (`400`), no user (`403`). */
    protected requestRefusal(type: string, user: SvtAuthUser | null, testIds: number[]): HttpErrorResponse | null {
        const isId = (testId: unknown) => Number.isInteger(testId) && (testId as number) >= 1 && (testId as number) <= Mock.MAX_ID
        if (!Array.isArray(testIds) || !testIds.length || testIds.length > Mock.MAX_TEST_IDS || !testIds.every(isId)
            || new Set(testIds).size !== testIds.length) {
            return Mock.httpError(HttpStatusCode.BadRequest, [Mock.TEXT.badTestIds])
        }
        return user ? null : Mock.httpError(HttpStatusCode.Forbidden, Mock.TEXT.needsUser(type))
    }

    /** The setup of each setup configuration (the setup of a test is that of its configuration, D4 of #471). */
    protected setupIdOfConfig(): Observable<ReadonlyMap<number, number>> {
        return this.injector.get(EpicSvtTestSetupConfigsApiClient).fetchList()
            .pipe(
                map((configs) => new Map(configs.map((config) => [config.id, config.setupId]))),
            )
    }

    /** The waiting tests of every setup, by `queuedAt`, then the id (`GetSvtTestQueue`). */
    protected queueOf(setupIdOf: ReadonlyMap<number, number>): EpicSupervisorMockQueueItem[] {
        return this.db.tests
            .filter((test) => test.status === EpicSvtTestStatus.Queued && setupIdOf.has(test.testSetupConfigId))
            .sort((left, right) => Date.parse(left.queuedAt!) - Date.parse(right.queuedAt!) || left.id - right.id)
            .map((test) => ({ testSetupId: setupIdOf.get(test.testSetupConfigId)!, testId: test.id }))
    }

    /** The waiting tests of a setup of the last read that still wait, and that no `cancel` being served names. */
    protected waitingOf(testSetupId: number): EpicSupervisorMockQueueItem[] {
        return this.queue.filter((item) => item.testSetupId === testSetupId
            && this.db.find(item.testId)?.status === EpicSvtTestStatus.Queued
            && !this.noted.has(item.testId))
    }

    protected loopOf(testSetupId: number): EpicSupervisorMockLoop {
        let loop = this.loops.get(testSetupId)
        if (!loop) {
            loop = { starting: null, hold: null, retry: null, retryDue: false }
            this.loops.set(testSetupId, loop)
        }
        return loop
    }

    /** A new state document when something changed (or always, for the timer), with the next `seq`. */
    protected publish(always = false): void {
        if (this.destroyed) {
            return
        }
        const kept = this.state$.getValue()
        const next = this.documentNow(kept.seq + 1)
        if (always || withoutTimes(next) !== withoutTimes(kept)) {
            this.state$.next(next)
        }
    }

    /** The state document now (`SVTSupervisor/docs/messages.md` §4). */
    protected documentNow(seq: number): EpicSupervisorState {
        const sentAt = new Date().toISOString()
        const setupIds = new Set([
            ...EpicTestProcessingMock.ONLINE_SETUP_IDS.filter((testSetupId) => this.agents.hasAgent(testSetupId)),
            ...this.queue.map((item) => item.testSetupId).filter((testSetupId) => this.waitingOf(testSetupId).length),
        ])
        const waiting = [...setupIds].reduce((sum, testSetupId) => sum + this.waitingOf(testSetupId).length, 0)
        return {
            seq,
            sentAt,
            supervisor: { version: Mock.VERSION, startedAt: this.startedAt },
            db: { reachable: this.readAt !== null, checkedAt: this.readAt, lastError: null },
            queue: { readAt: this.readAt, waiting },
            setups: [...setupIds].sort((left, right) => left - right).map((testSetupId) => this.setupNow(testSetupId)),
        }
    }

    /** One setup of the state: its agent, its phase and test, its queue, and why its first test waits. */
    protected setupNow(testSetupId: number): EpicSupervisorSetup {
        const agentState = this.agents.stateOf(testSetupId)
        const waiting = this.waitingOf(testSetupId)
        const loop = this.loopOf(testSetupId)
        let phase = EpicSupervisorSetupPhase.Idle
        let testId: number | null = null
        let reason: string | null = null
        let hold: EpicSupervisorSetupHold | null = null
        if (loop.starting !== null) {
            // as the real one: a `starting` shows no hold and leaves its `since` as it is
            phase = EpicSupervisorSetupPhase.Starting
            testId = loop.starting
        }
        else if (agentState?.current) {
            phase = EpicSupervisorSetupPhase.Running
            testId = agentState.current.testId
        }
        else if (waiting.length && !agentState) {
            reason = Mock.TEXT.noAgentSeen(testSetupId)
        }
        else if (waiting.length && loop.hold) {
            reason = loop.hold.reason
        }
        if (reason) {
            phase = EpicSupervisorSetupPhase.Waiting
            hold = { reason, since: this.sinceOf(testSetupId, reason) }
        }
        else if (phase !== EpicSupervisorSetupPhase.Starting) {
            this.holdSince.delete(testSetupId)
        }
        return {
            testSetupId,
            agent: agentState
                ? { seen: true, online: true, lastSeenAt: agentState.sentAt }
                : { seen: false, online: false, lastSeenAt: null },
            phase,
            testId,
            waiting: waiting.length,
            next: waiting.slice(0, Mock.NEXT_LIMIT).map((item) => item.testId),
            hold,
        }
    }

    /** `since` of a hold stays while its reason stays, also over a `starting` in between (`SVTSupervisor/docs/messages.md` §4). */
    protected sinceOf(testSetupId: number, reason: string): string {
        const kept = this.holdSince.get(testSetupId)
        if (kept?.reason === reason) {
            return kept.since
        }
        const since = new Date().toISOString()
        this.holdSince.set(testSetupId, { reason, since })
        return since
    }

    protected item(
        testId: number,
        outcome: EpicSupervisorTestOutcome,
        testSetupId: number | null,
        message: string | null,
    ): EpicSupervisorTestResult {
        return { testId, outcome, testSetupId, message }
    }

    protected toReceived(state: EpicSupervisorState): EpicSupervisorStateReceived {
        return { online: true, receivedAt: state.sentAt, state }
    }

}

/** The state of an ended test, as the Supervisor names it in its texts (`SUCCESS`, `CANCELLED`, ...). */
function stateOf(test: EpicSvtTest): string {
    return test.testResultStatus ?? test.status
}

/** A state document without what changes with every event and makes no event of its own. */
function withoutTimes(state: EpicSupervisorState): string {
    return JSON.stringify({
        db: state.db.reachable,
        queue: state.queue.waiting,
        setups: state.setups.map((setup) => ({ ...setup, agent: { ...setup.agent, lastSeenAt: null } })),
    })
}
