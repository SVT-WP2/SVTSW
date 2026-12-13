import { ColDef, GridApi, GridOptions, IRowNode } from 'ag-grid-community'
import {
    AgIconActionsCell,
    AgIconActionsCellComponent,
    AgLabelCell,
    AgLabelCellFactory,
    AgLinkCellFactory,
    EpicAgGrid,
} from 'epic-ui/common/ag-grid'
import { DEFAULT_SYSTEM_COLORS } from 'epic-ui/utils/colors'
import { EpicSvtTestSetup } from 'svt-ts-types'

import { EpicTestProcessingLive } from './epic-test-processing-live.models'

import Live = EpicTestProcessingLive


export namespace EpicSvtTestSetupsGrid {

    export enum ColId {
        id = 'id',
        name = 'name',
        generalLocation = 'generalLocation',
        agent = 'agent',
        actions = 'actions',
    }

    /** A setup of the DB: the rows stay the objects of the store, so that a state of an agent redraws no row. */
    export type RowEntity = EpicSvtTestSetup

    /** The text of a setup that has no name: the DB sends `null` for it. */
    export const NO_NAME = '(no name)'

    /**
     * What the column "Agent" shows (#479): the states of the agents from the facade of the page, and whether the page
     * knows them yet (`statesKnown`). The list puts it into the context of its grid through a holder.
     */
    export type AgentsView = {
        states: Live.States
        known: boolean
    }

    export type AgentsHolder = { current: AgentsView }

    export type GridContext = { agents?: AgentsHolder }

    export const EMPTY_AGENTS: AgentsView = { states: new Map(), known: false }

    export function agentsOf(context: unknown): AgentsView {
        return (context as GridContext | null | undefined)?.agents?.current ?? EMPTY_AGENTS
    }

    /** The summary of the agent of a setup in a view. */
    export function agentOf(testSetupId: number | undefined, view: AgentsView): Live.AgentSummary {
        return Live.agentSummaryOf(testSetupId === undefined ? null : view.states.get(testSetupId), view.known)
    }

    /**
     * The setups whose cell "Agent" changes between two views, or `'all'` when the page has come to know the states (a
     * setup with no state goes from "…" to "No agent").
     */
    export function changedAgentIds(previous: AgentsView, next: AgentsView): number[] | 'all' {
        if (previous.known !== next.known) {
            return 'all'
        }
        const result: number[] = []
        for (const testSetupId of new Set([...previous.states.keys(), ...next.states.keys()])) {
            const before = agentOf(testSetupId, previous)
            const after = agentOf(testSetupId, next)
            if (before.kind !== after.kind || before.text !== after.text || before.tooltip !== after.tooltip
                || before.warning !== after.warning) {
                result.push(testSetupId)
            }
        }
        return result
    }

    /**
     * Puts a new view into the context of the grid (`holder`), and draws again only the cells "Agent" whose summary
     * changed. The rows stay as they are: the Details button is not drawn again (a click on it, and its tooltip, are not
     * lost while the states arrive).
     */
    export function applyAgents(api: GridApi<RowEntity> | undefined, holder: AgentsHolder, next: AgentsView): void {
        const previous = holder.current
        holder.current = next
        if (!api || api.isDestroyed()) {
            return
        }
        const changed = changedAgentIds(previous, next)
        if (changed === 'all') {
            api.refreshCells({ columns: [ColId.agent], force: true })
            return
        }
        const rowNodes = changed
            .map((testSetupId) => api.getRowNode(String(testSetupId)))
            .filter((rowNode): rowNode is IRowNode<RowEntity> => !!rowNode?.data)
        if (rowNodes.length) {
            api.refreshCells({ rowNodes, columns: [ColId.agent], force: true })
        }
    }

    /**
     * The colours and the tooltip of the column "Agent": ready (a warning when the agent refuses every test), busy,
     * offline, no agent or not known yet.
     */
    export function getAgentLabelConfig(summary: Live.AgentSummary): AgLabelCell.Config {
        const tooltip = summary.tooltip ? { tooltip: summary.tooltip } : {}
        if (summary.warning) {
            return { color: DEFAULT_SYSTEM_COLORS.WARNING_400, bgColor: DEFAULT_SYSTEM_COLORS.WARNING_50, ...tooltip }
        }
        switch (summary.kind) {
            case 'ready':
                return { color: DEFAULT_SYSTEM_COLORS.SUCCESS_400, bgColor: DEFAULT_SYSTEM_COLORS.SUCCESS_50, ...tooltip }
            case 'busy':
                return { color: DEFAULT_SYSTEM_COLORS.INFO_400, bgColor: DEFAULT_SYSTEM_COLORS.INFO_50, ...tooltip }
            case 'offline':
                return { color: DEFAULT_SYSTEM_COLORS.WARNING_400, bgColor: DEFAULT_SYSTEM_COLORS.WARNING_50, ...tooltip }
            default:
                return { color: DEFAULT_SYSTEM_COLORS.NEUTRAL_300, bgColor: DEFAULT_SYSTEM_COLORS.NEUTRAL_30, ...tooltip }
        }
    }

