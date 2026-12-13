import { ColDef, GridOptions } from 'ag-grid-community'
import { AgIconActionsCell, AgIconActionsCellComponent, AgLinkCellFactory, EpicAgGrid } from 'epic-ui/common/ag-grid'
import { EpicSvtTestType, EpicSvtTestTypeConfig } from 'svt-ts-types'

import { EpicSvtTestTypeFamily } from './epic-svt-test-type-family.models'


export namespace EpicSvtTestTypesGrid {

    export enum ColId {
        id = 'id',
        name = 'name',
        dutTypes = 'dutTypes',
        family = 'family',
        actions = 'actions',
    }

    export type RowEntity = EpicSvtTestType

    export enum CellEventEvent {
        Details = 'Details',
    }

    // a test type is always opened on one of its configs — there is no default one, so the first is taken
    export function getDetailsRouterLink(rowData: RowEntity, testTypeConfigs: EpicSvtTestTypeConfig[]): (string | number)[] {
        const refConfig = testTypeConfigs.find(item => item.testTypeId === rowData.id)
        return ['../details', rowData.id, 'config', refConfig?.id ?? 0]
    }

    export function getColDefs(testTypeConfigs: EpicSvtTestTypeConfig[] = []): ColDef[] {
        return [
            {
                field: ColId.id,
                headerName: 'ID',
                minWidth: 80,
            },
            {
                ...AgLinkCellFactory.createCellSchema<RowEntity, string>({
                    config: ({ rowData }) => ({
                        routerLink: getDetailsRouterLink(rowData, testTypeConfigs),
                        tooltip: 'Details',
                    }),
                }),
                field: ColId.name,
                headerName: 'Name',
                flex: 1,
                minWidth: 200,
            },
            {
                field: ColId.dutTypes,
                headerName: 'DUT Types',
                flex: 1,
                minWidth: 200,
            },
            {
                // the tool that runs the test type: `<family> / <familyTestType>`, empty when it names none
                colId: ColId.family,
                headerName: 'Family',
                flex: 1,
                minWidth: 200,
                valueGetter: ({ data }) => EpicSvtTestTypeFamily.format(data as RowEntity | undefined),
            },
            {
                colId: ColId.actions,
                ...AgIconActionsCell.getCellSchema<RowEntity>({
                    actions: ({ rowData }) => [
                        {
                            icon: 'epic-eye-open',
                            tooltip: 'Details',
                            onClick: () => ({
                                eventName: CellEventEvent.Details,
                            }),
                        },
                    ],
                }),
                width: AgIconActionsCell.getCellWidth(1),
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
