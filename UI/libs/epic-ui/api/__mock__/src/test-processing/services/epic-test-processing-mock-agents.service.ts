import { HttpStatusCode } from '@angular/common/http'
import { inject, Injectable, Injector, OnDestroy } from '@angular/core'
import { EpicSvtTestSetupConfigsApiClient, EpicSvtTestTypeConfigsApiClient, EpicSvtTestTypesApiClient } from 'epic-ui/api'
import { concat, defer, forkJoin, from, merge, Observable, of, skip, switchMap, throwError } from 'rxjs'
import {
    EpicSvtTest,
    EpicSvtTestType,
    EpicTestProcessingAbortResult,
    EpicTestProcessingCurrentTest,
    EpicTestProcessingSetupState,
    EpicTestProcessingState,
} from 'svt-ts-types'

import { EpicSvtTestsMockDb } from '../../svt-tests'
import { EpicTestProcessingMock, EpicTestProcessingMockAgent } from '../models'

import Mock = EpicTestProcessingMock


/**
 * The pretend agents of the test setups in the mock mode, shared by the mock of the routes
 * (`EpicTestProcessingApiClientMock`), the mock of the stream (`EpicTestProcessingEventsClientMock`) and the pretend
 * Supervisor (`EpicSupervisorMockSupervisor`, #490), and what the BFF does in front of them for an abort: a pretend agent
 * for each of the setups 1 and 2 of the mock data, with the Dummy family; the setup 3 seen once and offline since (no
 * agent); the setup 4 never seen. A test is found in the mock tests (`EpicSvtTestsMockDb`), its setup and its test type
 * through the mock clients of the configurations and of the test types (so that a test, a test type or a family made on
 * the pages counts at once). The agents record the start and the finish of a test there. Only the pretend Supervisor
 * starts a test (`start`): the UI has no route that does (#490).
 */
@Injectable({ providedIn: 'root' })
export class EpicTestProcessingMockAgents implements OnDestroy {

    protected readonly db = inject(EpicSvtTestsMockDb)
    protected readonly injector = inject(Injector)
    protected readonly agents = new Map<number, EpicTestProcessingMockAgent>(
        Mock.ONLINE_SETUP_IDS.map((testSetupId) => [testSetupId, new EpicTestProcessingMockAgent(testSetupId, this.db)]),
    )
    protected readonly offline: EpicTestProcessingSetupState = this.offlineSetupState()

    /** `GET .../setups`: every setup the BFF knows, sorted by the setup id. */
    setups(): EpicTestProcessingSetupState[] {
        return [...[...this.agents.values()].map((agent) => agent.currentSetupState()), this.offline]
            .sort((left, right) => left.testSetupId - right.testSetupId)
    }

    /** `GET .../setups/:id/state`: the state of the setup; `online: false` and no state for a setup never seen. */
    setupState(testSetupId: number): EpicTestProcessingSetupState {
        return this.setups().find((item) => item.testSetupId === testSetupId)
            ?? { testSetupId, online: false, receivedAt: null, state: null }
    }

    /** The stream: the states now (sorted by the setup id), then every state of every pretend agent. */
    states(): Observable<EpicTestProcessingSetupState> {
        return defer(() => concat(
            from(this.setups()),
            // each agent gives its state now first: the line above gave it already
            merge(...[...this.agents.values()].map((agent) => agent.setupStates$.pipe(skip(1)))),
        ))
    }

    /**
     * `StartTest { testSetupId, testId }` of the pretend Supervisor, with the user who queued the test: the agent of the
     * setup reads the test (404 when the DB does not have it) and its test type, checks the rest and runs the test. A
     * setup with no agent answers nothing in the real chain; here it is the 503 of the BFF (the pretend Supervisor sends
     * nothing to such a setup). The pretend agents do not check the user: every user of the mock log-in has the role
     * `User` or above, which `StartTest` needs.
     */
    start(testSetupId: number, testId: number, userId: number): Observable<Mock.StartResult> {
        return defer(() => {
            const test = this.db.find(testId)
            if (!test) {
                return throwError(() => Mock.httpError(HttpStatusCode.NotFound, Mock.TEXT.testNotInDb(testId)))
            }
            return this.setupAndTestTypeOf(test)
                .pipe(
                    switchMap(({ testType }) => this.agentOf(testSetupId).start({ test, testType }, userId)),
                )
        })
    }

    /** A pretend agent serves the setup (1 and 2): it is online, and the pretend Supervisor has seen it. */
    hasAgent(testSetupId: number): boolean {
        return this.agents.has(testSetupId)
    }

