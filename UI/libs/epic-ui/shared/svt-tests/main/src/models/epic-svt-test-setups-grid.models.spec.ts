import { ColDef, GridApi, IRowNode, ValueFormatterParams, ValueGetterParams } from 'ag-grid-community'
import { EpicSupervisorMock, EpicTestProcessingMock } from 'epic-ui/api/__mock__'
import { AgLabelCell, EpicAgGridCell } from 'epic-ui/common/ag-grid'
import { DEFAULT_SYSTEM_COLORS } from 'epic-ui/utils/colors'
import moment from 'moment'
import {
    EpicSupervisorSetup,
    EpicSupervisorSetupPhase,
    EpicSupervisorStateReceived,
    EpicSvtTestSetup,
    EpicTestProcessingSetupState,
    EpicTestProcessingState,
} from 'svt-ts-types'

import { EpicSupervisorLive } from './epic-supervisor-live.models'
import { EpicSvtTestSetupsGrid } from './epic-svt-test-setups-grid.models'
import { EpicTestProcessingLive } from './epic-test-processing-live.models'

import Grid = EpicSvtTestSetupsGrid
import Mock = EpicTestProcessingMock
import SupervisorMock = EpicSupervisorMock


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

describe('EpicSvtTestSetupsGrid: the column "Queue" (#491)', () => {

    const HOLD = { reason: 'The agent of test setup 2 sent no state since 2026-12-13T08:00:00.000Z', since: '2026-12-13T08:00:05.000Z' }

    function queues(setups: EpicSupervisorSetup[], known = true, online = true): Grid.QueuesView {
        const received: EpicSupervisorStateReceived = { online, receivedAt: AT, state: SupervisorMock.newState({ setups }, AT) }
        return { setups: EpicSupervisorLive.setupById(received), known, online }
    }

    /** The text and the label config of the cell "Queue" of a row, with a view of the queues in the context of the grid. */
    function queueCellOf(rowData: Grid.RowEntity, view: Grid.QueuesView): { text: string | null; config: AgLabelCell.Config } {
        const colDef = column(Grid.ColId.queue)
        const context = { queues: { current: view } }
        const text = (colDef.valueGetter as (params: ValueGetterParams<Grid.RowEntity>) => string | null)(
            { data: rowData, context } as ValueGetterParams<Grid.RowEntity>,
        )
        const config = ((colDef.cellRendererParams as AgLabelCell.CellExtraParams<Grid.RowEntity>).config as
            (args: EpicAgGridCell.CellParamValueGetterArgs<Grid.RowEntity>) => AgLabelCell.Config)(
            { rowData, params: { context } } as EpicAgGridCell.CellParamValueGetterArgs<Grid.RowEntity>,
        )
        return { text, config }
    }

    const running = queues([
        SupervisorMock.newSetup(1, { phase: EpicSupervisorSetupPhase.Running, testId: 11, waiting: 3, next: [12, 13, 14] }),
        SupervisorMock.newSetup(2, { phase: EpicSupervisorSetupPhase.Waiting, waiting: 2, next: [21, 22], hold: HOLD }),
        SupervisorMock.newSetup(3),
    ])

    it('stands next to the column "Agent"', () => {
        const colIds = Grid.getColDefs().map((colDef) => colDef.colId ?? colDef.field)
        expect(colIds.indexOf(Grid.ColId.queue)).toBe(colIds.indexOf(Grid.ColId.agent) + 1)
    })

    it('says "<n> waiting", nothing when none waits, and "<n> waiting" as a warning with the hold as its tooltip', () => {
        expect(SETUPS.map((setup) => queueCellOf(setup, running).text)).toEqual(['3 waiting', '2 waiting', null, null])
        expect(queueCellOf(SETUPS[0], running).config).toEqual({
            color: DEFAULT_SYSTEM_COLORS.QUALITATIVE_4,
            bgColor: DEFAULT_SYSTEM_COLORS.QUALITATIVE_PAIRED_7,
        })
        expect(queueCellOf(SETUPS[1], running).config).toEqual({
            color: DEFAULT_SYSTEM_COLORS.WARNING_400,
            bgColor: DEFAULT_SYSTEM_COLORS.WARNING_50,
            tooltip: `The queue waits since ${moment(HOLD.since).format('DD.MM.YY - HH:mm:ss')}: ${HOLD.reason}`,
        })
    })

    it('says "…" while the state is being read, and "no Supervisor" as a warning when none runs', () => {
        expect(queueCellOf(SETUPS[0], Grid.EMPTY_QUEUES))
            .toEqual({ text: '…', config: expect.objectContaining({ color: DEFAULT_SYSTEM_COLORS.NEUTRAL_300 }) as unknown })
        const down = queues([SupervisorMock.newSetup(1, { waiting: 3, next: [12, 13, 14] })], true, false)
        expect(SETUPS.map((setup) => queueCellOf(setup, down).text)).toEqual(Array(4).fill('no Supervisor'))
        expect(queueCellOf(SETUPS[3], down).config).toMatchObject({ color: DEFAULT_SYSTEM_COLORS.WARNING_400 })
    })

    describe('a state of the Supervisor draws again only the cells "Queue" that change, never a row', () => {

        function fakeApi() {
            const rowNodes = new Map(SETUPS.map((setup) => [String(setup.id), { data: setup } as IRowNode<Grid.RowEntity>]))
            const api = { isDestroyed: () => false, getRowNode: (id: string) => rowNodes.get(id), refreshCells: vi.fn() }
            return { api, rowNodes, grid: api as unknown as GridApi<Grid.RowEntity> }
        }

        it('gives the setups whose cell changes; a state with the same queues (a new place, the same count) changes nothing', () => {
            const sameCells = queues([
                SupervisorMock.newSetup(1, { phase: EpicSupervisorSetupPhase.Running, testId: 12, waiting: 3, next: [13, 14, 15] }),
                SupervisorMock.newSetup(2, { phase: EpicSupervisorSetupPhase.Waiting, waiting: 2, next: [21, 22], hold: HOLD }),
            ])
            const next = queues([
                SupervisorMock.newSetup(1, { phase: EpicSupervisorSetupPhase.Running, testId: 12, waiting: 2, next: [13, 14] }),
                SupervisorMock.newSetup(2, { phase: EpicSupervisorSetupPhase.Waiting, waiting: 2, next: [21, 22], hold: HOLD }),
                SupervisorMock.newSetup(4, { phase: EpicSupervisorSetupPhase.Waiting, waiting: 1, next: [41], hold: HOLD }),
            ])

            expect(Grid.changedQueueIds(running, sameCells)).toEqual([])
            expect(Grid.changedQueueIds(running, next)).toEqual([1, 4])
            expect(Grid.changedQueueIds(next, queues([]))).toEqual([1, 2, 4])
            expect(Grid.changedQueueIds(Grid.EMPTY_QUEUES, running)).toBe('all')
            expect(Grid.changedQueueIds(running, queues([], true, false))).toBe('all')
        })

        it('puts the view into the context, and refreshes the column "Queue" of the rows that changed only', () => {
            const { api, rowNodes, grid } = fakeApi()
            const holder: Grid.QueuesHolder = { current: running }
            const next = queues([
                SupervisorMock.newSetup(1, { phase: EpicSupervisorSetupPhase.Running, testId: 12, waiting: 2, next: [13, 14] }),
                SupervisorMock.newSetup(2, { phase: EpicSupervisorSetupPhase.Waiting, waiting: 2, next: [21, 22], hold: HOLD }),
            ])

            Grid.applyQueues(grid, holder, next)

            expect(holder.current).toBe(next)
            expect(api.refreshCells.mock.calls).toEqual([[{ rowNodes: [rowNodes.get('1')], columns: [Grid.ColId.queue], force: true }]])

            api.refreshCells.mockClear()
            Grid.applyQueues(grid, holder, queues([
                SupervisorMock.newSetup(1, { phase: EpicSupervisorSetupPhase.Running, testId: 12, waiting: 2, next: [13, 14] }),
                SupervisorMock.newSetup(2, { phase: EpicSupervisorSetupPhase.Waiting, waiting: 2, next: [21, 22], hold: HOLD }),
            ]))
            expect(api.refreshCells).not.toHaveBeenCalled()
        })

        it('refreshes the whole column "Queue" once the page knows the state, and when a Supervisor starts or stops running', () => {
            const { api, grid } = fakeApi()
            const holder: Grid.QueuesHolder = { current: Grid.EMPTY_QUEUES }

            Grid.applyQueues(grid, holder, running)
            Grid.applyQueues(grid, holder, { ...running, online: false })

            expect(api.refreshCells.mock.calls).toEqual([
                [{ columns: [Grid.ColId.queue], force: true }],
                [{ columns: [Grid.ColId.queue], force: true }],
            ])
        })

        it('draws the cells "Agent" and "Queue" again once when the grid is ready (a view that came before it is not lost)', () => {
            const { api, grid } = fakeApi()

            Grid.refreshLiveCells(grid)
            Grid.refreshLiveCells(undefined)

            expect(api.refreshCells.mock.calls).toEqual([[{ columns: [Grid.ColId.agent, Grid.ColId.queue], force: true }]])
        })

        it('keeps the views of the agents and of the queues side by side in the context of the grid', () => {
            const agents: Grid.AgentsHolder = { current: Grid.EMPTY_AGENTS }
            const queuesHolder: Grid.QueuesHolder = { current: running }

            expect(Grid.getGridOptions(agents, queuesHolder).context).toMatchObject({ agents, queues: queuesHolder })
            expect(Grid.queuesOf(Grid.getGridOptions(agents).context)).toBe(Grid.EMPTY_QUEUES)
        })

    })

})
