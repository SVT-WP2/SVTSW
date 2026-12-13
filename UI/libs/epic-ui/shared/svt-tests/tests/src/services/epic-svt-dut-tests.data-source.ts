import { inject, Injectable } from '@angular/core'
import { EpicSvtTestsApiClient } from 'epic-ui/api'
import { EpicSvtTestTypeConfigsDataFacade, EpicSvtTestTypesDataFacade } from 'epic-ui/shared/svt-test/test-types'
import { EpicSvtTestSetupConfigsDataFacade, EpicSvtTestSetupsDataFacade } from 'epic-ui/shared/svt-tests'
import { SimpleDataSource } from 'epic-ui/utils'
import { forkJoin, map, Observable, of } from 'rxjs'
import { EpicSvtDutEntityName } from 'svt-ts-types'

import { EPIC_SVT_DUT_TESTS_PAGE_SIZE, EpicSvtTestsGrid } from '../models'


export type EpicSvtDutTestsDsFilter = {
    dutEntityName: EpicSvtDutEntityName | null
    /** DUT ids are unique per DUT entity only, so it is always paired with the entity name above. */
    dutId: number | null
}

/**
 * Every test of one single DUT, in one go. Unlike the global list this one is not paginated: the statistics
 * shown next to the grid are about the whole history of the DUT, which no single page of it could answer.
 *
 * Meant to be provided by the component showing it rather than in the root injector — a DUT page owns its own
 * instance, and disconnecting it in `ngOnDestroy` drops whatever request is still on its way.
 */
@Injectable()
export class EpicSvtDutTestsDataSource extends SimpleDataSource<EpicSvtTestsGrid.RowEntity[], EpicSvtDutTestsDsFilter> {

    protected readonly epicSvtTestsApiClient = inject(EpicSvtTestsApiClient)
    protected readonly epicSvtTestSetupConfigsDataFacade = inject(EpicSvtTestSetupConfigsDataFacade)
    protected readonly epicSvtTestSetupsDataFacade = inject(EpicSvtTestSetupsDataFacade)
    protected readonly epicSvtTestTypeConfigsDataFacade = inject(EpicSvtTestTypeConfigsDataFacade)
    protected readonly epicSvtTestTypesDataFacade = inject(EpicSvtTestTypesDataFacade)

    /** One test read again (`GET /api/svt-tests/:id`), as a row of the list. */
    fetchRow(testId: number): Observable<EpicSvtTestsGrid.RowEntity> {
        return forkJoin({
            test: this.epicSvtTestsApiClient.fetchOne(testId),
            testSetupConfigs: this.epicSvtTestSetupConfigsDataFacade.fetchData(),
            testSetups: this.epicSvtTestSetupsDataFacade.fetchData(),
            testTypeConfigs: this.epicSvtTestTypeConfigsDataFacade.fetchData(),
            testTypes: this.epicSvtTestTypesDataFacade.fetchData(),
        })
            .pipe(
                map(({ test, ...relations }) => EpicSvtTestsGrid.toRowEntities([test], relations)[0]),
            )
    }

    /** The list has the test. */
    hasRow(testId: number): boolean {
        return !!this.data?.some((row) => row.id === testId)
    }

    /**
     * Shows a test that was read again in its row, without a reload: the list keeps its place, and no loader covers it.
     * A test that is not in the list is left alone.
     */
    replaceRow(row: EpicSvtTestsGrid.RowEntity): void {
        const data = this.data
        if (data?.some((item) => item.id === row.id)) {
            this.updateDataState({ data: data.map((item) => item.id === row.id ? row : item) })
        }
    }

    protected override getDataObserver(
        filterValue: EpicSvtDutTestsDsFilter, force: boolean): Observable<EpicSvtTestsGrid.RowEntity[]> {

        // without a DUT there is nothing to ask for — the page is still waiting for the entity it belongs to
        if (!filterValue.dutEntityName || !filterValue.dutId) {
            return of([])
        }

        return forkJoin({
            tests: this.epicSvtTestsApiClient.fetchAllList(
                {
                    dutEntityNames: [filterValue.dutEntityName],
                    dutId: filterValue.dutId,
                },
                EPIC_SVT_DUT_TESTS_PAGE_SIZE,
            ),
            testSetupConfigs: this.epicSvtTestSetupConfigsDataFacade.fetchData(force),
            testSetups: this.epicSvtTestSetupsDataFacade.fetchData(force),
            testTypeConfigs: this.epicSvtTestTypeConfigsDataFacade.fetchData(force),
            testTypes: this.epicSvtTestTypesDataFacade.fetchData(force),
        })
            .pipe(
                map(({ tests, ...relations }) => EpicSvtTestsGrid.toRowEntities(tests, relations)),
            )
    }

}
