// @vitest-environment node
import { resolveEpicSvtTestState } from 'epic/entities'
import { firstValueFrom } from 'rxjs'
import { EpicSvtDutEntityName, EpicSvtTestState } from 'svt-ts-types'
import { EpicSvtTestEntity } from 'svt-ts-types/kafka'

import { EpicDbAgentSvtTestsService, generateSvtTests } from './epic-db-agent-svt-tests.service'
import { EpicDbAgentUsersService } from './epic-db-agent-users.service'


const UNKNOWN_STATE = 'The state of the setup is unknown: a person must look at it'

/** The state of a test, as the real DB agent derives it. */
const stateOf = (test: EpicSvtTestEntity) => resolveEpicSvtTestState(test.testResultStatus, test.startedAt)

describe('EpicDbAgentSvtTestsService (the mock DB agent)', () => {

    let service: EpicDbAgentSvtTestsService

    beforeEach(() => {
        service = new EpicDbAgentSvtTestsService({ nameOf: () => null } as unknown as EpicDbAgentUsersService)
    })

    it('generates tests in every state: the newest wait, the two before them run, the rest have ended', () => {
        const tests = generateSvtTests(100)
        const states = new Set(tests.map(stateOf))

        expect([...states].sort()).toEqual([...Object.values(EpicSvtTestState)].sort())
        expect(tests.slice(-3).map(stateOf)).toEqual([EpicSvtTestState.Pending, EpicSvtTestState.Pending, EpicSvtTestState.Pending])
        expect(tests.slice(-5, -3).map(stateOf)).toEqual([EpicSvtTestState.Running, EpicSvtTestState.Running])
        expect(tests.slice(-5, -3)).toEqual(tests.slice(-5, -3).map(test => expect.objectContaining({
            startedAt: expect.any(String), finishedAt: null, pathToResult: null, testResultStatus: null, resultMessage: null,
        })))
    })

    it('gives most of the ended tests a message, some none, and some the text that asks a person to look', () => {
        const ended = generateSvtTests(100).filter(test => test.testResultStatus)

        expect(ended.filter(test => test.resultMessage).length).toBeGreaterThan(ended.length / 2)
        expect(ended.some(test => test.resultMessage === null)).toBe(true)
        expect(ended.some(test => test.resultMessage?.endsWith(UNKNOWN_STATE))).toBe(true)
    })

    it('filters by testStates: a test matches when its state is in the list', async () => {
        const all = await firstValueFrom(service.getAll())
        const running = await firstValueFrom(service.getAll({ testStates: [EpicSvtTestState.Running] }))
        const waitingOrRunning = await firstValueFrom(service.getAll({ testStates: [EpicSvtTestState.Pending, EpicSvtTestState.Running] }))
        const cancelled = await firstValueFrom(service.getAll({ testStates: [EpicSvtTestState.Cancelled] }))

        expect(running.totalCount).toBe(2)
        expect(running.items.map(stateOf)).toEqual([EpicSvtTestState.Running, EpicSvtTestState.Running])
        expect(waitingOrRunning.totalCount).toBe(5)
        expect(cancelled.items.every(test => test.testResultStatus === 'CANCELLED')).toBe(true)
        expect(cancelled.totalCount).toBe(all.items.filter(test => stateOf(test) === EpicSvtTestState.Cancelled).length)
    })

    it('creates a test that waits, with no message', async () => {
        const create = { dutEntityName: EpicSvtDutEntityName.Asic, dutId: 1, testTypeConfigId: 1, testSetupConfigId: 1 }
        const created = await firstValueFrom(service.create(create, 2))

        expect(stateOf(created)).toBe(EpicSvtTestState.Pending)
        expect(created.resultMessage).toBeNull()
    })

})
