import { ColDef, GridApi, GridOptions, IRowNode, RowSelectionOptions } from 'ag-grid-community'
import {
    AgIconActionsCell,
    AgIconActionsCellComponent,
    AgLabelCell,
    AgLabelCellFactory,
    AgLinkCell,
    AgLinkCellFactory,
    AgSkeletonCell,
    EpicAgGrid,
} from 'epic-ui/common/ag-grid'
import { toEpicMatOutlinedIcon } from 'epic-ui/common/components'
import { EpicTestProcessingLive } from 'epic-ui/shared/svt-tests'
import { DEFAULT_SYSTEM_COLORS } from 'epic-ui/utils/colors'
import { keyBy } from 'lodash-es'
import moment from 'moment'
import {
    EpicSvtDutEntityName,
    EpicSvtTest,
    EpicSvtTestResultStatus,
    EpicSvtTestSetup,
    EpicSvtTestSetupConfig,
    EpicSvtTestStatus,
    EpicSvtTestType,
    EpicSvtTestTypeConfig,
} from 'svt-ts-types'

import { EpicSvtTestsLive } from './epic-svt-tests-live.models'

import Live = EpicSvtTestsLive


export namespace EpicSvtTestsGrid {

    export enum ColId {
        id = 'id',
        status = 'status',
        resultMessage = 'resultMessage',
        testResultStatus = 'testResultStatus',
        dutEntityName = 'dutEntityName',
        dutId = 'dutId',
        testType = 'testType.name',
        testTypeConfig = 'testTypeConfig.name',
        testSetup = 'testSetup.name',
        testSetupConfig = 'testSetupConfig.name',
        createdAt = 'createdAt',
        createdBy = 'createdByUserName',
        queuedAt = 'queuedAt',
        queuedBy = 'queuedByUserName',
        startedAt = 'startedAt',
        finishedAt = 'finishedAt',
        pathToResult = 'pathToResult',
        actions = 'actions',
    }

    export type RowEntity =
        & EpicSvtTest
        &
        {
            testType: EpicSvtTestType | null
            testTypeConfig: EpicSvtTestTypeConfig | null
            testSetup: EpicSvtTestSetup | null
            testSetupConfig: EpicSvtTestSetupConfig | null
        }

    /** Everything a test refers to by id — all of it comes from the cached facades, none of it is paginated. */
    export type RowEntityRelations = {
        testSetupConfigs: EpicSvtTestSetupConfig[]
        testSetups: EpicSvtTestSetup[]
        testTypeConfigs: EpicSvtTestTypeConfig[]
        testTypes: EpicSvtTestType[]
    }

    export enum CellEventEvent {
        Details = 'Details',
        /** Put the test into the queue of its setup (`run` of `EpicSupervisorFacade`). */
        Run = 'Run',
        /** Cancel a waiting test, after the page asked (`cancel` of `EpicSupervisorFacade`). */
        Cancel = 'Cancel',
        /** Abort a running test, after the page asked (`abort` of `EpicTestProcessingFacade`: directly to the agent). */
        Abort = 'Abort',
    }

    /** The columns whose cells show the live state: they are drawn again when it changes for their row. */
    export const LIVE_COL_IDS: readonly ColId[] = [ColId.status, ColId.resultMessage]

    /** The column of Run and of Cancel or Abort: drawn again only when a button of the row may change (`changedActionRowIds`). */
    export const ACTION_COL_IDS: readonly ColId[] = [ColId.actions]

    /**
     * How many rows one block holds, i.e. how many rows a single API call brings in. The grid keeps every block
     * it has loaded, so this is the size of one round trip, not a cap on what the user can scroll through.
     */
    export const BLOCK_SIZE = 100

