import { TestBed } from '@angular/core/testing'
import { EpicSvtTestsApiClient } from 'epic-ui/api'
import { of, Subject, throwError } from 'rxjs'
import { EpicSvtTestQueuePage } from 'svt-ts-types'

import { EpicSvtTestSetupQueueDataSource } from './epic-svt-test-setup-queue.data-source'


const EMPTY: EpicSvtTestQueuePage = { items: [], totalCount: 0 }

describe('EpicSvtTestSetupQueueDataSource (#489)', () => {

    let dataSource: EpicSvtTestSetupQueueDataSource
    const api = { fetchQueue: vi.fn() }

    beforeEach(() => {
        api.fetchQueue.mockReset()
        TestBed.configureTestingModule({
            providers: [
                EpicSvtTestSetupQueueDataSource,
                { provide: EpicSvtTestsApiClient, useValue: api },
            ],
        })
        dataSource = TestBed.inject(EpicSvtTestSetupQueueDataSource)
    })

    it('reads the first 50 waiting tests of the setup, and again on refresh', () => {
        api.fetchQueue.mockReturnValue(of({ ...EMPTY, totalCount: 3 }))

        dataSource.show(2)
        dataSource.refresh()

        expect(api.fetchQueue.mock.calls).toEqual([[2, { limit: 50, offset: 0 }], [2, { limit: 50, offset: 0 }]])
        expect(dataSource.data).toEqual({ items: [], totalCount: 3 })
    })

    it('does not show the queue of the setup it showed before while it reads another one', () => {
        const second = new Subject<EpicSvtTestQueuePage>()
        api.fetchQueue.mockReturnValueOnce(of({ ...EMPTY, totalCount: 1 })).mockReturnValueOnce(second)

        dataSource.show(1)
        expect(dataSource.data?.totalCount).toBe(1)
        dataSource.show(2)
        expect(dataSource.data).toBeNull()
        second.next({ ...EMPTY, totalCount: 2 })
        expect(dataSource.data?.totalCount).toBe(2)
    })

    it('keeps the newest read: an older answer that comes later is dropped', () => {
        const first = new Subject<EpicSvtTestQueuePage>()
        const second = new Subject<EpicSvtTestQueuePage>()
        api.fetchQueue.mockReturnValueOnce(first).mockReturnValueOnce(second)

        dataSource.show(1)
        dataSource.show(2)
        second.next({ ...EMPTY, totalCount: 2 })
        first.next({ ...EMPTY, totalCount: 1 })

        expect(dataSource.data?.totalCount).toBe(2)
    })

    it('keeps the last page and the error of a read that failed; the next read clears the error', () => {
        api.fetchQueue.mockReturnValueOnce(of({ ...EMPTY, totalCount: 1 }))
            .mockReturnValueOnce(throwError(() => new Error('The DB agent does not answer')))
            .mockReturnValueOnce(of(EMPTY))

        dataSource.show(1)
        dataSource.refresh()
        expect(dataSource.data?.totalCount).toBe(1)
        expect(dataSource.dataState.loadingProcessing).toMatchObject({
            processing: false, processingError: expect.objectContaining({ message: 'The DB agent does not answer' }),
        })

        dataSource.refresh()
        expect(dataSource.data).toEqual(EMPTY)
        expect(dataSource.dataState.loadingProcessing).toMatchObject({ processing: false, processingError: null })
    })

    it('says a read is on its way, and reads nothing any more once the page is gone', () => {
        api.fetchQueue.mockReturnValue(new Subject())
        dataSource.show(1)
        expect(dataSource.dataState.loadingProcessing.processing).toBe(true)

        TestBed.resetTestingModule()
        api.fetchQueue.mockClear()
        dataSource.show(1)
        expect(api.fetchQueue).not.toHaveBeenCalled()
    })

})
