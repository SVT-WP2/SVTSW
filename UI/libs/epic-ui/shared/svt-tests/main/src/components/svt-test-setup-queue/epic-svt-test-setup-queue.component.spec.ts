import { ComponentRef } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { provideRouter } from '@angular/router'
import moment from 'moment'
import { EpicSvtDutEntityName, EpicSvtTest, EpicSvtTestQueuePage, EpicSvtTestStatus } from 'svt-ts-types'

import { EpicSvtTestSetupQueueComponent } from './epic-svt-test-setup-queue.component'


const QUEUED_AT = '2026-12-13T09:15:30.000Z'

function queued(id: number, change: Partial<EpicSvtTest> = {}): EpicSvtTest {
    return {
        id,
        dutEntityName: EpicSvtDutEntityName.Asic,
        dutId: 1,
        testTypeConfigId: 1,
        testSetupConfigId: 2,
        createdAt: '2026-12-13T08:00:00.000Z',
        startedAt: null,
        finishedAt: null,
        pathToResult: null,
        testResultStatus: null,
        resultMessage: null,
        status: EpicSvtTestStatus.Queued,
        createdByUserId: 2,
        createdByUserName: 'Operator',
        queuedAt: QUEUED_AT,
        queuedByUserId: 2,
        queuedByUserName: 'Operator',
        ...change,
    }
}

function page(tests: EpicSvtTest[], totalCount = tests.length): EpicSvtTestQueuePage {
    return { items: tests.map((test) => ({ testSetupId: 2, test })), totalCount }
}

