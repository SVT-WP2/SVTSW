import { CellClassParams, ColDef, ITooltipParams, ValueFormatterParams } from 'ag-grid-community'
import { DEFAULT_SYSTEM_COLORS } from 'epic-ui/utils/colors'
import { EpicSvtDutEntityName, EpicSvtTest, EpicSvtTestStatus } from 'svt-ts-types'

import { EpicSvtTestsGrid } from './epic-svt-tests-grid.models'
import { getEpicSvtTestStatusSelectOptions, matchesEpicSvtTestsListQueryFilter } from './epic-svt-tests-list.models'

import Grid = EpicSvtTestsGrid


const TEST: EpicSvtTest = {
    id: 7,
    dutEntityName: EpicSvtDutEntityName.Chip,
    dutId: 3,
    testTypeConfigId: 1,
    testSetupConfigId: 1,
    createdAt: '2026-11-27T08:30:00.000Z',
    startedAt: null,
    finishedAt: null,
    pathToResult: null,
    testResultStatus: null,
    resultMessage: null,
    status: EpicSvtTestStatus.Pending,
    createdByUserId: 4,
    createdByUserName: 'Anna Rossi',
    queuedAt: null,
    queuedByUserId: null,
    queuedByUserName: null,
}

/** The same test, queued: a run of it was requested by Bruno Weber, and it waits. */
const QUEUED_TEST: EpicSvtTest = {
    ...TEST,
    status: EpicSvtTestStatus.Queued,
    queuedAt: '2026-11-27T09:15:30.000Z',
    queuedByUserId: 5,
    queuedByUserName: 'Bruno Weber',
}

const NO_RELATIONS: Grid.RowEntityRelations = { testSetupConfigs: [], testSetups: [], testTypeConfigs: [], testTypes: [] }

const UNKNOWN_STATE_MESSAGE = 'The agent stopped during test 5. The state of the setup is unknown: a person must look at it'

function column(colDefs: ColDef[], colId: Grid.ColId): ColDef {
    const colDef = colDefs.find((item) => (item.colId ?? item.field) === colId)
    if (!colDef) {
        throw new Error(`No column ${colId}`)
    }
    return colDef
}

