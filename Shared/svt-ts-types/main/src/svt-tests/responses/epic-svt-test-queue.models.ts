import { EpicApiPageResponse } from '../../common'
import { EpicSvtTestQueueOutcome, EpicSvtTestState } from '../enums'

import { EpicSvtTest } from './epic-svt-test.models'


/**
 * One waiting test of the queue (`GetSvtTestQueue` of the DB agent), with the test setup whose queue it is in: the setup
 * of the setup configuration of the test. An item of `GET /api/svt-tests/queue`, where `test` has its `status` (Queued).
 */
export type EpicSvtTestQueueItem = {
    testSetupId: number
    test: EpicSvtTest
}

/**
 * The answer of `GET /api/svt-tests/queue`: one page of the waiting tests in the order in which they run (`queuedAt`,
 * then the id), and `totalCount`, the number of all waiting tests of the filter.
 */
export type EpicSvtTestQueuePage = EpicApiPageResponse<EpicSvtTestQueueItem>

/** What `QueueSvtTests` or `FinishQueuedSvtTests` of the DB agent did with one test of the request. */
export type EpicSvtTestQueueResult = {
    /** The id of the request. */
    id: number
    outcome: EpicSvtTestQueueOutcome
    /** The state of the test after the request; `null` for a test that does not exist. */
    state: EpicSvtTestState | null
    /** The setup of the setup configuration of the test; `null` for a test that does not exist. */
    testSetupId: number | null
}
