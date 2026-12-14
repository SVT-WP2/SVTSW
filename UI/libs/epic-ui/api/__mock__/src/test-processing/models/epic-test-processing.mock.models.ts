import { HttpErrorResponse } from '@angular/common/http'
import {
    EpicSvtTestResultStatus,
    EpicTestProcessingCurrentTest,
    EpicTestProcessingLastTest,
    EpicTestProcessingPhase,
    EpicTestProcessingState,
    EpicTestProcessingTool,
} from 'svt-ts-types'


/**
 * The data, the times and the texts of the pretend agents of the test setups in the mock mode (`EpicTestProcessingMockAgents`),
 * and a whole state document for the specs (`newState`). The texts are those of the BFF (#477) and of the agent
 * (`TestProcessingAgent/src/modules/run/svt-test-processing-agent-run-texts.ts`), so that the pages show what they show
 * with the real chain. The status of a refusal is the agent's (#486, D14 of #471): 409 for a test that will not start as
 * it is, 423 for a busy setup, 503 for what a person corrects at the setup (no tool of the family, a tool that cannot
 * run tests).
 */
export namespace EpicTestProcessingMock {

    /** The setups of the mock data that a pretend agent serves, each with the Dummy family. */
    export const ONLINE_SETUP_IDS: readonly number[] = [1, 2]

    /** A setup of the mock data whose agent was seen once and is silent now ("Offline since"). */
    export const OFFLINE_SETUP_ID = 3

    /** An active agent sends its state this often, also when nothing changed. */
    export const PERIOD_MS = 5000

    /** From the acceptance of a test to its first step (`starting`). */
    export const STARTING_MS = 1000

    /** The steps of a pretend test, one a second: a run takes about 10 s. */
    export const STEPS = 10
    export const STEP_MS = 1000

    /** From the end of the tool to the finish in the "DB" (`recording`). */
    export const RECORDING_MS = 500

    /** How long the pretend tool takes to end a test after an abort (`aborting`). */
    export const ABORTING_MS = 1500

    /** How long a request of the mock clients takes. */
    export const DELAY_MS = 200

    export const AGENT_VERSION = '0.1.0'

    /** The tool of the Dummy family, as its `describe` names it (`TestTools/Dummy`). */
    export const DUMMY_TOOL: EpicTestProcessingTool = {
        family: 'Dummy',
        tool: 'dummytool',
        version: '0.1.0',
        ok: true,
        error: null,
        testTypes: [
            { name: 'SelfCheck', summary: 'Ask each instrument of the setup whether it answers', abortGraceSeconds: 5 },
            { name: 'VoltageSweep', summary: 'Raise a voltage in steps and record the current at each point', abortGraceSeconds: 10 },
        ],
    }

