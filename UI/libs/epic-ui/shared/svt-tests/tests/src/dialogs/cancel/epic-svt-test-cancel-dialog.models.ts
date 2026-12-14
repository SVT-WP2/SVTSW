export namespace EpicSvtTestCancelDialog {

    export type Data = {
        testId: number
    }

    export const TEXT = {
        title: (testId: number) => `Cancel test ${testId}?`,
        body: 'The test has not started. It is taken out of the queue and ends as Cancelled. A test runs once: to run it, '
            + 'create a new test.',
        keep: 'Keep it in the queue',
        cancel: 'Cancel the test',
    } as const

}
