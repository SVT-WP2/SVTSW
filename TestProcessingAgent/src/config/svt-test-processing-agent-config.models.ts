import { LogLevel } from '@nestjs/common'

import { SvtTestProcessingAgentToolCommand, SvtTestProcessingAgentToolLogLevel } from './svt-test-processing-agent-env.models'


export const SVT_TEST_PROCESSING_AGENT_DEFAULT_HTTP_PORT = 7696
export const SVT_TEST_PROCESSING_AGENT_DEFAULT_STATE_INTERVAL_MS = 5000
export const SVT_TEST_PROCESSING_AGENT_DEFAULT_DB_TIMEOUT_MS = 5000
export const SVT_TEST_PROCESSING_AGENT_DEFAULT_SETUP_READ_MS = 30000
export const SVT_TEST_PROCESSING_AGENT_DEFAULT_TOOL_LOG_LEVEL = SvtTestProcessingAgentToolLogLevel.INFO

/** Typed configuration of the application, built once from the validated environment. */
export type SvtTestProcessingAgentConfig = {
    /** The `SvtTestSetup.id` that this instance serves. */
    testSetupId: number
    /** Port of the HTTP side (`GET /health`). */
    httpPort: number
    /** The period of the state event. */
    stateIntervalMs: number
    /** How long a request to the DB agent may take. */
    dbTimeoutMs: number
    /** The period of the read of the record of the setup from the DB agent. */
    setupReadMs: number
    /** The tools of this instance, one per family, sorted by family (`SVT_TEST_PROCESSING_AGENT_TOOLS`). */
    tools: SvtTestProcessingAgentToolCommand[]
    /** The folder of the files of the tests, absolute and normalized (`SVT_TEST_PROCESSING_AGENT_RESULTS_DIR`). */
    resultsDir: string
    /** The log level given to a tool (`SVT_TEST_PROCESSING_AGENT_TOOL_LOG_LEVEL`). */
    toolLogLevel: SvtTestProcessingAgentToolLogLevel
    /** Nest log levels derived from `SVT_TEST_PROCESSING_AGENT_LOGGER_TERM_VERBOSITY`. */
    logLevels: LogLevel[]
    kafka: {
        /** `host:port`, the shape the Kafka client expects. */
        brokers: string[]
    }
    /** `APP_VERSION`, else the version of `package.json` when started by npm, else `local`. */
    version: string
}