    /**
     * A test only knows the ids of its two configs — the test type and the test setup they belong to are the
     * ones of the config, so they are resolved through it rather than looked up on the test itself.
     */
    export function toRowEntities(tests: EpicSvtTest[], relations: RowEntityRelations): RowEntity[] {
        const testSetupConfigsMap = keyBy(relations.testSetupConfigs, 'id')
        const testSetupsMap = keyBy(relations.testSetups, 'id')
        const testTypeConfigsMap = keyBy(relations.testTypeConfigs, 'id')
        const testTypesMap = keyBy(relations.testTypes, 'id')

        return tests.map((item) => {
            const testTypeConfig = testTypeConfigsMap[item.testTypeConfigId] || null
            const testSetupConfig = testSetupConfigsMap[item.testSetupConfigId] || null

            return {
                ...item,
                testType: testTypeConfig ? testTypesMap[testTypeConfig.testTypeId] || null : null,
                testTypeConfig,
                testSetup: testSetupConfig ? testSetupsMap[testSetupConfig.setupId] || null : null,
                testSetupConfig,
            } satisfies RowEntity
        })
    }

    /**
     * The status is undefined while the row is still an unloaded placeholder of the infinite row model — every
     * cell config getter here has to survive a row without data.
     */
    /** Colours a status wears, the very same ones in the grid cell and in the statistics boxes above it. */
    export type StatusLabelConfig = Required<Pick<AgLabelCell.Config, 'color' | 'bgColor'>>

    export function getStatusLabelConfig(status: EpicSvtTestStatus | undefined): StatusLabelConfig {
        switch (status) {
            case EpicSvtTestStatus.Completed:
                return { color: DEFAULT_SYSTEM_COLORS.SUCCESS_400, bgColor: DEFAULT_SYSTEM_COLORS.SUCCESS_50 }
            case EpicSvtTestStatus.Running:
                return { color: DEFAULT_SYSTEM_COLORS.INFO_400, bgColor: DEFAULT_SYSTEM_COLORS.INFO_50 }
            // a colour of its own: the indigo of the qualitative palette, which no other status wears (#489)
            case EpicSvtTestStatus.Queued:
                return { color: DEFAULT_SYSTEM_COLORS.QUALITATIVE_4, bgColor: DEFAULT_SYSTEM_COLORS.QUALITATIVE_PAIRED_7 }
            case EpicSvtTestStatus.Failed:
                return { color: DEFAULT_SYSTEM_COLORS.ERROR_400, bgColor: DEFAULT_SYSTEM_COLORS.ERROR_50 }
            case EpicSvtTestStatus.Cancelled:
                return { color: DEFAULT_SYSTEM_COLORS.WARNING_400, bgColor: DEFAULT_SYSTEM_COLORS.WARNING_50 }
            // EpicSvtTestStatus.Pending and the not yet loaded row
            default:
                return { color: DEFAULT_SYSTEM_COLORS.NEUTRAL_300, bgColor: DEFAULT_SYSTEM_COLORS.NEUTRAL_30 }
        }
    }

    export function getResultStatusLabelConfig(resultStatus: EpicSvtTestResultStatus | null | undefined): StatusLabelConfig {
        switch (resultStatus) {
            case EpicSvtTestResultStatus.Success:
                return { color: DEFAULT_SYSTEM_COLORS.SUCCESS_400, bgColor: DEFAULT_SYSTEM_COLORS.SUCCESS_50 }
            case EpicSvtTestResultStatus.PartialSuccess:
            case EpicSvtTestResultStatus.Cancelled:
                return { color: DEFAULT_SYSTEM_COLORS.WARNING_400, bgColor: DEFAULT_SYSTEM_COLORS.WARNING_50 }
            case EpicSvtTestResultStatus.Failure:
            case EpicSvtTestResultStatus.Error:
                return { color: DEFAULT_SYSTEM_COLORS.ERROR_400, bgColor: DEFAULT_SYSTEM_COLORS.ERROR_50 }
            // no result yet (null) and the not yet loaded row
            default:
                return { color: DEFAULT_SYSTEM_COLORS.NEUTRAL_300, bgColor: DEFAULT_SYSTEM_COLORS.NEUTRAL_30 }
        }
    }

    /**
     * The end of a result message that the agent of a test setup records when it does not know what the tool left on the
     * setup (a tool that crashed, a test that did not stop, an agent that stopped during a test: the outcomes of
     * `TestProcessingAgent/src/modules/run/svt-test-processing-agent-run-texts.ts`). Such a message asks a person to look
     * at the setup, so the list shows it as a warning.
     */
    export const UNKNOWN_SETUP_STATE_TEXT = EpicTestProcessingLive.UNKNOWN_SETUP_STATE_TEXT

