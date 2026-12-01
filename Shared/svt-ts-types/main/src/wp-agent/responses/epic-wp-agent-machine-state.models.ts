import { EpicDateTimeString } from '../../common'

import { EpicWpAgentState } from './epic-wp-agent-state.models'


/**
 * What the BFF knows of the WP agent of one machine: the answer of `GET /api/wp-agent/machines/:wpMachineName/state`,
 * and the data of every state event of the stream `GET .../events`.
 */
export type EpicWpAgentMachineState = {
    /** A state of the machine reached the BFF in the last 15 s (a state event, or the reply of `GetState`). */
    online: boolean
    /** When the BFF received `state`; `null` while it never received one. */
    receivedAt: EpicDateTimeString | null
    /** The last state document of the machine that the BFF received, also while it is not online; or `null`. */
    state: EpicWpAgentState | null
}

/**
 * The type of the keep-alive event of the stream `GET .../events`: one every 15 s, with no data. A state is an event
 * without a type (the `onmessage` of an `EventSource`); its data is the JSON of an {@link EpicWpAgentMachineState}.
 */
export const EPIC_WP_AGENT_EVENTS_PING = 'ping'
