/**
 * Filter part of the `GET /api/svt-tests/queue` query string; the paging part is `EpicApiPager`. An omitted / `null` /
 * empty member does not narrow the queue down.
 */
export type EpicSvtTestQueueListQuery = {
    /** Only the waiting tests of these test setups (the setup of the setup configuration of a test). */
    testSetupIds?: number[] | null
}