    /** The class of the cell of a result message that asks a person to look at the setup. */
    export const RESULT_MESSAGE_WARNING_CLASS = 'epic-color-warning-300'

    export function isResultMessageWarning(resultMessage: string | null | undefined): boolean {
        return EpicTestProcessingLive.isWarningMessage(resultMessage)
    }

    /** The colours and the tooltip of the status cell, with the live state (`EpicSvtTestsLive.statusCellOf`). */
    export function getStatusCellConfig(cell: Live.StatusCell): AgLabelCell.Config {
        const colors = cell.aborting ? getStatusLabelConfig(EpicSvtTestStatus.Cancelled) : getStatusLabelConfig(cell.status)
        return cell.tooltip ? { ...colors, tooltip: cell.tooltip } : colors
    }

    /**
     * Run (the play icon: into the queue of its setup) and the stop icon of a row: Cancel of a waiting test, or Abort of a
     * running one (`EpicSvtTestsLive.stopKindOf`); the Supervisor and the agent decide whether a test can run (D4).
     */
    export function getRowActions(rowData: RowEntity | undefined, view: Live.View): AgIconActionsCell.Action[] {
        const stop = Live.stopKindOf(rowData, view)
        return [
            {
                icon: toEpicMatOutlinedIcon('play_circle'),
                onClick: () => ({
                    eventName: CellEventEvent.Run,
                }),
                disabled: !Live.canRun(rowData, view),
                tooltip: Live.TEXT.run,
            },
            stop === 'cancel'
                ? {
                    icon: toEpicMatOutlinedIcon('stop_circle'),
                    onClick: () => ({
                        eventName: CellEventEvent.Cancel,
                    }),
                    disabled: !Live.canCancel(rowData, view),
                    tooltip: Live.TEXT.cancel,
                }
                : {
                    icon: toEpicMatOutlinedIcon('stop_circle'),
                    onClick: () => ({
                        eventName: CellEventEvent.Abort,
                    }),
                    disabled: !Live.canAbort(rowData, view),
                    tooltip: Live.TEXT.abort,
                },
        ]
    }

    /**
     * Puts a new live view into the context of the grid (`holder`), and draws again the live cells of the rows whose
     * live state changed: a new progress draws the status of one row, not the list. The buttons of a row are drawn again
     * only when they may change: a cell that is drawn again while the mouse is on it loses the click.
     */
    export function applyLiveView(api: GridApi<RowEntity> | undefined, holder: Live.Holder, next: Live.View): void {
        const previous = holder.current
        holder.current = next
        if (!api || api.isDestroyed()) {
            return
        }
        const rowNodesOf = (testIds: number[]) => testIds
            .map((testId) => api.getRowNode(String(testId)))
            .filter((rowNode): rowNode is IRowNode<RowEntity> => !!rowNode?.data)
        const rowNodes = rowNodesOf(Live.changedRowIds(previous, next))
        if (rowNodes.length) {
            api.refreshCells({ rowNodes, columns: [...LIVE_COL_IDS], force: true })
        }
        const actionRowNodes = rowNodesOf(Live.changedActionRowIds(previous, next))
        if (actionRowNodes.length) {
            api.refreshCells({ rowNodes: actionRowNodes, columns: [...ACTION_COL_IDS], force: true })
        }
    }

    /**
     * The DUT is one of three different entities and `dutId` is only unique per entity, so `dutEntityName` is
     * what decides which details page the id belongs to.
     */
    export function getDutLinkConfig(
        dutEntityName: EpicSvtDutEntityName | undefined, dutId: number | undefined): AgLinkCell.Config {

        if (!dutEntityName || !dutId) {
            return {}
        }

        switch (dutEntityName) {
            case EpicSvtDutEntityName.Asic:
                return { routerLink: ['/asics/details', dutId], tooltip: 'Open ASIC' }
            case EpicSvtDutEntityName.Chip:
                return { routerLink: ['/chips/details', dutId], tooltip: 'Open Chip' }
            case EpicSvtDutEntityName.ChipBlock:
                return { routerLink: ['/chip-blocks/details', dutId], tooltip: 'Open Chip Block' }
            default:
                return {}
        }
    }

