import { Component, EventEmitter, Input, Output, SimpleChange } from '@angular/core'
import { ComponentFixture, TestBed } from '@angular/core/testing'
import { By } from '@angular/platform-browser'
import {
    CheckboxSelectionCallback,
    CheckboxSelectionCallbackParams,
    GridApi,
    GridReadyEvent,
    IDatasource,
    IRowNode,
    RowSelectionOptions,
} from 'ag-grid-community'
import { EpicAuthHasRolePipe, EpicAuthService } from 'epic-ui/common/auth'
import { BehaviorSubject } from 'rxjs'
import { EpicSvtDutEntityName, EpicSvtTestStatus, SvtAuthUser, SvtUserRole } from 'svt-ts-types'

import { EpicSvtTestsGrid, EpicSvtTestsSelection } from '../../models'
import { EpicSvtDutTestsListComponent } from '../dut-tests-list'
import { EpicSvtTestsSelectionBarComponent } from '../tests-selection-bar'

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
        queuedAt: null,
        queuedByUserId: null,
        queuedByUserName: null,
        testType: null,
        testTypeConfig: null,
        testSetup: null,
        testSetupConfig: null,
    }
}

/** A grid with the picks of a person: what `getSelectedRows` and `deselectAll` of the grid do, on rows held by id. */
function fakeGrid(rows: Grid.RowEntity[]) {
    const picked = new Set<number>()
    const nodes = new Map(rows.map((item) => {
        const node = {
            data: item,
            setData: vi.fn((data: Grid.RowEntity) => {
                node.data = data
            }),
            isSelected: () => picked.has(node.data.id),
        }
        return [String(item.id), node]
    }))
    const selectedNodes = () => [...nodes.values()].filter((node) => picked.has(node.data.id))
    const api = {
        isDestroyed: () => false,
        getRowNode: (id: string) => nodes.get(id),
        getSelectedRows: () => selectedNodes().map((node) => node.data),
        getSelectedNodes: selectedNodes,
        setNodesSelected: vi.fn(({ nodes: rowNodes, newValue }: { nodes: { data: Grid.RowEntity }[]; newValue: boolean }) => {
            rowNodes.forEach((rowNode) => newValue ? picked.add(rowNode.data.id) : picked.delete(rowNode.data.id))
        }),
        deselectAll: vi.fn(() => picked.clear()),
        refreshCells: vi.fn(),
    }
    return { api, nodes, picked, grid: api as unknown as GridApi<Grid.RowEntity> }
}

describe('EpicSvtTestsListComponent (#479)', () => {

    let list: EpicSvtTestsListComponent
    let fake: ReturnType<typeof fakeGrid>

    beforeEach(() => {
        list = TestBed.runInInjectionContext(() => new EpicSvtTestsListComponent())
        fake = fakeGrid([row(7)])
        list.onGridReady({ api: fake.grid } as GridReadyEvent<Grid.RowEntity>)
    })

    it('sends Run, Cancel and Abort of a row to the page', () => {
        const run: Grid.RowEntity[] = []
        const cancel: Grid.RowEntity[] = []
        const abort: Grid.RowEntity[] = []
        list.run$.subscribe((value) => run.push(value))
        list.cancel$.subscribe((value) => cancel.push(value))
        list.abort$.subscribe((value) => abort.push(value))

        list.onCellEvent({ eventName: Grid.CellEventEvent.Run, rowData: row(7) })
        list.onCellEvent({ eventName: Grid.CellEventEvent.Abort, rowData: row(8) })
        list.onCellEvent({ eventName: Grid.CellEventEvent.Cancel, rowData: row(9) })

        expect(run.map((item) => item.id)).toEqual([7])
        expect(cancel.map((item) => item.id)).toEqual([9])
        expect(abort.map((item) => item.id)).toEqual([8])
    })

    it('knows the rows that the infinite row model has loaded, and updates one of them in place', () => {
        expect(list.hasRow(7)).toBe(true)
        expect(list.hasRow(8)).toBe(false)

        const read = row(7, EpicSvtTestStatus.Running)
        list.updateRow(read)
        list.updateRow(row(8, EpicSvtTestStatus.Running))

        expect(fake.nodes.get('7')!.setData.mock.calls).toEqual([[read]])
    })

})

