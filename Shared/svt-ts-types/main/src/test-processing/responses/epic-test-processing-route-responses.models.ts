import { EpicDateTimeString } from '../../common'
import { EpicTestProcessingPhase } from '../enums'

import { EpicTestProcessingState } from './epic-test-processing-state.models'


/**
 * What the BFF knows of the agent of one test setup: an item of `GET /api/test-processing/setups`, the answer of
 * `GET /api/test-processing/setups/:testSetupId/state`, and the data of every state event of the stream
 * `GET /api/test-processing/events`.
 */
export type EpicTestProcessingSetupState = {
    /** The test setup (`SvtTestSetup.id`) of the agent. */
    testSetupId: number
    /** A state of this setup reached the BFF in the last 15 s (a state event, or the reply of `GetState`). */
    online: boolean
    /** When the BFF received `state`; `null` while it never received one. */
    receivedAt: EpicDateTimeString | null
    /** The last state document of the setup that the BFF received, also while it is not online; or `null`. */
    state: EpicTestProcessingState | null
}

/** The answer of `POST /api/test-processing/tests/:testId/start`: the agent accepted the test and recorded its start. */
export type EpicTestProcessingStartResult = {
    testId: number
    /** The setup whose agent runs the test. */
    testSetupId: number
    /** When the agent accepted the test: `current.acceptedAt` of the state. */
    acceptedAt: EpicDateTimeString
}

/** The answer of `POST /api/test-processing/tests/:testId/abort`: the abort is under way; its end is in the state. */
export type EpicTestProcessingAbortResult = {
    testId: number
    /** The setup whose agent runs the test. */
    testSetupId: number
    /** The phase of the test as the reply of the agent left: `aborting` while the tool ends it, else `recording`. */
    phase: EpicTestProcessingPhase
}

/**
 * The type of the keep-alive event of the stream `GET /api/test-processing/events`: one every 15 s, whose data is the
 * JSON of an {@link EpicTestProcessingEventsPing}. A browser dispatches it (an event with no data it would not), so a
 * page counts it as a sign of life of the stream. A state is an event without a type (the `onmessage` of an
 * `EventSource`); its data is the JSON of an {@link EpicTestProcessingSetupState}.
 */
export const EPIC_TEST_PROCESSING_EVENTS_PING = 'ping'

/** The data of a keep-alive event of the stream (`ping`). */
export type EpicTestProcessingEventsPing = {
    /** When the BFF sent it. */
    at: EpicDateTimeString
}