    export function getTestTypeLinkConfig(testType: EpicSvtTestType | null): AgLinkCell.Config {
        return {
            routerLink: testType
                ? ['/admin/svt-test/test-types/details', testType.id]
                : undefined,
            tooltip: testType ? 'Open Test Type' : undefined,
        }
    }

    export function getTestTypeConfigLinkConfig(testTypeConfig: EpicSvtTestTypeConfig | null): AgLinkCell.Config {
        return {
            routerLink: testTypeConfig
                ? ['/admin/svt-test/test-types/details', testTypeConfig.testTypeId, 'config', testTypeConfig.id]
                : undefined,
            tooltip: testTypeConfig ? 'Open Test Type Config' : undefined,
        }
    }

    export function getTestSetupLinkConfig(testSetup: EpicSvtTestSetup | null): AgLinkCell.Config {
        return {
            routerLink: testSetup
                ? ['/admin/svt-test/test-setups/details', testSetup.id]
                : undefined,
            tooltip: testSetup ? 'Open Test Setup' : undefined,
        }
    }

    export function getTestSetupConfigLinkConfig(testSetupConfig: EpicSvtTestSetupConfig | null): AgLinkCell.Config {
        return {
            routerLink: testSetupConfig
                ? ['/admin/svt-test/test-setups/details', testSetupConfig.setupId, 'config', testSetupConfig.id]
                : undefined,
            tooltip: testSetupConfig ? 'Open Test Setup Config' : undefined,
        }
    }

    /** Columns a caller does not want. A page that already is one single DUT has no use for the DUT ones. */
    export type ColDefsOptions = {
        excludeColIds?: ColId[]
        /**
         * The user may run, cancel and abort tests: the role `User` or above, which the page decides with `epicHasRole`
         * (D5 of #470, D11 of #471). Without it the list has no actions column.
         */
        canRun?: boolean
    }

