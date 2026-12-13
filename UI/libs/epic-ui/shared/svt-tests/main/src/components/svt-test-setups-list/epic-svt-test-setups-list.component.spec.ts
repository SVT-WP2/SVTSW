import { TestBed } from '@angular/core/testing'
import { GridApi, GridReadyEvent } from 'ag-grid-community'

import { EpicSvtTestSetupsGrid } from '../../models'

import { EpicSvtTestSetupsListComponent } from './epic-svt-test-setups-list.component'

import Grid = EpicSvtTestSetupsGrid


describe('EpicSvtTestSetupsListComponent (#491)', () => {

    it('draws the cells "Agent" and "Queue" again once when the grid is ready (NIT-6 of the review)', () => {
        const list = TestBed.runInInjectionContext(() => new EpicSvtTestSetupsListComponent())
        const api = { isDestroyed: () => false, refreshCells: vi.fn() }

        list.onGridReady({ api: api as unknown as GridApi<Grid.RowEntity> } as GridReadyEvent<Grid.RowEntity>)

        expect(api.refreshCells.mock.calls).toEqual([[{ columns: [Grid.ColId.agent, Grid.ColId.queue], force: true }]])
    })

})
