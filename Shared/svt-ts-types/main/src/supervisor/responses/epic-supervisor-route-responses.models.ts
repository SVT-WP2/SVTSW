import { EpicDateTimeString } from '../../common'

import { EpicSupervisorState } from './epic-supervisor-state.models'
import { EpicSupervisorTestResult } from './epic-supervisor-test-result.models'


/**
 * What the BFF knows of the Supervisor (#488): the answer of `GET /api/supervisor/state`, and the data of every event
 * `supervisor` ({@link EPIC_SUPERVISOR_EVENT}) of the stream `GET /api/test-processing/events`.
 */
export type EpicSupervisorStateReceived = {
    /** A state of the Supervisor reached the BFF in the last 15 s (a state event, or the reply of `GetState`). */
    online: boolean
    /** When the BFF received `state`; `null` while it never received one. */
    receivedAt: EpicDateTimeString | null
    /** The last state document of the Supervisor that the BFF kept, also while it is not online; or `null`. */
    state: EpicSupervisorState | null
}

/**
 * The answer of `POST /api/supervisor/tests/run` and `POST /api/supervisor/tests/cancel`: one item per test id of the
 * request, in its order, as the Supervisor gave them (D12 of #471). A `200` does not mean that every test was queued or
 * cancelled: each item has its `outcome`.
 */
export type EpicSupervisorTestsResult = {
    items: EpicSupervisorTestResult[]
}

/**
 * The type of the events of the Supervisor in the stream `GET /api/test-processing/events` (D18 of #471): a named
 * event (`event: supervisor`) whose data is the JSON of an {@link EpicSupervisorStateReceived}. The states of the test
 * setups are events without a type, so a client that knows only them does not see these.
 */
export const EPIC_SUPERVISOR_EVENT = 'supervisor'