describe('EpicSvtTestSetupQueueComponent (#489)', () => {

    let ref: ComponentRef<EpicSvtTestSetupQueueComponent>
    let element: HTMLElement

    function show(inputs: {
        queue?: EpicSvtTestQueuePage | null
        loading?: boolean
        error?: string | null
        supervisorLine?: { text: string; warning: boolean } | null
        canCancel?: boolean
        sending?: ReadonlySet<number>
    }): void {
        for (const [key, value] of Object.entries(inputs)) {
            ref.setInput(key, value)
        }
        ref.changeDetectorRef.detectChanges()
    }

    const text = (dataTest: string) => element.querySelector(`[data-test="${dataTest}"]`)?.textContent?.replace(/\s+/g, ' ').trim()
    const texts = (dataTest: string) => [...element.querySelectorAll(`[data-test="${dataTest}"]`)]
        .map((item) => item.textContent?.replace(/\s+/g, ' ').trim())

    beforeEach(() => {
        TestBed.configureTestingModule({ providers: [provideRouter([])] })
        const fixture = TestBed.createComponent(EpicSvtTestSetupQueueComponent)
        ref = fixture.componentRef
        element = fixture.nativeElement as HTMLElement
    })

    it('shows the waiting tests in their order: the place, the test, the device, when and by whom', () => {
        show({
            queue: page([
                queued(17, { dutEntityName: EpicSvtDutEntityName.Chip, dutId: 4, queuedByUserName: 'Anna Rossi' }),
                queued(12),
            ]),
        })

        expect(text('queue-title')).toBe('Queue (2)')
        expect(texts('queue-position')).toEqual(['1', '2'])
        expect(texts('queue-test')).toEqual(['17', '12'])
        expect(texts('queue-device')).toEqual(['Chip 4', 'Asic 1'])
        expect(element.querySelector('[data-test="queue-device"] a')?.getAttribute('href')).toBe('/chips/details/4')
        expect(texts('queue-queued-at')).toEqual(Array(2).fill(moment(QUEUED_AT).format('DD.MM.YY - HH:mm:ss')))
        expect(texts('queue-queued-by')).toEqual(['Anna Rossi', 'Operator'])
        expect(element.querySelector('[data-test="queue-empty"]')).toBeNull()
        expect(element.querySelector('[data-test="queue-more"]')).toBeNull()
    })

    it('says that no test waits for an empty queue', () => {
        show({ queue: page([]) })

        expect(text('queue-title')).toBe('Queue (0)')
        expect(text('queue-empty')).toBe('No test waits for this test setup')
        expect(element.querySelector('[data-test="queue-row"]')).toBeNull()
    })

    it('shows the first 50 of a longer queue, its number in the title, and how many more wait', () => {
        const tests = Array.from({ length: 60 }, (_, index) => queued(index + 1))
        show({ queue: page(tests.slice(0, 50), 62) })

        expect(text('queue-title')).toBe('Queue (62)')
        expect(element.querySelectorAll('[data-test="queue-row"]')).toHaveLength(50)
        expect(texts('queue-position').at(-1)).toBe('50')
        expect(text('queue-more')).toBe('and 12 more')

        // a page with more items than the card shows is cut at 50 too
        show({ queue: page(tests, 60) })
        expect(element.querySelectorAll('[data-test="queue-row"]')).toHaveLength(50)
        expect(text('queue-more')).toBe('and 10 more')
    })

    it('shows a dash for a test without a device, and says when a read is on its way or failed', () => {
        show({ queue: null, loading: true })
        expect(text('queue-title')).toBe('Queue')
        expect(text('queue-loading')).toBe('Reading the queue…')
        expect(element.querySelector<HTMLButtonElement>('[data-test="queue-refresh"]')?.disabled).toBe(true)

        const message = '[503]: The DB agent does not answer'
        show({ queue: page([queued(5, { dutEntityName: null, dutId: null })]), loading: false, error: message })
        expect(texts('queue-device')).toEqual(['-'])
        expect(element.querySelector('[data-test="queue-device"] a')).toBeNull()
        expect(text('queue-error')).toBe('The queue could not be read: [503]: The DB agent does not answer')
    })

    it('shows the line of the Supervisor above the list, a hold in the colour of a warning, and nothing without a line', () => {
        show({ queue: page([queued(12)]), supervisorLine: { text: 'Runs test 11', warning: false } })
        expect(text('queue-supervisor')).toBe('Runs test 11')
        expect(element.querySelector('[data-test="queue-supervisor"]')?.classList.contains('epic-color-warning-300')).toBe(false)

        show({ supervisorLine: { text: 'Waits since 13.12.26 - 09:15:30: The agent of test setup 2 sent no state', warning: true } })
        expect(text('queue-supervisor')).toBe('Waits since 13.12.26 - 09:15:30: The agent of test setup 2 sent no state')
        expect(element.querySelector('[data-test="queue-supervisor"]')?.classList.contains('epic-color-warning-300')).toBe(true)

        show({ supervisorLine: null })
        expect(element.querySelector('[data-test="queue-supervisor"]')).toBeNull()
    })

    it('has a Cancel per row only for a user who may cancel, off while the request of its test is on its way', () => {
        const cancelled: number[] = []
        ref.instance.cancel$.subscribe((testId) => cancelled.push(testId))
        show({ queue: page([queued(17), queued(12)]) })
        expect(element.querySelector('[data-test="queue-cancel"]')).toBeNull()

        show({ canCancel: true, sending: new Set([12]) })
        const buttons = [...element.querySelectorAll<HTMLButtonElement>('[data-test="queue-cancel"]')]
        expect(buttons.map((button) => [button.textContent?.trim(), button.disabled])).toEqual([['Cancel', false], ['Cancel', true]])

        buttons[0].click()
        buttons[1].click()
        expect(cancelled).toEqual([17])
    })

    it('gives the page the click on Refresh, and reads nothing itself', () => {
        const refresh = vi.fn()
        ref.instance.refresh$.subscribe(refresh)
        show({ queue: page([]) })

        element.querySelector<HTMLButtonElement>('[data-test="queue-refresh"]')?.click()

        expect(refresh).toHaveBeenCalledTimes(1)
        expect(text('queue-refresh')).toContain('Refresh')
    })

})
