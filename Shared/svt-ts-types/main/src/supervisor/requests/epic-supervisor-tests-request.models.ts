/**
 * The body of `POST /api/supervisor/tests/run` and `POST /api/supervisor/tests/cancel` (#488): the tests of a `RunTests`
 * or a `CancelTests` of the Supervisor. 1 to 100 different test ids (`SvtTestList.id`), each an integer from 1 to
 * 2147483647, and no other key; the BFF answers `400` to anything else before it sends, and the Supervisor checks again.
 */
export type EpicSupervisorTestsRequest = {
    testIds: number[]
}