    export function getColDefs(options: ColDefsOptions = {}): ColDef<RowEntity>[] {
        const excludeColIds = [...(options.excludeColIds || []), ...(options.canRun ? [] : [ColId.actions])]
        const colDefs: ColDef<RowEntity>[] = [
            {
                field: ColId.id,
                headerName: 'ID',
                minWidth: 80,
                width: 80,
            },
            {
                // the status of the DB, "Running 37 %" / "Aborting" while an agent shows the test, or "Queued (3)" with the
                // place in the queue (the live view of the context, which the list puts there)
                ...AgLabelCellFactory.createCellSchema<RowEntity, EpicSvtTestStatus>({
                    config: ({ rowData, params }) => getStatusCellConfig(Live.statusCellOf(rowData, Live.viewOf(params.context))),
                }),
                filter: false,
                field: ColId.status,
                headerName: 'Status',
                minWidth: 140,
                width: 150,
                valueFormatter: ({ data, context }) => Live.statusCellOf(data, Live.viewOf(context)).text,
            },
            {
                // the one line of how the test ended: cut with an ellipsis in the cell, the whole of it in the tooltip
                field: ColId.resultMessage,
                headerName: 'Result',
                minWidth: 160,
                width: 280,
                // the message of the row, or the one of the `last` of an agent while the row was not read again
                valueGetter: ({ data, context }) => Live.resultMessageOf(data, Live.viewOf(context)),
                valueFormatter: ({ value }) => (value as string | null) || '',
                tooltipValueGetter: ({ value }) => (value as string | null) || undefined,
                // rules, not `cellClass`: the live view refreshes the cell, and a refresh removes only a class of a rule
                cellClassRules: {
                    [RESULT_MESSAGE_WARNING_CLASS]: ({ value }) => isResultMessageWarning(value as string | null),
                },
            },
            {
                field: ColId.dutEntityName,
                headerName: 'DUT Entity',
                minWidth: 120,
            },
            {
                ...AgLinkCellFactory.createCellSchema<RowEntity, number>({
                    config: ({ rowData }) => getDutLinkConfig(rowData?.dutEntityName, rowData?.dutId),
                }),
                filter: false,
                field: ColId.dutId,
                headerName: 'DUT ID',
                minWidth: 80,
            },
            {
                ...AgLinkCellFactory.createCellSchema<RowEntity, string>({
                    config: ({ rowData }) => getTestTypeLinkConfig(rowData?.testType || null),
                }),
                filter: false,
                field: ColId.testType,
                headerName: 'Test Type',
                flex: 1,
                minWidth: 180,
            },
            {
                ...AgLinkCellFactory.createCellSchema<RowEntity, string>({
                    config: ({ rowData }) => getTestTypeConfigLinkConfig(rowData?.testTypeConfig || null),
                }),
                filter: false,
                field: ColId.testTypeConfig,
                headerName: 'Test Type Config',
                flex: 1,
                minWidth: 220,
            },
            {
                ...AgLinkCellFactory.createCellSchema<RowEntity, string>({
                    config: ({ rowData }) => getTestSetupLinkConfig(rowData?.testSetup || null),
                }),
                filter: false,
                field: ColId.testSetup,
                headerName: 'Test Setup',
                flex: 1,
                minWidth: 180,
            },
            {
                ...AgLinkCellFactory.createCellSchema<RowEntity, string>({
                    config: ({ rowData }) => getTestSetupConfigLinkConfig(rowData?.testSetupConfig || null),
                }),
                filter: false,
                field: ColId.testSetupConfig,
                headerName: 'Test Setup Config',
                flex: 1,
                minWidth: 220,
            },
            {
                field: ColId.createdAt,
                headerName: 'Created At',
                minWidth: 200,
                valueFormatter: (params) => params.value ? moment(params.value).format('DD.MM.YY - HH:mm:ss') : '-',
            },
            {
                // the name of the user who created the test; a test from before the users has none
                field: ColId.createdBy,
                headerName: 'Created By',
                minWidth: 160,
                valueFormatter: ({ value }) => (value as string | null) || '-',
            },
            {
                // when a run of the test was requested (the queue of its setup); it stays after the start and the end
                field: ColId.queuedAt,
                headerName: 'Queued At',
                minWidth: 200,
                valueFormatter: (params) => params.value ? moment(params.value).format('DD.MM.YY - HH:mm:ss') : '-',
            },
            {
                // the name of the user who requested the run
                field: ColId.queuedBy,
                headerName: 'Queued By',
                minWidth: 160,
                valueFormatter: ({ value }) => (value as string | null) || '-',
            },
            {
                field: ColId.startedAt,
                headerName: 'Started At',
                minWidth: 200,
                valueFormatter: (params) => params.value ? moment(params.value).format('DD.MM.YY - HH:mm:ss') : '-',
            },
            {
                field: ColId.finishedAt,
                headerName: 'Finished At',
                minWidth: 200,
                valueFormatter: (params) => params.value ? moment(params.value).format('DD.MM.YY - HH:mm:ss') : '-',
            },
            {
                field: ColId.pathToResult,
                headerName: 'Path To Result',
                minWidth: 200,
                valueFormatter: ({ value }) => (value as string) || '-',
            },
            {
                colId: ColId.actions,
                ...AgIconActionsCell.getCellSchema<RowEntity>({
                    actions: ({ rowData, params }) => getRowActions(rowData, Live.viewOf(params.context)),
                }),
                width: AgIconActionsCell.getCellWidth(2),
                cellRenderer: AgIconActionsCellComponent,
            },
        ]

        return colDefs.filter(item => !excludeColIds.includes((item.colId || item.field) as ColId))
    }