describe('EpicSvtTestsListComponent: several tests at once (#491)', () => {

    let list: EpicSvtTestsListComponent
    let fake: ReturnType<typeof fakeGrid>

    function pick(...testIds: number[]): void {
        testIds.forEach((testId) => fake.picked.add(testId))
        list.onSelectionChanged()
    }

    beforeEach(() => {
        list = TestBed.runInInjectionContext(() => new EpicSvtTestsListComponent())
        fake = fakeGrid([row(3), row(4), row(5, EpicSvtTestStatus.Queued), row(6, EpicSvtTestStatus.Running), row(7)])
        list.onGridReady({ api: fake.grid } as GridReadyEvent<Grid.RowEntity>)
    })

    it('has a check box per loaded row for a user who may run tests, and no check box in the header', () => {
        expect(list.rowSelection()).toBeUndefined()
        expect(Grid.getRowSelection(false, 'infinite')).toBeUndefined()

        const options = Grid.getRowSelection(true, 'infinite') as RowSelectionOptions<Grid.RowEntity> & { headerCheckbox: boolean }
        expect(options)
            .toMatchObject({ mode: 'multiRow', headerCheckbox: false, enableClickSelection: false, hideDisabledCheckboxes: true })
        // a row of a block that is still on its way has no data: no check box (the grid makes it selectable and asks
        // `checkboxes` again when its data comes, SHOULD-2 of the review), and it cannot be picked through the API
        const checkboxes = options.checkboxes as CheckboxSelectionCallback<Grid.RowEntity>
        expect(checkboxes({ data: undefined } as CheckboxSelectionCallbackParams<Grid.RowEntity>)).toBe(false)
        expect(checkboxes({ data: row(3) } as CheckboxSelectionCallbackParams<Grid.RowEntity>)).toBe(true)
        const isRowSelectable = options.isRowSelectable!
        expect(isRowSelectable({ data: undefined } as IRowNode<Grid.RowEntity>)).toBe(false)
        expect(isRowSelectable({ data: row(3) } as IRowNode<Grid.RowEntity>)).toBe(true)
        // the list of a device has all rows: the check box of its header picks those of the filter
        expect(Grid.getRowSelection(true, 'clientSide'))
            .toMatchObject({ headerCheckbox: true, selectAll: 'filtered', enableClickSelection: false })
    })

    it('gives the page what "Run selected" and "Cancel selected" send, from the picked rows', () => {
        const runSelected: EpicSvtTestsSelection.Click[] = []
        const cancelSelected: EpicSvtTestsSelection.Click<EpicSvtTestsSelection.CancelButton>[] = []
        list.runSelected$.subscribe((value) => runSelected.push(value))
        list.cancelSelected$.subscribe((value) => cancelSelected.push(value))

        pick(7, 3, 5, 6)
        const selection = list.selection()
        list.onRunSelected(selection.run)
        list.onCancelSelected(selection.cancel)

        expect(selection.run.label).toBe('Run selected (2)')
        expect(runSelected.map((click) => [click.button.testIds, click.pickedIds])).toEqual([[[3, 7], [3, 5, 6, 7]]])
        expect(cancelSelected.map(({ button }) => [button.testIds, button.waitingIds, button.runningIds])).toEqual([[[5, 6], [5], [6]]])
    })

    it('counts a picked row with the data that it was read again with', () => {
        pick(3, 7)
        expect(list.selection().run.testIds).toEqual([3, 7])

        list.updateRow(row(3, EpicSvtTestStatus.Queued))

        expect(list.selection().run.testIds).toEqual([7])
        expect(list.selection().cancel.waitingIds).toEqual([3])
    })

    it('lets go of the picks of a click after the answer, and keeps a row picked while the call ran (the run by hand)', () => {
        pick(3, 7)
        const click: number[] = []
        list.runSelected$.subscribe((value) => click.push(...value.pickedIds))
        list.onRunSelected(list.selection().run)
        // the call runs: the person picks one more row
        pick(4)

        list.clearSelection(click)

        expect(list.selectedRows().map((item) => item.id)).toEqual([4])
        expect(fake.api.deselectAll).not.toHaveBeenCalled()
    })

    it('lets go of every pick when asked, and when a new data source starts the list again', () => {
        pick(3, 7)
        list.clearSelection()
        expect(fake.api.deselectAll).toHaveBeenCalledTimes(1)
        expect(list.selectedRows()).toEqual([])

        pick(4)
        list.ngOnChanges({ datasource: new SimpleChange(undefined, {} as IDatasource, true) })
        expect(list.selectedRows().map((item) => item.id)).toEqual([4])

        list.ngOnChanges({ datasource: new SimpleChange({} as IDatasource, {} as IDatasource, false) })
        expect(fake.api.deselectAll).toHaveBeenCalledTimes(2)
        expect(list.selectedRows()).toEqual([])
    })

})

