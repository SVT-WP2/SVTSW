import { ColDef, GridApi, IRowNode, ValueFormatterParams, ValueGetterParams } from 'ag-grid-community'
import { EpicTestProcessingMock } from 'epic-ui/api/__mock__'
import { AgLabelCell, EpicAgGridCell } from 'epic-ui/common/ag-grid'
import { DEFAULT_SYSTEM_COLORS } from 'epic-ui/utils/colors'
import { EpicSvtTestSetup, EpicTestProcessingSetupState, EpicTestProcessingState } from 'svt-ts-types'

import { EpicSvtTestSetupsGrid } from './epic-svt-test-setups-grid.models'
import { EpicTestProcessingLive } from './epic-test-processing-live.models'

import Grid = EpicSvtTestSetupsGrid
import Mock = EpicTestProcessingMock


const SETUPS: EpicSvtTestSetup[] = [
    { id: 1, name: 'Dummy bench 1', defaultConfigId: 1, generalLocation: 'CERN' },
    { id: 2, name: 'Dummy bench 2', defaultConfigId: 2, generalLocation: 'CERN' },
    { id: 3, name: 'Old bench', defaultConfigId: 3, generalLocation: 'CERN' },
    // the DB sends null for a setup without a name or a location
    { id: 4, name: null as unknown as string, defaultConfigId: 4, generalLocation: null as unknown as string },
]

const AT = '2026-12-12T08:00:05.000Z'

function setupState(
    testSetupId: number,
    online: boolean,
    current: number | null = null,
    change: Partial<EpicTestProcessingState> = {},
): EpicTestProcessingSetupState {
    return {
        testSetupId,
        online,
        receivedAt: AT,
        state: Mock.newState(testSetupId, { current: current === null ? null : Mock.newCurrent(current), ...change }),
    }
}

function column(colId: Grid.ColId): ColDef {
    const colDef = Grid.getColDefs().find((item) => (item.colId ?? item.field) === colId)
    if (!colDef) {
        throw new Error(`No column ${colId}`)
    }
    return colDef
}

function view(states: EpicTestProcessingSetupState[], known = true): Grid.AgentsView {
    return { states: new Map(states.map((item) => [item.testSetupId, item])), known }
}

/** The text and the label config of the cell "Agent" of a row, with a view in the context of the grid. */
function cellOf(rowData: Grid.RowEntity, agents: Grid.AgentsView): { text: string; config: AgLabelCell.Config } {
    const colDef = column(Grid.ColId.agent)
    const context = { agents: { current: agents } }
    const text = (colDef.valueGetter as (params: ValueGetterParams<Grid.RowEntity>) => string)(
        { data: rowData, context } as ValueGetterParams<Grid.RowEntity>,
    )
    const config = ((colDef.cellRendererParams as AgLabelCell.CellExtraParams<Grid.RowEntity>).config as
        (args: EpicAgGridCell.CellParamValueGetterArgs<Grid.RowEntity>) => AgLabelCell.Config)(
        { rowData, params: { context } } as EpicAgGridCell.CellParamValueGetterArgs<Grid.RowEntity>,
    )
    return { text, config }
}

