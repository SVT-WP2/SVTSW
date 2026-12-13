import { EpicDateTimeString, EpicSvtTest, EpicSvtTestQueueItem, EpicSvtTestResultStatus } from 'svt-ts-types'


/**
 * An SVT test as the DB agent stores and serves it over Kafka: every field of the HTTP contract type except the
 * synthetic `status`, which the BFF derives (see `resolveEpicSvtTestStatus`) before handing the test to the UI.
 */
export type EpicSvtTestEntity = Omit<EpicSvtTest, 'status'>

/** One waiting test of `GetSvtTestQueue`, as the DB agent serves it: the test without the synthetic `status`. */
export type EpicSvtTestQueueItemEntity = Omit<EpicSvtTestQueueItem, 'test'> & {
    test: EpicSvtTestEntity
}
/**
 * `data.update` of the `UpdateSvtTestStart` Kafka message, sent by the test agent when a test starts running.
 * Kafka only: no HTTP endpoint exposes it.
 */
export type EpicSvtTestStartUpdate = {
    /** ISO 8601 date-time. */
    startedAt: EpicDateTimeString
}
/**
 * `data.update` of the `UpdateSvtTestFinish` Kafka message, sent by the test agent when a test has run.
 * Kafka only: no HTTP endpoint exposes it.
 */
export type EpicSvtTestFinishUpdate = {
    /** ISO 8601 date-time. */
    finishedAt: EpicDateTimeString
    pathToResult: string
    testResultStatus: EpicSvtTestResultStatus
    /** One line that says how the test ended: at most 2000 characters, stored as it is. Absent or `null`: none. */
    resultMessage?: string | null
}
