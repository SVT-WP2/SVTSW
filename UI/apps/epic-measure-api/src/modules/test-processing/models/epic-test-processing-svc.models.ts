/** The times of the test processing module, in milliseconds. A spec gives shorter ones (`EpicTestProcessingSvc.SETTINGS`). */
export type EpicTestProcessingSettings = {
    /** How long `GET .../setups/:testSetupId/state` waits for the reply of `GetState`. */
    readWaitMs: number
    /**
     * How long `POST .../tests/:testId/start` waits for the reply of `StartTest`: the agent reads the DB, and may ask its
     * tool for `describe`, before it answers.
     */
    startWaitMs: number
    /** How long `POST .../tests/:testId/abort` waits for the reply of `AbortTest`. */
    abortWaitMs: number
    /** How long each read of the DB agent (the test, its setup configuration) waits for its reply. */
    dbReadWaitMs: number
    /** A setup is online while a state of it arrived within this time. */
    onlineMs: number
    /** The keep-alive of the stream: one event of the type `ping` this often. */
    pingMs: number
    /** How long the consumer of the state events waits before it connects again after it failed or ended. */
    consumerRetryMs: number
}

/**
 * The times of the ticket (#477). A read of the DB agent waits as long as the log-in guard does
 * (`EpicAuthSvc.DB_AGENT_TIMEOUT_MS`).
 */
export const EPIC_TEST_PROCESSING_SETTINGS: Readonly<EpicTestProcessingSettings> = {
    readWaitMs: 3_000,
    startWaitMs: 30_000,
    abortWaitMs: 10_000,
    dbReadWaitMs: 10_000,
    onlineMs: 15_000,
    pingMs: 15_000,
    consumerRetryMs: 5_000,
}

export namespace EpicTestProcessingSvc {

    /** The DI token of the module's Kafka client. */
    export const SERVICE_NAME = 'EPIC_TEST_PROCESSING_MICROSERVICE'

    /** The DI token of the module's `EpicTestProcessingSettings`. */
    export const SETTINGS = 'EPIC_TEST_PROCESSING_SETTINGS'

    /** The `clientId` and `groupId` of the Kafka client; NestJS adds `-client` to both. */
    export const KAFKA_CLIENT_ID = 'epic-ui.test-processing'

    /**
     * The start of the consumer group of the state events: a new group at every start of the BFF
     * (`epic-ui.test-processing-state.<random>`), with no stored offsets, so that a restart replays no old states.
     */
    export const STATE_GROUP_PREFIX = 'epic-ui.test-processing-state.'

    /** The `clientId` of the consumer of the state events. */
    export const STATE_CLIENT_ID = 'epic-ui.test-processing-state'

    /** The `503` of `start` and `abort` while no state of the setup arrived in the last `onlineMs`: nothing was sent. */
    export function noAgentMessage(testSetupId: number): string {
        return `No agent serves test setup ${testSetupId}`
    }

    /** The `503` of `start` and `abort` when the agent did not reply within the wait. */
    export function noReplyMessage(testSetupId: number): string {
        return `The agent of test setup ${testSetupId} does not answer`
    }

    export function unreadableReplyMessage(testSetupId: number): string {
        return `The agent of test setup ${testSetupId} sent a reply that the BFF cannot read`
    }

    /** The `404` of `start` and `abort` for a test that the DB does not have. */
    export function testNotFoundMessage(testId: number): string {
        return `Test ${testId} not found`
    }

    /** The `503` of `start` and `abort` when the DB agent does not answer the read of the test or of its setup. */
    export function dbNoReplyMessage(testId: number): string {
        return `The DB agent does not answer: the test setup of test ${testId} cannot be found. Try again later`
    }

    /** The `500` when the setup configuration of a test is not in the DB (a foreign key forbids it). */
    export function setupConfigNotFoundMessage(testId: number, testSetupConfigId: number): string {
        return `The DB agent has no test setup configuration ${testSetupConfigId} of test ${testId}`
    }

}
