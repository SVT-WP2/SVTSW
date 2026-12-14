/**
 * The question before "Cancel selected" (#491): `Cancel 6 waiting tests and abort 2 running tests?`, with the texts of the
 * two dialogs of a row in short ("Cancel test <n>?" of #490 for a waiting test, "Abort test <n>?" of #479 for a running
 * one). Asked once for all the picked tests.
 */
export namespace EpicSvtTestsCancelSelectedDialog {

    export type Data = {
        /** The picked waiting tests: they are taken out of their queues. */
        waiting: number
        /** The picked running tests: their agents abort them. */
        running: number
    }

    export type Question = {
        title: string
        body: string[]
        keep: string
        confirm: string
    }

    export const TEXT = {
        tests: (count: number, kind: 'waiting' | 'running') => `${count} ${kind} ${count === 1 ? 'test' : 'tests'}`,
        waitingBody: (count: number) => count === 1
            ? 'The waiting test has not started: it is taken out of the queue and ends as Cancelled.'
            : 'The waiting tests have not started: they are taken out of their queues and end as Cancelled.',
        runningBody: (count: number) => count === 1
            ? 'The agent of its test setup tells the tool to end the running test, and records how it ended (Cancelled, '
                + 'when the tool stops in time).'
            : 'The agents of their test setups tell the tools to end the running tests, and record how they ended '
                + '(Cancelled, when a tool stops in time).',
        once: 'A test runs once: to run it again, create a new test.',
        keep: (count: number) => count === 1 ? 'Keep it' : 'Keep them',
        cancel: (count: number) => count === 1 ? 'Cancel the test' : 'Cancel the tests',
        abort: (count: number) => count === 1 ? 'Abort the test' : 'Abort the tests',
        both: 'Cancel and abort',
    } as const

    /** The question for the two counts: the title, a paragraph for each kind of test, and the texts of the two buttons. */
    export function questionOf(data: Data): Question {
        const { waiting, running } = data
        const waitingTests = TEXT.tests(waiting, 'waiting')
        const runningTests = TEXT.tests(running, 'running')
        const body = [
            ...(waiting ? [TEXT.waitingBody(waiting)] : []),
            ...(running ? [TEXT.runningBody(running)] : []),
            TEXT.once,
        ]
        if (waiting && running) {
            const title = `Cancel ${waitingTests} and abort ${runningTests}?`
            return { title, body, keep: TEXT.keep(waiting + running), confirm: TEXT.both }
        }
        if (running) {
            return { title: `Abort ${runningTests}?`, body, keep: TEXT.keep(running), confirm: TEXT.abort(running) }
        }
        return { title: `Cancel ${waitingTests}?`, body, keep: TEXT.keep(waiting), confirm: TEXT.cancel(waiting) }
    }

}
