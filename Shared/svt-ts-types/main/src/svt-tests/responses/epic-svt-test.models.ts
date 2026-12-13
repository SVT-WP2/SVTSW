import { EpicDateTimeString } from '../../common'
import { EpicSvtDutEntityName, EpicSvtTestResultStatus, EpicSvtTestStatus } from '../enums'


/**
 * An SVT test as the `/api/svt-tests` endpoints return it. The DB agent stores everything but `status`, which
 * the API derives from `testResultStatus`, `startedAt` and `queuedAt` before handing the test to the UI. Timestamps are ISO 8601 UTC;
 * `startedAt`, `finishedAt`, `pathToResult`, `testResultStatus` and `resultMessage` are `null` until the test reaches
 * that step; `queuedAt` and its user are `null` until a run of the test is requested.
 * `dutEntityName` and `dutId` are `null` only for a test whose device rows are missing in the database.
 */
export type EpicSvtTest = {
    id: number
    dutEntityName: EpicSvtDutEntityName | null
    dutId: number | null
    testTypeConfigId: number
    testSetupConfigId: number
    createdAt: EpicDateTimeString
    startedAt: EpicDateTimeString | null
    finishedAt: EpicDateTimeString | null
    pathToResult: string | null
    /** Physical, stored in the DB; `null` while the test has no result yet. */
    testResultStatus: EpicSvtTestResultStatus | null
    /** One line that says how the test ended; `null` until the finish is recorded, and for a finish without one. */
    resultMessage: string | null
    /**
     * Synthetic, derived by the API — the one the UI shows. A test with a start and no result is `Running`; one with no
     * start, no result and a `queuedAt` is `Queued`.
     */
    status: EpicSvtTestStatus
    /** The id of the user who created the test; `null` for a test without one (older tests, no user). */
    createdByUserId: number | null
    /** The name of that user (`SvtUser.name`), also of a user who was switched off later; `null` without a user. */
    createdByUserName: string | null
    /**
     * When a run of the test was requested (`QueueSvtTests`); `null` when none was. It stays after the test started and
     * after it ended.
     */
    queuedAt: EpicDateTimeString | null
    /** The id of the user who requested the run; `null` when the test was not queued. */
    queuedByUserId: number | null
    /** The name of that user (`SvtUser.name`), also of a user who was switched off later; `null` without one. */
    queuedByUserName: string | null
}
