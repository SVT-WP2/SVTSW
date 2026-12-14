import { TestBed } from '@angular/core/testing'
import { EpicSvtTestsApiClient } from 'epic-ui/api'
import { EpicSvtTestTypeConfigsDataFacade, EpicSvtTestTypesDataFacade } from 'epic-ui/shared/svt-test/test-types'
import { EpicSvtTestSetupConfigsDataFacade, EpicSvtTestSetupsDataFacade } from 'epic-ui/shared/svt-tests'
import { firstValueFrom, of } from 'rxjs'
import { EpicSvtDutEntityName, EpicSvtTest, EpicSvtTestResultStatus, EpicSvtTestStatus } from 'svt-ts-types'

import { EpicSvtDutTestsDataSource } from './epic-svt-dut-tests.data-source'


function test(id: number, change: Partial<EpicSvtTest> = {}): EpicSvtTest {
    return {
        id,
        dutEntityName: EpicSvtDutEntityName.Asic,
        dutId: 1,
        testTypeConfigId: 1,
        testSetupConfigId: 1,
        createdAt: '2026-12-12T08:00:00.000Z',
        startedAt: null,
        finishedAt: null,
        pathToResult: null,
        testResultStatus: null,
        resultMessage: null,
        status: EpicSvtTestStatus.Pending,
        createdByUserId: null,
        createdByUserName: null,
        queuedAt: null,
        queuedByUserId: null,
        queuedByUserName: null,
        ...change,
    }
}

describe('EpicSvtDutTestsDataSource: one row read again (#479)', () => {

    let dataSource: EpicSvtDutTestsDataSource
    const testsApi = { fetchAllList: vi.fn(), fetchOne: vi.fn() }
    const empty = { fetchData: () => of([]) }

    beforeEach(() => {
        testsApi.fetchAllList.mockReturnValue(of([test(7), test(8)]))
        TestBed.configureTestingModule({
            providers: [
                EpicSvtDutTestsDataSource,
                { provide: EpicSvtTestsApiClient, useValue: testsApi },
                { provide: EpicSvtTestSetupConfigsDataFacade, useValue: empty },
                { provide: EpicSvtTestSetupsDataFacade, useValue: empty },
                { provide: EpicSvtTestTypeConfigsDataFacade, useValue: empty },
                { provide: EpicSvtTestTypesDataFacade, useValue: empty },
            ],
        })
        dataSource = TestBed.inject(EpicSvtDutTestsDataSource)
        dataSource.setFilter({ dutEntityName: EpicSvtDutEntityName.Asic, dutId: 1 })
    })

    it('reads one test as a row, and replaces its row in place: no loader, the other rows stay', async () => {
        const ended = test(7, { testResultStatus: EpicSvtTestResultStatus.Success, status: EpicSvtTestStatus.Completed })
        testsApi.fetchOne.mockReturnValue(of(ended))
        const loads = dataSource.dataState.loadingProcessing

        const read = await firstValueFrom(dataSource.fetchRow(7))
        dataSource.replaceRow(read)

        expect(testsApi.fetchOne).toHaveBeenCalledWith(7)
        expect(dataSource.data?.map((item) => item.status)).toEqual([EpicSvtTestStatus.Completed, EpicSvtTestStatus.Pending])
        expect(dataSource.dataState.loadingProcessing).toEqual(loads)
    })

    it('knows the tests of the DUT, and leaves alone a test that is not one of them', () => {
        expect(dataSource.hasRow(8)).toBe(true)
        expect(dataSource.hasRow(9)).toBe(false)

        dataSource.replaceRow({ ...dataSource.data![0], id: 9 })

        expect(dataSource.data?.map((item) => item.id)).toEqual([7, 8])
    })

})
