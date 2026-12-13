import { LogLevel } from '@nestjs/common'


export const SVT_SUPERVISOR_DEFAULT_HTTP_PORT = 7698
export const SVT_SUPERVISOR_DEFAULT_STATE_INTERVAL_MS = 5000
export const SVT_SUPERVISOR_DEFAULT_DB_TIMEOUT_MS = 5000
export const SVT_SUPERVISOR_DEFAULT_QUEUE_READ_MS = 30_000

/** Typed configuration of the application, built once from the validated environment. */
export type SvtSupervisorConfig = {
    /** Port of the HTTP side (`GET /health`). */
    httpPort: number
    /** The period of the state event. */
    stateIntervalMs: number
    /** How long a request to the DB agent may take. */
    dbTimeoutMs: number
    /** The period of the read of the queue. */
    queueReadMs: number
    /** Nest log levels derived from `SVT_SUPERVISOR_LOGGER_TERM_VERBOSITY`. */
    logLevels: LogLevel[]
    kafka: {
        /** `host:port`, the shape the Kafka client expects. */
        brokers: string[]
    }
    /** `APP_VERSION`, else the version of `package.json` when started by npm, else `local`. */
    version: string
}
