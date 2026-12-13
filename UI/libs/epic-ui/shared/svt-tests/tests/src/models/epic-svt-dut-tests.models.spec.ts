import { EpicSvtDutEntityName, EpicSvtTestStatus } from 'svt-ts-types'

import { getEpicSvtDutTestsStats, toEpicSvtDutTestsStatTiles } from './epic-svt-dut-tests.models'
import { EpicSvtTestsGrid } from './epic-svt-tests-grid.models'

import Grid = EpicSvtTestsGrid


function row(id: number, status: EpicSvtTestStatus): Grid.RowEntity {
    return {
        id,
        dutEntityName: EpicSvtDutEntityName.Chip,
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
        queuedAt: status === EpicSvtTestStatus.Queued ? '2026-12-12T08:05:00.000Z' : null,
        queuedByUserId: null,
        queuedByUserName: null,
        testType: null,
        testTypeConfig: null,
        testSetup: null,
        testSetupConfig: null,
    }
}

/** 2 pending, 3 queued, 1 running, 1 completed, 1 failed. */
const ROWS = [
    row(1, EpicSvtTestStatus.Pending),
    row(2, EpicSvtTestStatus.Pending),
    row(3, EpicSvtTestStatus.Queued),
    row(4, EpicSvtTestStatus.Queued),
    row(5, EpicSvtTestStatus.Queued),
    row(6, EpicSvtTestStatus.Running),
    row(7, EpicSvtTestStatus.Completed),
    row(8, EpicSvtTestStatus.Failed),
]

const notFinishedOf = (tiles: ReturnType<typeof toEpicSvtDutTestsStatTiles>) => tiles.find((tile) => tile.id === 'notFinished')

describe('The tiles of the tests of a device (#489)', () => {

    it('counts every status, Queued too', () => {
        expect(getEpicSvtDutTestsStats(ROWS).countByStatus).toEqual({
            Pending: 2, Queued: 3, Running: 1, Completed: 1, Failed: 1, Cancelled: 0,
        })
    })

    it('counts a queued test as not finished, and not as finished', () => {
        const stats = getEpicSvtDutTestsStats(ROWS)

        expect(stats.finishedCount).toBe(2)
        expect(stats.successRate).toBe(0.5)
    })

    it('shows "Not Finished" with the pending, the queued and the running tests, and the three in its hint', () => {
        expect(notFinishedOf(toEpicSvtDutTestsStatTiles(getEpicSvtDutTestsStats(ROWS))))
            .toMatchObject({ value: '6', totalValue: null, hint: '2 pending, 3 queued, 1 running' })
    })

    it('gives the number of the unfiltered list next to it while a filter narrows the list', () => {
        const filtered = getEpicSvtDutTestsStats(ROWS.filter((item) => item.status === EpicSvtTestStatus.Queued))

        expect(notFinishedOf(toEpicSvtDutTestsStatTiles(filtered, getEpicSvtDutTestsStats(ROWS))))
            .toMatchObject({ value: '3', totalValue: '6', hint: '0 pending, 3 queued, 0 running' })
    })

})
