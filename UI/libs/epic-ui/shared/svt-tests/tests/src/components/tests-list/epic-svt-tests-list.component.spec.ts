import { TestBed } from '@angular/core/testing'
import { GridApi, GridReadyEvent, IRowNode } from 'ag-grid-community'
import { EpicSvtDutEntityName, EpicSvtTestStatus } from 'svt-ts-types'

import { EpicSvtTestsGrid } from '../../models'

import { EpicSvtTestsListComponent } from './epic-svt-tests-list.component'

import Grid = EpicSvtTestsGrid


function row(id: number, status = EpicSvtTestStatus.Pending): Grid.RowEntity {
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
        status,
        createdByUserId: null,
        createdByUserName: null,
        testType: null,
        testTypeConfig: null,
        testSetup: null,
        testSetupConfig: null,
    }
}

describe('EpicSvtTestsListComponent (#479)', () => {

    let list: EpicSvtTestsListComponent
    let nodes: Map<string, IRowNode<Grid.RowEntity>>
    let setData: ReturnType<typeof vi.fn>

    beforeEach(() => {
        list = TestBed.runInInjectionContext(() => new EpicSvtTestsListComponent())
        setData = vi.fn()
        nodes = new Map([['7', { data: row(7), setData } as unknown as IRowNode<Grid.RowEntity>]])
        const api = { getRowNode: (id: string) => nodes.get(id) } as unknown as GridApi<Grid.RowEntity>
        list.onGridReady({ api } as GridReadyEvent<Grid.RowEntity>)
    })

    it('sends Run and Abort of a row to the page', () => {
        const run: Grid.RowEntity[] = []
        const abort: Grid.RowEntity[] = []
        list.run$.subscribe((value) => run.push(value))
        list.abort$.subscribe((value) => abort.push(value))

        list.onCellEvent({ eventName: Grid.CellEventEvent.Run, rowData: row(7) })
        list.onCellEvent({ eventName: Grid.CellEventEvent.Abort, rowData: row(8) })

        expect(run.map((item) => item.id)).toEqual([7])
        expect(abort.map((item) => item.id)).toEqual([8])
    })

    it('knows the rows that the infinite row model has loaded, and updates one of them in place', () => {
        expect(list.hasRow(7)).toBe(true)
        expect(list.hasRow(8)).toBe(false)

        const read = row(7, EpicSvtTestStatus.Running)
        list.updateRow(read)
        list.updateRow(row(8, EpicSvtTestStatus.Running))

        expect(setData.mock.calls).toEqual([[read]])
    })

})