describe('EpicSvtTestsGrid', () => {

    it('has a column Created By with the name of the user who created the test, right after Created At', () => {
        const headers = Grid.getColDefs().map((colDef) => colDef.headerName)
        const createdBy = Grid.getColDefs().find((colDef) => colDef.headerName === 'Created By')

        expect(headers.indexOf('Created By')).toBe(headers.indexOf('Created At') + 1)
        expect(createdBy?.field).toBe('createdByUserName')
    })

    it('shows the name, and a dash for a test without a user', () => {
        const createdBy = Grid.getColDefs().find((colDef) => colDef.field === Grid.ColId.createdBy)
        const format = (value: unknown) => (createdBy?.valueFormatter as (params: { value: unknown }) => string)({ value })

        expect(format('Anna Rossi')).toBe('Anna Rossi')
        expect(format(null)).toBe('-')
        expect(format(undefined)).toBe('-')
    })

    it('keeps the creator of the test on its row', () => {
        const [row] = Grid.toRowEntities([TEST], NO_RELATIONS)

        expect(row).toMatchObject({ createdByUserId: 4, createdByUserName: 'Anna Rossi' })
    })

    it('leaves the column out on request, as the other columns', () => {
        const fields = Grid.getColDefs({ excludeColIds: [Grid.ColId.createdBy] }).map((colDef) => colDef.field ?? colDef.colId)

        expect(fields).not.toContain(Grid.ColId.createdBy)
        expect(fields).toContain(Grid.ColId.createdAt)
    })

    describe('the column Result (#478)', () => {

        const result = () => column(Grid.getColDefs(), Grid.ColId.resultMessage)
        const format = (value: unknown) => (
            (result().valueFormatter as (params: ValueFormatterParams) => string)({ value } as ValueFormatterParams)
        )
        const tooltip = (value: unknown) => result().tooltipValueGetter!({ value } as ITooltipParams)
        /** Whether the rule of the warning class holds for a value. */
        const isWarning = (value: unknown) => (
            (result().cellClassRules![Grid.RESULT_MESSAGE_WARNING_CLASS] as (params: CellClassParams) => boolean)(
                { value } as CellClassParams,
            )
        )

        it('comes right after Status, with the result message of the test', () => {
            const headers = Grid.getColDefs().map((colDef) => colDef.headerName)

            expect(headers.indexOf('Result')).toBe(headers.indexOf('Status') + 1)
            expect(result().field).toBe('resultMessage')
        })

        it('shows the message, and nothing for a test without one', () => {
            expect(format('VoltageSweep SUCCESS: 19 of 19 points')).toBe('VoltageSweep SUCCESS: 19 of 19 points')
            expect(format(null)).toBe('')
            expect(format(undefined)).toBe('')
        })

        it('gives the whole message as its tooltip, and no tooltip without one', () => {
            const long = `VoltageSweep FAILURE: ${'x'.repeat(300)}`

            expect(tooltip(long)).toBe(long)
            expect(tooltip(null)).toBeUndefined()
            expect(tooltip('')).toBeUndefined()
        })

        it('shows a message that asks a person to look at the setup as a warning, and no other', () => {
            expect(isWarning(UNKNOWN_STATE_MESSAGE)).toBe(true)
            expect(isWarning('VoltageSweep FAILURE: Current 0.091200 A at 55 V is above the limit 0.06 A')).toBe(false)
            expect(isWarning(null)).toBe(false)
            expect(Grid.isResultMessageWarning(`${UNKNOWN_STATE_MESSAGE} `)).toBe(true)
        })

        it('sets the warning class with a rule, not `cellClass`: a refresh of the cell removes a class of a rule only', () => {
            expect(result().cellClass).toBeUndefined()
            expect(Object.keys(result().cellClassRules ?? {})).toEqual([Grid.RESULT_MESSAGE_WARNING_CLASS])
        })

        it('is in the list of a device too, which leaves out only the columns of the device', () => {
            const fields = Grid.getColDefs({ excludeColIds: [Grid.ColId.dutEntityName, Grid.ColId.dutId] })
                .map((colDef) => colDef.field ?? colDef.colId)

            expect(fields.slice(0, 3)).toEqual([Grid.ColId.id, Grid.ColId.status, Grid.ColId.resultMessage])
        })

        it('keeps the message of the test on its row', () => {
            const [row] = Grid.toRowEntities([{ ...TEST, resultMessage: 'VoltageSweep SUCCESS: 19 of 19 points' }], NO_RELATIONS)

            expect(row.resultMessage).toBe('VoltageSweep SUCCESS: 19 of 19 points')
        })

    })

    describe('the status Running (#478)', () => {

        it('has its own colours, and the filter of the list offers it', () => {
            expect(Grid.getStatusLabelConfig(EpicSvtTestStatus.Running))
                .toEqual({ color: DEFAULT_SYSTEM_COLORS.INFO_400, bgColor: DEFAULT_SYSTEM_COLORS.INFO_50 })
            expect(getEpicSvtTestStatusSelectOptions().map((option) => option.value)).toContain('Running')
        })

    })

    describe('the status Queued (#489)', () => {

        it('has colours of its own, which no other status wears, and not the neutral of Pending', () => {
            const queued = Grid.getStatusLabelConfig(EpicSvtTestStatus.Queued)
            const others = Object.values(EpicSvtTestStatus)
                .filter((status) => status !== EpicSvtTestStatus.Queued)
                .map((status) => Grid.getStatusLabelConfig(status))

            expect(queued).toEqual({ color: DEFAULT_SYSTEM_COLORS.QUALITATIVE_4, bgColor: DEFAULT_SYSTEM_COLORS.QUALITATIVE_PAIRED_7 })
            for (const other of [...others, Grid.getStatusLabelConfig(undefined)]) {
                expect(other.color).not.toBe(queued.color)
                expect(other.bgColor).not.toBe(queued.bgColor)
            }
        })

        it('is offered by the filter of the lists, between Pending and Running: every status of the enum', () => {
            expect(getEpicSvtTestStatusSelectOptions().map((option) => option.value))
                .toEqual(['Pending', 'Queued', 'Running', 'Completed', 'Failed', 'Cancelled'])
        })

        it('filters a list that holds every row (the list of a device): Queued finds the queued test, Pending does not', () => {
            const pending = { ...TEST, id: 8 }

            expect([QUEUED_TEST, pending].filter((test) => matchesEpicSvtTestsListQueryFilter(test, { statuses: ['Queued'] })))
                .toEqual([QUEUED_TEST])
            expect([QUEUED_TEST, pending].filter((test) => matchesEpicSvtTestsListQueryFilter(test, { statuses: ['Pending'] })))
                .toEqual([pending])
            expect([QUEUED_TEST, pending].filter((test) => matchesEpicSvtTestsListQueryFilter(test, { statuses: ['Pending', 'Queued'] })))
                .toEqual([QUEUED_TEST, pending])
        })

    })

    describe('the columns Queued At and Queued By (#489)', () => {

        const formatOf = (colId: Grid.ColId) => {
            const colDef = column(Grid.getColDefs(), colId)
            return (value: unknown) => (colDef.valueFormatter as (params: { value: unknown }) => string)({ value })
        }

        it('come right after Created By, with the time of the request and the name of its user', () => {
            const headers = Grid.getColDefs().map((colDef) => colDef.headerName)

            expect(headers.slice(headers.indexOf('Created At'), headers.indexOf('Created At') + 4))
                .toEqual(['Created At', 'Created By', 'Queued At', 'Queued By'])
            expect(column(Grid.getColDefs(), Grid.ColId.queuedAt).field).toBe('queuedAt')
            expect(column(Grid.getColDefs(), Grid.ColId.queuedBy).field).toBe('queuedByUserName')
        })

        it('show the date and time as Created At does, the name, and a dash for a test that was never queued', () => {
            const createdAt = formatOf(Grid.ColId.createdAt)

            expect(formatOf(Grid.ColId.queuedAt)(QUEUED_TEST.queuedAt)).toBe(createdAt(QUEUED_TEST.queuedAt))
            expect(formatOf(Grid.ColId.queuedAt)(QUEUED_TEST.queuedAt)).toMatch(/^\d\d\.\d\d\.\d\d - \d\d:\d\d:\d\d$/)
            expect(formatOf(Grid.ColId.queuedAt)(null)).toBe('-')
            expect(formatOf(Grid.ColId.queuedBy)('Bruno Weber')).toBe('Bruno Weber')
            expect(formatOf(Grid.ColId.queuedBy)(null)).toBe('-')
        })

        it('are in the list of a device too, and keep the queue of the test on its row', () => {
            const fields = Grid.getColDefs({ excludeColIds: [Grid.ColId.dutEntityName, Grid.ColId.dutId] })
                .map((colDef) => colDef.field ?? colDef.colId)
            const [row] = Grid.toRowEntities([QUEUED_TEST], NO_RELATIONS)

            expect(fields).toEqual(expect.arrayContaining([Grid.ColId.queuedAt, Grid.ColId.queuedBy]))
            expect(row).toMatchObject({ queuedAt: QUEUED_TEST.queuedAt, queuedByUserId: 5, queuedByUserName: 'Bruno Weber' })
        })

    })

})