describe('EpicSvtTestSetupsGrid: the column "Agent" (#479)', () => {

    const agents = view([setupState(1, true), setupState(2, true, 12), setupState(3, false)])

    it('says for each setup what its agent does: ready, busy, offline, or no agent', () => {
        expect(SETUPS.map((setup) => cellOf(setup, agents).text)).toEqual([
            'Ready: Dummy',
            'Runs test 12 (30 %)',
            'Offline since 12.12.26 - 08:00:05',
            'No agent',
        ])
        expect(cellOf(SETUPS[0], Grid.EMPTY_AGENTS).text).toBe('…')
    })

    it('wears a colour for each of them, with the tooltip of the summary', () => {
        const configs = SETUPS.map((setup) => cellOf(setup, agents).config)

        expect(configs[0]).toMatchObject({ color: DEFAULT_SYSTEM_COLORS.SUCCESS_400 })
        expect(configs[1]).toMatchObject({ color: DEFAULT_SYSTEM_COLORS.INFO_400, tooltip: 'phase running · step 3 of 10: 30 V' })
        expect(configs[2]).toMatchObject({ color: DEFAULT_SYSTEM_COLORS.WARNING_400 })
        expect(configs[3]).toMatchObject({ color: DEFAULT_SYSTEM_COLORS.NEUTRAL_300 })
    })

    it('says "…" for a setup without a state while the page does not know the states yet, and "No agent" once it does', () => {
        expect(cellOf(SETUPS[3], view([], false)))
            .toMatchObject({ text: '…', config: { tooltip: 'The state of the agents is being read' } })
        expect(cellOf(SETUPS[0], view([setupState(1, true)], false)).text).toBe('Ready: Dummy')
        expect(cellOf(SETUPS[3], view([], true)).text).toBe('No agent')
    })

    it('keeps "Ready" of an agent that refuses every test, in the colours of a warning, with the problem as the tooltip', () => {
        const db = { reachable: false, checkedAt: AT, lastError: 'The DB agent does not answer' }
        const unreachable = setupState(1, true, null, { db })

        expect(cellOf(SETUPS[0], view([unreachable]))).toEqual({
            text: 'Ready: Dummy',
            config: {
                color: DEFAULT_SYSTEM_COLORS.WARNING_400,
                bgColor: DEFAULT_SYSTEM_COLORS.WARNING_50,
                tooltip: 'The DB agent does not answer',
            },
        })
    })

    it('shows a setup without a name or a location', () => {
        const format = (colId: Grid.ColId, value: unknown) => (column(colId).valueFormatter as (params: ValueFormatterParams) => string)(
            { value } as ValueFormatterParams,
        )

        expect(format(Grid.ColId.name, null)).toBe('(no name)')
        expect(format(Grid.ColId.name, 'Dummy bench 1')).toBe('Dummy bench 1')
        expect(format(Grid.ColId.generalLocation, null)).toBe('-')
    })

    describe('a state of an agent draws again only the cells "Agent" that change, never a row (SHOULD 1 of the review)', () => {

        function fakeApi() {
            const rowNodes = new Map(SETUPS.map((setup) => [String(setup.id), { data: setup } as IRowNode<Grid.RowEntity>]))
            const api = { isDestroyed: () => false, getRowNode: (id: string) => rowNodes.get(id), refreshCells: vi.fn() }
            return { api, rowNodes, grid: api as unknown as GridApi<Grid.RowEntity> }
        }

        it('gives the setups whose summary changed; a new state with the same summary changes nothing', () => {
            const before = view([setupState(1, true), setupState(2, true, 12)])
            const heartbeat = view([{ ...setupState(1, true), receivedAt: '2026-12-12T08:00:10.000Z' }, setupState(2, true, 12)])
            const next = view([setupState(1, true, 13), setupState(2, true, 12), setupState(3, false)])

            expect(Grid.changedAgentIds(before, heartbeat)).toEqual([])
            expect(Grid.changedAgentIds(before, next)).toEqual([1, 3])
            expect(Grid.changedAgentIds(view([], false), view([], true))).toBe('all')
        })

        it('puts the view into the context, and refreshes the column "Agent" of the rows that changed only', () => {
            const { api, rowNodes, grid } = fakeApi()
            const holder: Grid.AgentsHolder = { current: view([setupState(1, true), setupState(2, true, 12)]) }
            const next = view([setupState(1, true, 13), setupState(2, true, 12)])

            Grid.applyAgents(grid, holder, next)

            expect(holder.current).toBe(next)
            expect(api.refreshCells.mock.calls).toEqual([[{ rowNodes: [rowNodes.get('1')], columns: [Grid.ColId.agent], force: true }]])

            api.refreshCells.mockClear()
            Grid.applyAgents(grid, holder, view([setupState(1, true, 13), setupState(2, true, 12)]))
            expect(api.refreshCells).not.toHaveBeenCalled()
        })

        it('refreshes the whole column "Agent" once the page knows the states, and never the actions', () => {
            const { api, grid } = fakeApi()
            const holder: Grid.AgentsHolder = { current: Grid.EMPTY_AGENTS }

            Grid.applyAgents(grid, holder, view([], true))

            expect(api.refreshCells.mock.calls).toEqual([[{ columns: [Grid.ColId.agent], force: true }]])
        })

        it('only keeps the view while the grid is not there yet', () => {
            const holder: Grid.AgentsHolder = { current: Grid.EMPTY_AGENTS }
            const next = view([setupState(1, true)])

            Grid.applyAgents(undefined, holder, next)

            expect(holder.current).toBe(next)
            expect(EpicTestProcessingLive.agentSummaryOf(holder.current.states.get(1)).kind).toBe('ready')
        })

    })

})