/** The grid of the lists without the grid (jsdom draws none): the inputs that the lists give it, and its events. */
@Component({
    selector: 'ag-grid-angular',
    template: '',
})
class AgGridStubComponent {

    @Input() columnDefs: unknown
    @Input() gridOptions: unknown
    @Input() rowSelection: unknown
    @Input() datasource: unknown
    @Input() rowData: unknown
    @Output() gridReady = new EventEmitter<unknown>()
    @Output() modelUpdated = new EventEmitter<unknown>()
    @Output() selectionChanged = new EventEmitter<unknown>()
    @Output() rowDataUpdated = new EventEmitter<unknown>()
    @Output() rowClicked = new EventEmitter<{ data: unknown }>()
    @Output() cellEvent$ = new EventEmitter<unknown>()

}

/** The two lists as the pages put them: `canRun` from the role of the logged-in user, with `epicHasRole`. */
@Component({
    template: `
        <epic-svt-tests-list [datasource]="undefined" [canRun]="'User' | epicHasRole"/>
        <epic-svt-dut-tests-list [entitiesList]="[]" [canRun]="'User' | epicHasRole"/>
    `,
    imports: [EpicSvtTestsListComponent, EpicSvtDutTestsListComponent, EpicAuthHasRolePipe],
})
class EpicSvtTestsListsHostComponent {}

describe('The lists of tests and the role of the user (#491)', () => {

    let user$: BehaviorSubject<SvtAuthUser | null>
    let fixture: ComponentFixture<EpicSvtTestsListsHostComponent>

    function userOf(role: SvtUserRole): SvtAuthUser {
        return { id: 2, login: 'operator', name: 'Operator', role }
    }

    function shown(): { checkBoxes: unknown[]; bars: number } {
        fixture.detectChanges()
        const grids = fixture.debugElement.queryAll(By.directive(AgGridStubComponent))
        return {
            checkBoxes: grids.map((grid) => (grid.componentInstance as AgGridStubComponent).rowSelection),
            bars: fixture.debugElement.queryAll(By.directive(EpicSvtTestsSelectionBarComponent)).length,
        }
    }

    beforeEach(() => {
        user$ = new BehaviorSubject<SvtAuthUser | null>(null)
        for (const listComponent of [EpicSvtTestsListComponent, EpicSvtDutTestsListComponent]) {
            TestBed.overrideComponent(listComponent, { set: { imports: [AgGridStubComponent, EpicSvtTestsSelectionBarComponent] } })
        }
        TestBed.configureTestingModule({ providers: [{ provide: EpicAuthService, useValue: { user$ } }] })
        fixture = TestBed.createComponent(EpicSvtTestsListsHostComponent)
    })

    it('shows no check box and no "Run selected" to a user below User (no user, or a role that is no role)', () => {
        expect(shown()).toEqual({ checkBoxes: [undefined, undefined], bars: 0 })

        user$.next(userOf('Guest' as SvtUserRole))
        expect(shown()).toEqual({ checkBoxes: [undefined, undefined], bars: 0 })
    })

    it('shows the check boxes and the two buttons to User and the roles above it; only the list of a device picks all', () => {
        for (const role of [SvtUserRole.User, SvtUserRole.Expert, SvtUserRole.Developer, SvtUserRole.Admin]) {
            user$.next(userOf(role))
            const { checkBoxes, bars } = shown()
            expect(checkBoxes, role).toEqual([
                expect.objectContaining({ mode: 'multiRow', checkboxes: expect.any(Function) as unknown, headerCheckbox: false }),
                expect.objectContaining({ mode: 'multiRow', checkboxes: true, headerCheckbox: true, selectAll: 'filtered' }),
            ])
            expect(bars, role).toBe(2)
        }
    })

})
