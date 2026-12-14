import { EpicSvtTestsCancelSelectedDialog } from './epic-svt-tests-cancel-selected-dialog.models'

import Dialog = EpicSvtTestsCancelSelectedDialog


describe('EpicSvtTestsCancelSelectedDialog: the question before "Cancel selected" (#491)', () => {

    it('asks once with the two counts, with the texts of the two dialogs of a row in short', () => {
        expect(Dialog.questionOf({ waiting: 6, running: 2 })).toEqual({
            title: 'Cancel 6 waiting tests and abort 2 running tests?',
            body: [
                'The waiting tests have not started: they are taken out of their queues and end as Cancelled.',
                'The agents of their test setups tell the tools to end the running tests, and record how they ended (Cancelled, '
                    + 'when a tool stops in time).',
                'A test runs once: to run it again, create a new test.',
            ],
            keep: 'Keep them',
            confirm: 'Cancel and abort',
        })
    })

    it('names only the kind of tests that was picked, with one test or several', () => {
        expect(Dialog.questionOf({ waiting: 1, running: 0 })).toMatchObject({
            title: 'Cancel 1 waiting test?',
            body: [
                'The waiting test has not started: it is taken out of the queue and ends as Cancelled.',
                'A test runs once: to run it again, create a new test.',
            ],
            keep: 'Keep it',
            confirm: 'Cancel the test',
        })
        expect(Dialog.questionOf({ waiting: 4, running: 0 }))
            .toMatchObject({ title: 'Cancel 4 waiting tests?', keep: 'Keep them', confirm: 'Cancel the tests' })
        expect(Dialog.questionOf({ waiting: 0, running: 3 })).toMatchObject({ title: 'Abort 3 running tests?', confirm: 'Abort the tests' })
        expect(Dialog.questionOf({ waiting: 0, running: 1 }))
            .toMatchObject({ title: 'Abort 1 running test?', keep: 'Keep it', confirm: 'Abort the test' })
        expect(Dialog.questionOf({ waiting: 0, running: 1 }).body[0]).toBe(
            'The agent of its test setup tells the tool to end the running test, and records how it ended (Cancelled, when the tool '
                + 'stops in time).',
        )
        expect(Dialog.questionOf({ waiting: 1, running: 1 }).title).toBe('Cancel 1 waiting test and abort 1 running test?')
    })

})
