import { CellClassParams, ColDef, GridOptions, ValueFormatterParams, ValueGetterParams } from 'ag-grid-community'
import { AgIconActionsCell, AgIconActionsCellComponent, EpicAgGrid } from 'epic-ui/common/ag-grid'
import { EpicWaferType, EpicWpMachine, EpicWpProject, isEpicWpDie } from 'svt-ts-types'


export namespace EpicWpProjectsAdminGrid {

    export enum ColId {
        id = 'id',
        wpMachineId = 'wpMachineId',
        waferTypeId = 'waferTypeId',
        name = 'name',
        asicFamilyType = 'asicFamilyType',
        orientation = 'orientation',
        alignmentDie = 'alignmentDie',
        homeDie = 'homeDie',
        alignmentProjectName = 'alignmentProjectName',
        actions = 'actions',
    }

    /** The API serves ids only — the joined `wpMachine` / `waferType` are a UI-side extension (not populated yet). */
    export type RowEntity = EpicWpProject & {
        wpMachine?: EpicWpMachine
        waferType?: EpicWaferType
    }

    export enum CellEventEvent {
        Details = 'Details',
        Edit = 'Edit',
        Clone = 'Clone',
        // Delete = 'Delete',
    }

    export type ColDefsOptions = {
        /** The user is an `Expert` or above (`epicHasRole`): the rows get the Edit action. */
        canEdit: boolean
    }

    /** The class of an alignment die that is not a die (a row written before the die rule): the error colour. */
    export const NOT_A_DIE_CLASS = 'epic-color-error-300'

    /**
     * The text of the alignment die. A row written before the die rule (#461) may hold another text (`1.1`) or none: it
     * is shown as it is, with a mark, so that an Expert corrects it with the Edit action.
     */
    export function formatAlignmentDie(alignmentDie: string | null | undefined): string {
        if (isEpicWpDie(alignmentDie)) {
            return alignmentDie!
        }
        return alignmentDie ? `${alignmentDie} (not a die)` : '(not set)'
    }

    /** The actions of a row: Details always, Edit for an `Expert` and above, Clone in the menu. */
    export function getRowActions(canEdit: boolean): AgIconActionsCell.Action[] {
        return [
            ...(canEdit
                ? [{
                    icon: 'epic-pencil',
                    tooltip: 'Edit',
                    onClick: () => ({
                        eventName: CellEventEvent.Edit,
                    }),
                }]
                : []),
            {
                icon: 'epic-eye-open',
                tooltip: 'Details',
                onClick: () => ({
                    eventName: CellEventEvent.Details,
                }),
            },
            AgIconActionsCell.getMoreAction([
                {
                    icon: 'epic-copy',
                    title: 'Clone',
                    onClick: () => ({
                        eventName: CellEventEvent.Clone,
                    }),
                },
                // {
                //     icon: 'epic-delete',
                //     title: 'Delete',
                //     onClick: () => ({
                //         eventName: CellEventEvent.Delete,
                //     }),
                // },
            ]),
        ]
    }

    export function getColDefs(options: ColDefsOptions = { canEdit: false }): ColDef[] {
        return [
            {
                field: ColId.id,
                headerName: 'ID',
                flex: 1,
                minWidth: 80,
            },
            {
                field: ColId.wpMachineId,
                headerName: 'WP Machine',
                flex: 1,
                valueGetter: (params: ValueGetterParams<RowEntity>) => params.data?.wpMachine?.name ?? params.data?.wpMachineId,
            },
            {
                field: ColId.name,
                headerName: 'Name',
                flex: 1,
                minWidth: 200,
            },
            {
                field: ColId.waferTypeId,
                headerName: 'Wafer Type',
                flex: 1,
                valueGetter: (params: ValueGetterParams<RowEntity>) => params.data?.waferType?.name ?? params.data?.waferTypeId,
            },
            {
                field: ColId.asicFamilyType,
                headerName: 'ASIC Family Type',
                flex: 1,
                minWidth: 150,
            },
            {
                field: ColId.orientation,
                headerName: 'Wafer Orientation',
            },
            {
                field: ColId.alignmentDie,
                headerName: 'Alignment Die',
                width: 130,
                valueFormatter: (params: ValueFormatterParams<RowEntity, string | null>) => formatAlignmentDie(params.value),
                cellClass: (params: CellClassParams<RowEntity, string | null>) => (
                    isEpicWpDie(params.value) ? undefined : NOT_A_DIE_CLASS
                ),
                tooltipValueGetter: (params) => (
                    isEpicWpDie(params.value) ? undefined : 'Not a die: col,row, for example -1,1. Correct it with Edit.'
                ),
            },
            {
                field: ColId.homeDie,
                headerName: 'Home Die',
                width: 100,
            },
            {
                field: ColId.alignmentProjectName,
                headerName: 'Alignment Project',
                flex: 1,
                minWidth: 160,
            },
            {
                colId: ColId.actions,
                ...AgIconActionsCell.getCellSchema<RowEntity>({
                    actions: () => getRowActions(options.canEdit),
                }),
                width: AgIconActionsCell.getCellWidth(options.canEdit ? 3 : 2),
                cellRenderer: AgIconActionsCellComponent,
            },
        ]
    }

    export function getGridOptions(): GridOptions<RowEntity> {
        return {
            ...EpicAgGrid.getDefaultGridOptions<RowEntity>(),
            rowSelection: undefined,
            getRowId: (params) => {
                return params.data.id.toString()
            },
        }
    }

}
