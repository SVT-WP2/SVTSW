import { CellClassParams, ColDef, ITooltipParams, ValueFormatterParams } from 'ag-grid-community'
import { AgIconActionsCell } from 'epic-ui/common/ag-grid'

import { EpicWpProjectsAdminGrid } from './epic-wp-projects-admin-grid.models'

import Grid = EpicWpProjectsAdminGrid


/** The column of the id, from the col defs. */
function column(colDefs: ColDef[], colId: Grid.ColId): ColDef {
    return colDefs.find(colDef => (colDef.field ?? colDef.colId) === colId)!
}

/** The events of the actions of a row, the actions of the menu included. */
function eventsOf(actions: AgIconActionsCell.Action[]): string[] {
    return actions.flatMap(action => [
        ...(action.onClick ? [action.onClick().eventName] : []),
        ...(action.menuActions ?? []).map(menuAction => menuAction.onClick?.()?.eventName as string),
    ])
}

describe('EpicWpProjectsAdminGrid', () => {

    it('has a column of the alignment project, next to the dies', () => {
        const colIds = Grid.getColDefs().map(colDef => colDef.field ?? colDef.colId)

        expect(colIds).toContain(Grid.ColId.alignmentProjectName)
        expect(colIds.indexOf(Grid.ColId.alignmentProjectName)).toBe(colIds.indexOf(Grid.ColId.homeDie) + 1)
        expect(column(Grid.getColDefs(), Grid.ColId.alignmentProjectName).headerName).toBe('Alignment Project')
    })

    it('shows a die as it is, and another text or none with a mark and the error colour', () => {
        const die = column(Grid.getColDefs(), Grid.ColId.alignmentDie)
        const format = (value: string | null) => (die.valueFormatter as (params: ValueFormatterParams) => string)(
            { value } as ValueFormatterParams,
        )
        const cellClass = (value: string | null) => (die.cellClass as (params: CellClassParams) => string | undefined)(
            { value } as CellClassParams,
        )

        expect(format('-1,1')).toBe('-1,1')
        expect(cellClass('-1,1')).toBeUndefined()
        expect(format('1.1')).toBe('1.1 (not a die)')
        expect(cellClass('1.1')).toBe(Grid.NOT_A_DIE_CLASS)
        expect(format(null)).toBe('(not set)')
        expect(cellClass(null)).toBe('epic-color-error-300')
    })

    it('gives the Edit action to an Expert and above only; Details and Clone to everyone', () => {
        expect(eventsOf(Grid.getRowActions(true)))
            .toEqual([Grid.CellEventEvent.Edit, Grid.CellEventEvent.Details, Grid.CellEventEvent.Clone])
        expect(eventsOf(Grid.getRowActions(false))).toEqual([Grid.CellEventEvent.Details, Grid.CellEventEvent.Clone])
    })

    it('explains the mark of a die that is not a die in a tooltip, and nothing for a die', () => {
        const die = column(Grid.getColDefs(), Grid.ColId.alignmentDie)
        const tooltip = (value: string | null) => die.tooltipValueGetter!({ value } as ITooltipParams)

        expect(tooltip('-1,1')).toBeUndefined()
        expect(tooltip('1.1')).toBe('Not a die: col,row, for example -1,1. Correct it with Edit.')
        expect(tooltip(null)).toBe('Not a die: col,row, for example -1,1. Correct it with Edit.')
    })

    it('puts the actions of the role into the column of the actions', () => {
        const events = (canEdit: boolean) => {
            const params = column(Grid.getColDefs({ canEdit }), Grid.ColId.actions).cellRendererParams as AgIconActionsCell.CellExtraParams
            return eventsOf((params.actions as (args: object) => AgIconActionsCell.Action[])({}))
        }

        expect(events(true)).toEqual([Grid.CellEventEvent.Edit, Grid.CellEventEvent.Details, Grid.CellEventEvent.Clone])
        expect(events(false)).toEqual([Grid.CellEventEvent.Details, Grid.CellEventEvent.Clone])
    })

    it('makes the column of the actions wide enough for the Edit action', () => {
        const width = (canEdit: boolean) => column(Grid.getColDefs({ canEdit }), Grid.ColId.actions).width

        expect(width(true)).toBe(AgIconActionsCell.getCellWidth(3))
        expect(width(false)).toBe(AgIconActionsCell.getCellWidth(2))
        expect(column(Grid.getColDefs(), Grid.ColId.actions).width).toBe(AgIconActionsCell.getCellWidth(2))
    })

})
