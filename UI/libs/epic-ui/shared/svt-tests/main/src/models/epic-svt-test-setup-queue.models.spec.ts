import { EpicSupervisorMock } from 'epic-ui/api/__mock__'
import moment from 'moment'
import { Subject } from 'rxjs'
import {
    EpicSupervisorSetup,
    EpicSupervisorSetupPhase,
    EpicSvtDutEntityName,
    EpicSvtTestQueuePage,
    EpicSvtTestStatus,
} from 'svt-ts-types'

import { EpicSupervisorLive } from './epic-supervisor-live.models'
import { EpicSvtTestSetupQueue } from './epic-svt-test-setup-queue.models'

import Queue = EpicSvtTestSetupQueue
import Mock = EpicSupervisorMock


const AT = '2026-12-13T08:00:00.000Z'

function setupView(change: Partial<EpicSupervisorSetup> = {}): EpicSupervisorLive.SetupView {
    const received = { online: true, receivedAt: AT, state: Mock.newState({ setups: [Mock.newSetup(2, change)] }, AT) }
    return EpicSupervisorLive.setupById(received).get(2)!
}

function page(testIds: number[]): EpicSvtTestQueuePage {
    return {
        items: testIds.map((id) => ({
            testSetupId: 2,
            test: {
                id,
                dutEntityName: EpicSvtDutEntityName.Asic,
                dutId: 1,
                testTypeConfigId: 1,
                testSetupConfigId: 2,
                createdAt: AT,
                startedAt: null,
                finishedAt: null,
                pathToResult: null,
                testResultStatus: null,
                resultMessage: null,
                status: EpicSvtTestStatus.Queued,
                createdByUserId: 2,
                createdByUserName: 'Operator',
                queuedAt: AT,
                queuedByUserId: 2,
                queuedByUserName: 'Operator',
            },
        })),
        totalCount: testIds.length,
    }
}

describe('EpicSvtTestSetupQueue: the live card (#491)', () => {

    describe('the line of the Supervisor', () => {

        it('says which test runs or starts, why the queue waits and since when, or nothing', () => {
            const hold = { reason: 'The agent of test setup 2 sent no state since 2026-12-13T07:59:50.000Z', since: AT }

            expect(Queue.supervisorLineOf(setupView({ phase: EpicSupervisorSetupPhase.Running, testId: 11 }), true))
                .toEqual({ text: 'Runs test 11', warning: false })
            expect(Queue.supervisorLineOf(setupView({ phase: EpicSupervisorSetupPhase.Starting, testId: 12 }), true))
                .toEqual({ text: 'Starts test 12', warning: false })
            expect(Queue.supervisorLineOf(setupView({ phase: EpicSupervisorSetupPhase.Waiting, waiting: 2, next: [13, 14], hold }), true))
                .toEqual({ text: `Waits since ${moment(AT).format('DD.MM.YY - HH:mm:ss')}: ${hold.reason}`, warning: true })
            expect(Queue.supervisorLineOf(setupView(), true)).toBeNull()
            // the next test is about to start
            expect(Queue.supervisorLineOf(setupView({ waiting: 1, next: [13] }), true)).toBeNull()
        })

        it('says nothing for a setup that the state does not name, and nothing when no Supervisor runs', () => {
            expect(Queue.supervisorLineOf(null, true)).toBeNull()
            expect(Queue.supervisorLineOf(setupView({ phase: EpicSupervisorSetupPhase.Running, testId: 11 }), false)).toBeNull()
        })

    })

    describe('the reads of the queue by itself', () => {

        beforeEach(() => vi.useFakeTimers())
        afterEach(() => vi.useRealTimers())

        it('makes the key of a setup from its waiting tests and its next list; null while the page does not know the state', () => {
            expect(Queue.queueKeyOf(setupView({ waiting: 3, next: [12, 13, 14] }), true)).toBe('3:12,13,14')
            expect(Queue.queueKeyOf(null, true)).toBe('')
            expect(Queue.queueKeyOf(setupView({ waiting: 3, next: [12, 13, 14] }), false)).toBeNull()
        })

        it('reads again for each change of the key, not for the first key that the page knows, and not for the same key', () => {
            const keys$ = new Subject<string | null>()
            const reads: number[] = []
            Queue.reloads(keys$).subscribe(() => reads.push(Date.now()))

            keys$.next(null)
            keys$.next('2:12,13')
            keys$.next('2:12,13')
            vi.advanceTimersByTime(5000)
            expect(reads).toHaveLength(0)

            keys$.next('1:13')
            expect(reads).toHaveLength(1)
            vi.advanceTimersByTime(5000)
            keys$.next(null)
            keys$.next('1:13')
            vi.advanceTimersByTime(5000)
            expect(reads).toHaveLength(1)
        })

        it('reads at most once a second: the first change at once, the last change of a burst at its end', () => {
            const keys$ = new Subject<string | null>()
            let reads = 0
            Queue.reloads(keys$).subscribe(() => reads++)
            keys$.next('3:12,13,14')

            keys$.next('2:13,14')
            expect(reads).toBe(1)
            vi.advanceTimersByTime(300)
            keys$.next('1:14')
            vi.advanceTimersByTime(300)
            keys$.next('0:')
            expect(reads).toBe(1)
            vi.advanceTimersByTime(399)
            expect(reads).toBe(1)
            vi.advanceTimersByTime(1)
            expect(reads).toBe(2)
            vi.advanceTimersByTime(5000)
            expect(reads).toBe(2)
        })

    })

    it('turns off the Cancel of the test that the Supervisor starts or runs, and of the tests being sent (NIT-1 of the review)', () => {
        const sending = new Set([12])

        expect([...Queue.cancelOffIds(sending, setupView({ phase: EpicSupervisorSetupPhase.Starting, testId: 13 }))]).toEqual([12, 13])
        expect([...Queue.cancelOffIds(sending, setupView({ phase: EpicSupervisorSetupPhase.Running, testId: 13 }))]).toEqual([12, 13])
        expect(Queue.cancelOffIds(sending, setupView({ phase: EpicSupervisorSetupPhase.Running, testId: 12 }))).toBe(sending)
        expect(Queue.cancelOffIds(sending, setupView({ phase: EpicSupervisorSetupPhase.Waiting, waiting: 1, next: [13] }))).toBe(sending)
        expect(Queue.cancelOffIds(sending, null)).toBe(sending)
    })

    it('gives the tests being sent that a new read of the queue does not list any more', () => {
        const sending = new Set([12, 13, 42])

        expect(Queue.readTestIds(sending, page([13, 14]))).toEqual([12, 42])
        expect(Queue.readTestIds(sending, page([]))).toEqual([12, 13, 42])
        expect(Queue.readTestIds(sending, null)).toEqual([])
        expect(Queue.readTestIds(new Set(), page([13]))).toEqual([])
    })

})