    /** The state document of the pretend agent of a setup now; `null` for a setup without one. */
    stateOf(testSetupId: number): EpicTestProcessingState | null {
        return this.agents.get(testSetupId)?.state ?? null
    }

    /** The test that the pretend agent of a setup runs (`current`); `null` when it is free or there is no agent. */
    currentOf(testSetupId: number): EpicTestProcessingCurrentTest | null {
        return this.stateOf(testSetupId)?.current ?? null
    }

    /** Every new state document of every pretend agent, as the pretend Supervisor reads their state events. */
    agentStates(): Observable<EpicTestProcessingState> {
        return merge(...[...this.agents.values()].map((agent) => agent.states$.pipe(skip(1))))
    }

    /**
     * `AbortTest { testSetupId, testId }` of the pretend Supervisor (a `CancelTests` of a running test) to the agent of the
     * setup of the test; `null` for a setup without a pretend agent (the Supervisor sends nothing then).
     */
    abortOn(testSetupId: number, testId: number): Observable<EpicTestProcessingAbortResult> | null {
        return this.agents.get(testSetupId)?.abort(testId) ?? null
    }

    /**
     * `POST .../tests/:testId/abort`: the setup whose agent runs the test; else the setup of the test as for `start`,
     * whose agent answers 409 (the test does not run there).
     */
    abort(testId: number): Observable<EpicTestProcessingAbortResult> {
        return defer(() => {
            const running = [...this.agents.values()].find((agent) => agent.state.current?.testId === testId)
            if (running) {
                return running.abort(testId)
            }
            const test = this.db.find(testId)
            if (!test) {
                return throwError(() => Mock.httpError(HttpStatusCode.NotFound, Mock.TEXT.testNotFound(testId)))
            }
            return this.setupAndTestTypeOf(test)
                .pipe(
                    switchMap(({ testSetupId }) => this.agentOf(testSetupId).abort(testId)),
                )
        })
    }

    ngOnDestroy(): void {
        this.agents.forEach((agent) => agent.stop())
    }

    /** The agent of a setup; a setup with no agent online refuses everything as the BFF does (503, nothing is sent). */
    protected agentOf(testSetupId: number): Pick<EpicTestProcessingMockAgent, 'start' | 'abort'> {
        const agent = this.agents.get(testSetupId)
        if (agent) {
            return agent
        }
        const refusal = () => throwError(() => Mock.httpError(HttpStatusCode.ServiceUnavailable, Mock.TEXT.noAgent(testSetupId)))
        return { start: refusal, abort: refusal }
    }

    /** The setup of a test (through its setup configuration) and its test type (through its test type configuration). */
    protected setupAndTestTypeOf(test: EpicSvtTest): Observable<{ testSetupId: number; testType: EpicSvtTestType }> {
        return forkJoin({
            setupConfigs: this.injector.get(EpicSvtTestSetupConfigsApiClient).fetchList(),
            testTypeConfigs: this.injector.get(EpicSvtTestTypeConfigsApiClient).fetchList({ ids: [test.testTypeConfigId] }),
            testTypes: this.injector.get(EpicSvtTestTypesApiClient).fetchList(),
        })
            .pipe(
                switchMap(({ setupConfigs, testTypeConfigs, testTypes }) => {
                    const setupConfig = setupConfigs.find((item) => item.id === test.testSetupConfigId)
                    const testTypeId = testTypeConfigs.find((item) => item.id === test.testTypeConfigId)?.testTypeId
                    const testType = testTypes.find((item) => item.id === testTypeId)
                    if (!setupConfig || !testType) {
                        const message = `The mock data has no setup configuration ${test.testSetupConfigId} or no test type of the `
                            + `configuration ${test.testTypeConfigId} of test ${test.id}`
                        return throwError(() => Mock.httpError(HttpStatusCode.InternalServerError, message))
                    }
                    return of({ testSetupId: setupConfig.setupId, testType })
                }),
            )
    }

    /** The setup that an agent served once: its last state is ten minutes old. */
    protected offlineSetupState(): EpicTestProcessingSetupState {
        const receivedAt = new Date(Date.now() - 10 * 60 * 1000).toISOString()
        const startedAt = new Date(Date.now() - 60 * 60 * 1000).toISOString()
        const state = Mock.newState(Mock.OFFLINE_SETUP_ID, { seq: 42, sentAt: receivedAt }, startedAt)
        return { testSetupId: Mock.OFFLINE_SETUP_ID, online: false, receivedAt, state }
    }

}
