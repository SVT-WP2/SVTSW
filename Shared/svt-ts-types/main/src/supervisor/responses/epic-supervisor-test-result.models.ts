import { EpicSupervisorTestOutcome } from '../enums'


/**
 * What `RunTests` or `CancelTests` did with one test: an item of the `items` of their reply, one per test id of the
 * request, in the order of the request (D12 of #471). One test that cannot be queued does not stop the others.
 */
export type EpicSupervisorTestResult = {
    testId: number
    outcome: EpicSupervisorTestOutcome
    /** The setup of the test (of its setup configuration); `null` when the test is not in the DB. */
    testSetupId: number | null
    /** For `refused`: what is wrong and what to do; else `null`. */
    message: string | null
}