    export const TEXT = {
        // The BFF (#477): the route of an abort.
        testNotFound: (testId: number) => `Test ${testId} not found`,
        noAgent: (setupId: number) => `No agent serves test setup ${setupId}`,
        // The agent, StartTest (only the pretend Supervisor sends it, #490).
        testNotInDb: (testId: number) => `Test ${testId} is not in the database: check the id of the test`,
        busy: (setupId: number, testId: number) => `Test setup ${setupId} runs test ${testId}: wait until it has ended, or abort it`,
        started: (testId: number) => `Test ${testId} was started already: a test runs once; create a new test to run it again`,
        hasResult: (testId: number) => `Test ${testId} has a result already: a test runs once; create a new test to run it again`,
        noFamily: (testTypeName: string) =>
            `The test type ${JSON.stringify(testTypeName)} has no family: no tool can run it. Set its family and familyTestType`,
        noTool: (setupId: number, family: string) =>
            `Test setup ${setupId} has no tool of the family ${JSON.stringify(family)}: `
            + 'add it to SVT_TEST_PROCESSING_AGENT_TOOLS of its agent',
        toolNotOk: (family: string, error: string) =>
            `The tool of the family ${JSON.stringify(family)} cannot run tests: ${error}. Correct the tool or `
            + 'SVT_TEST_PROCESSING_AGENT_TOOLS, then start the test again',
        noTestType: (family: string, familyTestType: string, testTypeName: string, testTypes: string[]) =>
            `The tool of the family ${JSON.stringify(family)} has no test type ${JSON.stringify(familyTestType)} (it has `
            + `${testTypes.length ? testTypes.join(', ') : 'none'}): `
            + `correct familyTestType of the test type ${JSON.stringify(testTypeName)}`,
        // The agent, AbortTest.
        notRunning: (testId: number, setupId: number) =>
            `Test ${testId} does not run on test setup ${setupId}: it has ended, or it was never started here. See the state of the setup`,
        // The outcomes.
        cancelledBeforeStart: 'Cancelled before the test started',
        success: (testType: string, steps: number) => `${testType} SUCCESS: ${steps} of ${steps} steps`,
        cancelled: (testType: string, steps: number, planned: number) => `${testType} CANCELLED: ${steps} of ${planned} steps`,
        progress: (step: number) => `${step * 10} V`,
    } as const

    /** The output folder of a test, as the agent names it inside its container. */
    export function pathOf(testId: number): string {
        return `/var/lib/svt-test-results/test-${testId}`
    }

    /**
     * A whole state document of the contract: an active agent of a Dummy setup that runs no test, found in the DB, with the
     * Dummy tool. `change` replaces whole keys.
     */
    export function newState(
        testSetupId: number,
        change: Partial<EpicTestProcessingState> = {},
        startedAt = '2026-12-12T08:00:00.000Z',
    ): EpicTestProcessingState {
        return {
            testSetupId,
            seq: 1,
            sentAt: startedAt,
            agent: { version: AGENT_VERSION, startedAt },
            db: { reachable: true, checkedAt: startedAt, lastError: null },
            setup: { found: true, name: `Test setup #${testSetupId}`, generalLocation: 'CERN', readAt: startedAt },
            tools: [DUMMY_TOOL],
            current: null,
            last: null,
            ...change,
        }
    }

    /** A test as `current` shows it: `running` at step 3 of 10 unless `change` says otherwise. */
    export function newCurrent(testId: number, change: Partial<EpicTestProcessingCurrentTest> = {}): EpicTestProcessingCurrentTest {
        return {
            testId,
            userId: 2,
            family: 'Dummy',
            testType: 'VoltageSweep',
            phase: EpicTestProcessingPhase.Running,
            acceptedAt: '2026-12-12T08:00:00.000Z',
            progress: { step: 3, totalSteps: STEPS, percent: 30, message: TEXT.progress(3), at: '2026-12-12T08:00:03.000Z' },
            ...change,
        }
    }

    /** A test as `last` shows it: `SUCCESS` unless `change` says otherwise. */
    export function newLast(testId: number, change: Partial<EpicTestProcessingLastTest> = {}): EpicTestProcessingLastTest {
        return {
            testId,
            resultStatus: EpicSvtTestResultStatus.Success,
            message: TEXT.success('VoltageSweep', STEPS),
            finishedAt: '2026-12-12T08:00:12.000Z',
            ...change,
        }
    }

    /**
     * What a pretend agent answers to `StartTest`: it accepted the test and recorded its start. (The BFF has no route that
     * starts a test since #490: only the pretend Supervisor sends `StartTest`, so the type is the mock's own.)
     */
    export type StartResult = {
        testId: number
        testSetupId: number
        acceptedAt: string
    }

    /** The error body of the BFF with the text of the agent, as `toEpicApiErrorMessage` reads it. */
    export function httpError(status: number, message: string): HttpErrorResponse {
        return new HttpErrorResponse({
            status,
            statusText: 'Mock agent',
            error: { statusCode: status, message },
        })
    }

}
