import { LogLevel } from '@nestjs/common'


export const SVT_WP_AGENT_NEXT_DEFAULT_HTTP_PORT = 7686
export const SVT_WP_AGENT_NEXT_DEFAULT_STATE_INTERVAL_MS = 5000
export const SVT_WP_AGENT_NEXT_DEFAULT_DB_TIMEOUT_MS = 5000

/** Typed configuration of the application, built once from the validated environment. */
export type SvtWpAgentNextConfig = {
    /** The `WaferProbeMachine.name` that this instance serves, trimmed, as configured (its case is kept). */
    machineName: string
    /** Port of the HTTP side (`GET /health`). */
    httpPort: number
    /** The period of the state event and of the read from the DB. */
    stateIntervalMs: number
    /** How long a request to the DB agent may take. */
    dbTimeoutMs: number
    /** Nest log levels derived from `SVT_WP_AGENT_NEXT_LOGGER_TERM_VERBOSITY`. */
    logLevels: LogLevel[]
    kafka: {
        /** `host:port`, the shape the Kafka client expects. */
        brokers: string[]
    }
    /** The tool runs on its simulator: `agent.mock` of the state. */
    toolMock: boolean
    /** `APP_VERSION`, else the version of `package.json` when started by npm, else `local`. */
    version: string
}
