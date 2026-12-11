import { TestBed } from '@angular/core/testing'
import { AgIconActionsCell, EpicAgGridCell } from 'epic-ui/common/ag-grid'
import { EpicWpProject } from 'svt-ts-types'

import { EpicWpProjectsAdminGrid } from '../../models'

import { EpicWpProjectsListComponent } from './epic-wp-projects-list.component'

import Grid = EpicWpProjectsAdminGrid


const PROJECT = { id: 1, name: 'Project #1', alignmentDie: '1.1' } as EpicWpProject

describe('EpicWpProjectsListComponent', () => {

    beforeEach(() => {
        TestBed.overrideComponent(EpicWpProjectsListComponent, { set: { template: '', imports: [] } })
    })

    /** The list without its grid (jsdom draws no grid): the inputs, the col defs and the events. */
    function create(canEdit?: boolean) {
        const fixture = TestBed.createComponent(EpicWpProjectsListComponent)
        fixture.componentRef.setInput('entitiesList', [PROJECT])
        if (canEdit !== undefined) {
            fixture.componentRef.setInput('canEdit', canEdit)
        }
        return fixture.componentInstance
    }

    /** The events of the actions of a row of the list's grid, the menu included. */
    function rowEvents(component: EpicWpProjectsListComponent): string[] {
        const colDef = component.colDefs().find(item => item.colId === Grid.ColId.actions)!
        const params = colDef.cellRendererParams as AgIconActionsCell.CellExtraParams
        const actions = params.actions as (args: object) => AgIconActionsCell.Action[]
        return actions({}).flatMap(action => [
            ...(action.onClick ? [action.onClick().eventName] : []),
            ...(action.menuActions ?? []).map(menuAction => menuAction.onClick?.()?.eventName as string),
        ])
    }

    it('gives the rows the Edit action only with canEdit, which the page sets for an Expert and above', () => {
        expect(rowEvents(create())).toEqual([Grid.CellEventEvent.Details, Grid.CellEventEvent.Clone])
        expect(rowEvents(create(false))).toEqual([Grid.CellEventEvent.Details, Grid.CellEventEvent.Clone])
        expect(rowEvents(create(true))).toEqual([Grid.CellEventEvent.Edit, Grid.CellEventEvent.Details, Grid.CellEventEvent.Clone])
    })

    it('emits the row of the Edit, the Details and the Clone action', () => {
        const component = create(true)
        const emitted: Record<string, EpicWpProject[]> = { edit: [], details: [], clone: [] }
        component.edit$.subscribe(row => emitted['edit'].push(row))
        component.details$.subscribe(row => emitted['details'].push(row))
        component.clone$.subscribe(row => emitted['clone'].push(row))
        const event = (eventName: Grid.CellEventEvent) =>
            ({ eventName, rowData: PROJECT }) as EpicAgGridCell.CellRendererEvent<Grid.CellEventEvent, unknown, EpicWpProject>

        component.onCellEvent(event(Grid.CellEventEvent.Edit))
        component.onCellEvent(event(Grid.CellEventEvent.Details))
        component.onCellEvent(event(Grid.CellEventEvent.Clone))

        expect(emitted).toEqual({ edit: [PROJECT], details: [PROJECT], clone: [PROJECT] })
    })

})
