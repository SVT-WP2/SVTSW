/**
 * The longest `:wpMachineName` that the BFF takes in a route of `/api/wp-agent/machines/:wpMachineName`, after
 * trimming (`WaferProbeMachine.name` has 50); an empty one is refused too (`400`).
 */
export const EPIC_WP_AGENT_MACHINE_NAME_MAX_LENGTH = 100

/**
 * The rule of a `requestId` of `ExecuteCommand`: 1 to 64 characters, each one of `A-Z a-z 0-9 . _ -` (a UUID fits).
 * The contract (`pattern` of `ExecuteCommandMessage.requestId`) and the agent have the same.
 */
export const EPIC_WP_AGENT_REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/
