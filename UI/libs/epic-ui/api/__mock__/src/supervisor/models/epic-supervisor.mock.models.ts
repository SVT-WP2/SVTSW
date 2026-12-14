import { HttpErrorResponse } from '@angular/common/http'
import { EpicSupervisorSetup, EpicSupervisorSetupPhase, EpicSupervisorState } from 'svt-ts-types'


/**
 * The times and the texts of the pretend Supervisor of the mock mode (`EpicSupervisorMockSupervisor`, D16 of #471), and
 * a whole state document for the specs (`newState`). The texts are those of the Supervisor
 * (`SVTSupervisor/docs/messages.md` §3 and §4, `svt-supervisor-tests-texts.ts`) and of the BFF (#488), so that the pages
 * show what they show with the real chain.
 */
export namespace EpicSupervisorMock {

    /** The version that the pretend Supervisor names in its state. */
    export const VERSION = 'mock'

    /** An active Supervisor sends its state this often, also when nothing changed. */
    export const PERIOD_MS = 5000

    /** After a "later" refusal of `StartTest` (400, 500, 503, ...), the start is tried again after this long. */
    export const RETRY_MS = 10_000

    /** `next` of a setup holds the ids of the first waiting tests, at most this many. */
    export const NEXT_LIMIT = 20

    /** How long a request of the mock client takes. */
    export const DELAY_MS = 200

    /** A request names 1 to 100 test ids. */
    export const MAX_TEST_IDS = 100

    /** The largest id of a row (the ids of the database are `integer`). */
    export const MAX_ID = 2147483647

    /** The longest `resultMessage` that `FinishQueuedSvtTests` takes. */
    export const MAX_RESULT_MESSAGE = 2000

    export const TEXT = {
        // The BFF (#488): the body of run and cancel.
        badTestIds: 'testIds must be a list of 1 to 100 different test ids, each an integer from 1 to 2147483647',
        // The access of the Supervisor (401 of the Supervisor, 403 of the BFF).
        needsUser: (type: string) => `${type} needs a user: send the header svt_userId`,
        // The items of RunTests and CancelTests.
        notFound: (testId: number) => `Test ${testId} is not in the database: check the id of the test`,
        inQueue: (testId: number) => `Test ${testId} is in the queue already`,
        runs: (testId: number) => `Test ${testId} runs already`,
        ended: (testId: number, state: string) =>
            `Test ${testId} has ended (${state}): a test runs once; create a new test to run it again`,
        notQueuedNow: (testId: number) => `Test ${testId} is not in the queue: nothing to cancel`,
        endedAlready: (testId: number, state: string) => `Test ${testId} has ended already (${state})`,
        noAgent: (setupId: number, testId: number) => `No agent serves test setup ${setupId} now: test ${testId} cannot be aborted`,
        abortNoAnswer: (setupId: number, testId: number) =>
            `The agent of test setup ${setupId} does not answer: test ${testId} may be aborting or not; see the state of the setup`,
        // The results that the Supervisor writes.
        cancelledBy: (userId: number) => `Cancelled in the queue by user ${userId}`,
        refusedByAgent: (setupId: number, message: string) => `The agent of test setup ${setupId} refused the test: ${message}`,
        // The holds.
        noAgentSeen: (setupId: number) => `No agent of test setup ${setupId} was seen since the Supervisor started`,
        noStartAnswer: (setupId: number, testId: number) => `The agent of test setup ${setupId} did not answer the start of test ${testId}`,
    } as const

    /** The error body of the BFF with the text of the BFF or of the Supervisor, as `toEpicApiErrorMessage` reads it. */
    export function httpError(status: number, message: string | string[]): HttpErrorResponse {
        return new HttpErrorResponse({
            status,
            statusText: 'Mock Supervisor',
            error: { statusCode: status, message },
        })
    }

    /** A whole state document of the contract: a Supervisor that read the queue, with no setup unless `change` gives some. */
    export function newState(change: Partial<EpicSupervisorState> = {}, startedAt = '2026-12-13T08:00:00.000Z'): EpicSupervisorState {
        return {
            seq: 1,
            sentAt: startedAt,
            supervisor: { version: VERSION, startedAt },
            db: { reachable: true, checkedAt: startedAt, lastError: null },
            queue: { readAt: startedAt, waiting: 0 },
            setups: [],
            ...change,
        }
    }

    /** One setup of the state: its agent online, idle with nothing waiting, unless `change` says otherwise. */
    export function newSetup(testSetupId: number, change: Partial<EpicSupervisorSetup> = {}): EpicSupervisorSetup {
        return {
            testSetupId,
            agent: { seen: true, online: true, lastSeenAt: '2026-12-13T08:00:00.000Z' },
            phase: EpicSupervisorSetupPhase.Idle,
            testId: null,
            waiting: 0,
            next: [],
            hold: null,
            ...change,
        }
    }

}