    export enum CellEventEvent {
        Details = 'Details',
        // Edit = 'Edit',
        // Clone = 'Clone',
        // Delete = 'Delete',
    }

    // a test setup is always opened on one of its configs — the default one
    export function getDetailsRouterLink(rowData: RowEntity): (string | number)[] {
        return ['../details', rowData.id, 'config', rowData.defaultConfigId]
    }

    export function getColDefs(): ColDef[] {
        return [
            {
                field: ColId.id,
                headerName: 'ID',
                minWidth: 80,
            },
            {
                ...AgLinkCellFactory.createCellSchema<RowEntity, string>({
                    config: ({ rowData }) => ({
                        routerLink: getDetailsRouterLink(rowData),
                        tooltip: 'Details',
                    }),
                }),
                field: ColId.name,
                headerName: 'Name',
                flex: 1,
                minWidth: 200,
                valueFormatter: ({ value }) => (value as string | null) || NO_NAME,
            },
            {
                field: ColId.generalLocation,
                headerName: 'Location',
                flex: 1,
                minWidth: 200,
                valueFormatter: ({ value }) => (value as string | null) || '-',
            },
            {
                // whether an agent serves the setup, its tools, the test it runs (D7 of #470)
                ...AgLabelCellFactory.createCellSchema<RowEntity, string>({
                    config: ({ rowData, params }) => getAgentLabelConfig(agentOf(rowData?.id, agentsOf(params.context))),
                }),
                colId: ColId.agent,
                headerName: 'Agent',
                valueGetter: ({ data, context }) => agentOf(data?.id, agentsOf(context)).text,
                filter: false,
                flex: 1,
                minWidth: 240,
            },
            {
                colId: ColId.actions,
                ...AgIconActionsCell.getCellSchema<RowEntity>({
                    actions: ({ rowData }) => [
                        // {
                        //     icon: 'epic-pencil',
                        //     tooltip: 'Edit',
                        //     onClick: () => ({
                        //         eventName: CellEventEvent.Edit,
                        //     }),
                        // },
                        // {
                        //     icon: 'epic-copy',
                        //     tooltip: 'Clone',
                        //     onClick: () => ({
                        //         eventName: CellEventEvent.Clone,
                        //     }),
                        // },
                        {
                            icon: 'epic-eye-open',
                            tooltip: 'Details',
                            onClick: () => ({
                                eventName: CellEventEvent.Details,
                            }),
                        },
                        // AgIconActionsCell.getMoreAction([
                        // {
                        //     icon: 'epic-pencil',
                        //     title: 'Edit',
                        //     onClick: () => ({
                        //         eventName: CellEventEvent.Edit,
                        //     }),
                        // },
                        // {
                        //     icon: 'epic-copy',
                        //     title: 'Clone',
                        //     onClick: () => ({
                        //         eventName: CellEventEvent.Clone,
                        //     }),
                        // },
                        // {
                        //     icon: 'epic-delete',
                        //     title: 'Delete',
                        //     onClick: () => ({
                        //         eventName: CellEventEvent.Delete,
                        //     }),
                        // },
                        // ]),
                    ],
                }),
                width: AgIconActionsCell.getCellWidth(1),
                cellRenderer: AgIconActionsCellComponent,
            },
        ]
    }

    /** The grid options; with `holder`, the context carries the view of the agents (`applyAgents` changes it). */
    export function getGridOptions(holder?: AgentsHolder): GridOptions<RowEntity> {
        const defaultGridOptions = EpicAgGrid.getDefaultGridOptions<RowEntity>()
        return {
            ...defaultGridOptions,
            context: { ...(defaultGridOptions.context as object | undefined), ...(holder ? { agents: holder } : {}) },
            rowSelection: undefined,
            getRowId: (params) => {
                return params.data.id.toString()
            },
        }
    }

}