    /**
     * The row selection of a list of tests (#491): a check box per row, for a user who may run tests (`canRun`, the role
     * `User` or above, which the page decides with `epicHasRole`); none without it. A click on a row picks nothing (the
     * buttons of a row stay as they are). `infinite` (`/svt-tests`, rows in blocks): only a loaded row has a check box and
     * can be picked, and there is no check box in the header (no "select all" of rows that are not loaded). The grid makes
     * the rows of a block on its way selectable and asks `isRowSelectable` only when their data comes, so the check box
     * of such a row is hidden by `checkboxes`, which the grid asks again when the data of the row comes (SHOULD-2 of the
     * review). `clientSide` (the list of a
     * device, every row of the device): the check box of the header picks the rows that pass the filter (the filter bar
     * gives the grid only those).
     */
    export function getRowSelection(canRun: boolean, rowModel: 'infinite' | 'clientSide'): RowSelectionOptions<RowEntity> | undefined {
        if (!canRun) {
            return undefined
        }
        return rowModel === 'infinite'
            ? {
                mode: 'multiRow',
                checkboxes: ({ data }) => !!data,
                headerCheckbox: false,
                enableClickSelection: false,
                isRowSelectable: (rowNode) => !!rowNode.data,
                hideDisabledCheckboxes: true,
            }
            : {
                mode: 'multiRow',
                checkboxes: true,
                headerCheckbox: true,
                selectAll: 'filtered',
                enableClickSelection: false,
            }
    }

    /**
     * Lets go of the picked rows of `testIds`, or of every picked row (#491). A picked row is found among the picked nodes
     * of the grid, so also one of a block that the infinite row model loaded again.
     */
    export function deselect(api: GridApi<RowEntity> | undefined, testIds?: readonly number[]): void {
        if (!api || api.isDestroyed()) {
            return
        }
        if (!testIds) {
            api.deselectAll()
            return
        }
        const ids = new Set(testIds)
        const nodes = api.getSelectedNodes().filter((rowNode) => !!rowNode.data && ids.has(rowNode.data.id))
        if (nodes.length) {
            api.setNodesSelected({ nodes, newValue: false })
        }
    }

    /** The context of a list: the holder of its live view, which its cells read (`applyLiveView` changes it). */
    export function getLiveContext(holder: Live.Holder): Live.GridContext {
        return { live: holder }
    }

    export function getGridOptions(holder?: Live.Holder): GridOptions<RowEntity> {
        const defaultGridOptions = EpicAgGrid.getDefaultGridOptions<RowEntity>()

        return {
            ...defaultGridOptions,
            context: { ...(defaultGridOptions.context as object | undefined), ...(holder ? getLiveContext(holder) : {}) },
            rowSelection: undefined,
            // the list is filtered / ordered by the API — no client side sorting or filtering here
            defaultColDef: {
                ...defaultGridOptions.defaultColDef,
                sortable: false,
                filter: false,
                floatingFilter: false,
                // rows of a block that is still on its way are filled with skeleton bars
                cellRendererSelector: AgSkeletonCell.getLoadingCellRendererSelector<RowEntity>(),
            },
            getRowId: ({ data }) => data.id.toString(),
            // rows are fetched block by block from the paginated endpoint as the user scrolls, never all at once
            rowModelType: 'infinite',
            cacheBlockSize: BLOCK_SIZE,
            // a pager over blocks the grid has not loaded yet makes no sense — the list scrolls instead
            pagination: false,
            paginationAutoPageSize: false,
            // dragging the scrollbar across many blocks must not fire a request for every one of them
            blockLoadDebounceMillis: 200,
        }
    }

    /**
     * Grid options of a list that already holds every row it will ever show — see `EpicSvtDutTestsDataSource`.
     * Sorting and paging are the grid's own here, while filtering stays with the filter bar above it. The rows
     * arrive newest first, which is the order the grid keeps as long as no column is sorted by hand.
     */
    export function getClientSideGridOptions(holder?: Live.Holder): GridOptions<RowEntity> {
        const defaultGridOptions = EpicAgGrid.getDefaultGridOptions<RowEntity>()

        return {
            ...defaultGridOptions,
            context: { ...(defaultGridOptions.context as object | undefined), ...(holder ? getLiveContext(holder) : {}) },
            rowSelection: undefined,
            defaultColDef: {
                ...defaultGridOptions.defaultColDef,
                filter: false,
                floatingFilter: false,
            },
            getRowId: ({ data }) => data.id.toString(),
        }
    }


}
