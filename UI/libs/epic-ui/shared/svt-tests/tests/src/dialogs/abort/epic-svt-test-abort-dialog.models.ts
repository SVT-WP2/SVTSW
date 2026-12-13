export namespace EpicSvtTestAbortDialog {

    export type Data = {
        testId: number
    }

    export const TEXT = {
        title: (testId: number) => `Abort test ${testId}?`,
        body: 'The agent of the test setup tells its tool to end the test, and records how it ended (Cancelled, when the tool '
            + 'stops in time). A test runs once: to run it again, create a new test.',
        cancel: 'Cancel',
        abort: 'Abort',
    } as const

}
