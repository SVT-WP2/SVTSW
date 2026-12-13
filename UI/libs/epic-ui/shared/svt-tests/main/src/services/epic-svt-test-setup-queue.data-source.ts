import { inject, Injectable, OnDestroy } from '@angular/core'
import { EpicSvtTestsApiClient } from 'epic-ui/api'
import { SimpleDataSource } from 'epic-ui/utils'
import { Observable } from 'rxjs'
import { EpicSvtTestQueuePage } from 'svt-ts-types'

import { EpicSvtTestSetupQueue } from '../models'


export type EpicSvtTestSetupQueueFilter = {
    testSetupId: number
}

/**
 * The queue of one test setup for its details page (#489): the first `EpicSvtTestSetupQueue.LIMIT` waiting tests and
 * their number (`GET /api/svt-tests/queue`). In the `providers` of the page, ended with it. The page reads when it opens
 * or shows another setup (`show`) and on Refresh (`refresh`); a newer read wins over one that is still on its way.
 */
@Injectable()
export class EpicSvtTestSetupQueueDataSource extends SimpleDataSource<EpicSvtTestQueuePage, EpicSvtTestSetupQueueFilter>
    implements OnDestroy {

    protected readonly epicSvtTestsApiClient = inject(EpicSvtTestsApiClient)

    /** Reads the queue of a setup; the queue of another setup that the page showed before is not shown meanwhile. */
    show(testSetupId: number): void {
        if (this.filter.testSetupId !== testSetupId) {
            this.updateDataState({ data: null })
        }
        this.setFilter({ testSetupId })
    }

    /** Reads the queue of the setup that the page shows again. */
    refresh(): void {
        this.setFilter(this.filter, true, true)
    }

    ngOnDestroy(): void {
        this.disconnect()
    }

    protected override getDataObserver(filterValue: EpicSvtTestSetupQueueFilter): Observable<EpicSvtTestQueuePage> {
        return this.epicSvtTestsApiClient.fetchQueue(filterValue.testSetupId, { limit: EpicSvtTestSetupQueue.LIMIT, offset: 0 })
    }

}
