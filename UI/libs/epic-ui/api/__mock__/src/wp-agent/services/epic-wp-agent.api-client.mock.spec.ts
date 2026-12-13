import { provideHttpClient } from '@angular/common/http'
import { TestBed } from '@angular/core/testing'
import { EpicWafersApiClient, EpicWpAgentEvents, EpicWpProjectsApiClient } from 'epic-ui/api'
import { firstValueFrom, of, throwError } from 'rxjs'
import {
    SvtAuthUser,
    SvtUserRole,
    EpicWpAgentFunction,
    EpicWpAgentHint,
    EpicWpAgentRequirement,
    EpicWpAgentSetInstalledProbeCardRequest,
    EpicWpAgentSetLoadedWaferRequest,
} from 'svt-ts-types'

import { EpicAuthMock } from '../../auth'
import { EpicWpProjectsApiClientMock } from '../../wp'
import { EpicWpAgentMock, EpicWpAgentMockAgent } from '../models'

import { EpicWpAgentEventsClientMock } from './epic-wp-agent-events.api-client.mock'
import { EpicWpAgentApiClientMock } from './epic-wp-agent.api-client.mock'


/** The next step of a refusal of the role Expert (#464 review). */
const ASK_EXPERT = 'ask a user with the role Expert or higher'

describe('the WP agent of the mock mode', () => {

    let api: EpicWpAgentApiClientMock
    let events: EpicWpAgentEventsClientMock

    const logIn = (login: string) => window.localStorage.setItem(EpicAuthMock.STORAGE_KEY, login)
    const state = async (name = 'CERN WP') => (await firstValueFrom(api.fetchState(name))).state!

    /**
     * Runs a command of the mock with fake timers, to its answer or its error. The promise settles at once: one that
     * rejects while the timers run would be reported by zone.js as unhandled.
     */
    async function execute(command: string, params: Record<string, unknown> = {}, name = 'CERN WP') {
        const answer = firstValueFrom(api.executeCommand(name, { command, params }))
            .then((value) => ({ value, error: null }), (error: unknown) => ({ value: null, error }))
        await vi.advanceTimersByTimeAsync(10_000)
        return answer
    }

    const F = EpicWpAgentFunction

    /** Runs a function of the mock with fake timers, to its first answer or its error. */
    async function run(fn: EpicWpAgentFunction, request: Record<string, unknown> = {}, name = 'CERN WP') {
        const answer = firstValueFrom(api.runFunction(name, fn, request as never))
            .then((value) => ({ value, error: null }), (error: unknown) => ({ value: null, error }))
        await vi.advanceTimersByTimeAsync(3_000)
        return answer
    }

    const refusal = (status: number, message: string) => ({ value: null, error: { status, error: { message } } })

    async function takeControl(): Promise<void> {
        await Promise.all([firstValueFrom(api.openSession('CERN WP')), vi.advanceTimersByTimeAsync(1000)])
    }

    beforeEach(() => {
        vi.useFakeTimers()
        logIn('user')
        TestBed.configureTestingModule({
            providers: [
                provideHttpClient(),
                EpicWpAgentApiClientMock,
                EpicWpAgentEventsClientMock,
                // The "DB" of the mock agent for AlignLoadedWafer: the mock projects, and the wafer type 1 for every wafer.
                { provide: EpicWpProjectsApiClient, useClass: EpicWpProjectsApiClientMock },
                {
                    provide: EpicWafersApiClient,
                    useValue: { fetchOne: (id: number) => of({ id, serialNumber: `wafer-${id}`, waferTypeId: 1 }) },
                },
            ],
        })
        api = TestBed.inject(EpicWpAgentApiClientMock)
        events = TestBed.inject(EpicWpAgentEventsClientMock)
    })

    afterEach(() => {
        window.localStorage.removeItem(EpicAuthMock.STORAGE_KEY)
        vi.useRealTimers()
    })

    it('starts free and not connected, with a command list and the simulator mark', async () => {
        const start = firstValueFrom(api.fetchState('CERN WP'))
        await vi.advanceTimersByTimeAsync(1000)
        const { online, state: first } = await start
        expect(online).toBe(true)
        expect(first).toMatchObject({ session: null, connection: { connected: false }, agent: { mock: true } })
        const list = firstValueFrom(api.fetchCommands('CERN WP'))
        await vi.advanceTimersByTimeAsync(1000)
        expect((await list).commands.map((command) => command.name))
            .toEqual([
                'ShowStatus', 'RestartTool',
                'OpenProject', 'InitProbing', 'RunPTPA', 'SetPTPA',
                'MoveChuckContact', 'MoveChuckSeparation', 'MoveChuckWide',
                'MoveChuckRowColumn', 'MoveChuckXY', 'MoveChuckZ', 'Echo', '_CloseProject', '_Wait',
            ])
    })

    it('take control, Connect, Disconnect (the functions), release', async () => {
        const opened = firstValueFrom(api.openSession('CERN WP', { process: 'Manual' }))
        await vi.advanceTimersByTimeAsync(1000)
        expect((await opened).session).toMatchObject({ userId: 4, userName: 'Mock User', process: 'Manual' })

        expect(await run(F.Connect)).toMatchObject({ value: { pending: false }, error: null })
        const connected = (await Promise.all([state(), vi.advanceTimersByTimeAsync(1000)]))[0]
        expect(connected.connection).toMatchObject({ connected: true, address: '127.0.0.1', port: 123 })
        expect(connected.facts?.after).toBe('Connect')
        expect(connected.lastResult).toMatchObject({ command: 'Connect', status: 'Success' })

        expect(await run(F.Disconnect)).toMatchObject({ value: { pending: false }, error: null })
        const released = firstValueFrom(api.closeSession('CERN WP'))
        await vi.advanceTimersByTimeAsync(1000)
        await released
        const after = (await Promise.all([state(), vi.advanceTimersByTimeAsync(1000)]))[0]
        expect(after.connection.connected).toBe(false)
        expect(after.session).toBeNull()
    })

    it('RunPTPA takes five seconds, with a progress in operation', async () => {
        logIn('expert')
        await takeControl()
        await run(F.Connect)
        const answer = firstValueFrom(api.executeCommand('CERN WP', { command: 'RunPTPA' }))
        await vi.advanceTimersByTimeAsync(2000)
        const running = (await Promise.all([state(), vi.advanceTimersByTimeAsync(200)]))[0]
        expect(running.operation).toMatchObject({ command: 'RunPTPA', progress: { step: 2, of: 5 } })
        expect(running.unmet).toContain(EpicWpAgentRequirement.Idle)

        await vi.advanceTimersByTimeAsync(4000)
        expect(await answer).toMatchObject({ pending: false, command: 'RunPTPA' })
    })

    it('refuses as the agent does: no session, another user\'s session, the role, not connected', async () => {
        expect(await execute('MoveChuckWide')).toMatchObject({ value: null, error: { status: 403 } })
        logIn('expert')
        expect(await execute('MoveChuckWide')).toMatchObject({
            error: { status: 423, error: { message: 'MoveChuckWide needs a session: take control first (OpenSession)' } },
        })
        await Promise.all([firstValueFrom(api.openSession('CERN WP')), vi.advanceTimersByTimeAsync(1000)])
        expect(await execute('MoveChuckWide')).toMatchObject({
            error: { status: 503, error: { message: 'Not connected to the machine: connect first (Connect)' } },
        })
        logIn('user')
        await expect(firstValueFrom(api.openSession('CERN WP'))).rejects.toMatchObject({ status: 423 })
        await expect(firstValueFrom(api.closeSession('CERN WP'))).rejects.toMatchObject({ status: 423 })
    })

    it('Prague WP starts held by another user: a User cannot take over, an Expert can', async () => {
        const held = (await Promise.all([state('Prague WP'), vi.advanceTimersByTimeAsync(1000)]))[0]
        expect(held.session).toMatchObject({ userName: 'Mock Operator' })
        expect(held.setup?.wafer).toMatchObject({ id: 1 })
        expect(held.alignment).not.toBeNull()

        await expect(firstValueFrom(api.openSession('Prague WP', { takeOver: true }))).rejects.toMatchObject({ status: 403 })
        logIn('expert')
        const taken = firstValueFrom(api.openSession('Prague WP', { takeOver: true }))
        await vi.advanceTimersByTimeAsync(1000)
        expect((await taken).session).toMatchObject({ userId: 3, userName: 'Mock Expert' })
    })

    it('an exclusive session of my own user (#459): the page\'s manual requests get 423; any role takes it over', async () => {
        const opened = firstValueFrom(api.openSession('CERN WP', { process: 'Measurement 1' }))
        await vi.advanceTimersByTimeAsync(1000)
        const { session } = await opened
        const held = `The machine is held by Mock User (Measurement 1) since ${session.openedAt}`
        const needsId = `${held}: a request for that session carries its sessionId. To work by hand, take it over (TakeOverSession)`

        expect(await run(F.Connect)).toMatchObject(refusal(423, needsId))
        await expect(firstValueFrom(api.closeSession('CERN WP'))).rejects.toMatchObject({ status: 423, error: { message: needsId } })
        await expect(firstValueFrom(api.setLoadedWafer('CERN WP', { waferId: 24, orientation: 'West' })))
            .rejects.toMatchObject({ status: 423, error: { message: needsId } })
        await expect(firstValueFrom(api.openSession('CERN WP', { process: 'Manual' }))).rejects.toMatchObject({
            status: 423,
            error: { message: `${held}: wait until that session is closed, or take it over (TakeOverSession)` },
        })
        // A command that only reads needs no session (an Expert's: a raw command needs at least Expert, #464).
        logIn('expert')
        expect(await execute('ShowStatus')).toMatchObject({ error: null })
        logIn('user')

        const taken = firstValueFrom(api.openSession('CERN WP', { process: 'Manual', takeOver: true }))
        await vi.advanceTimersByTimeAsync(1000)
        const manual = (await taken).session
        expect(manual).toMatchObject({ id: session.id + 1, userId: 4, process: 'Manual' })
        // Manual to Manual: the session as it is.
        const again = firstValueFrom(api.openSession('CERN WP', { process: 'Manual' }))
        await vi.advanceTimersByTimeAsync(1000)
        expect((await again).session).toEqual(manual)
        expect(await run(F.Connect)).toMatchObject({ error: null })
    })

    describe('the raw commands (#464)', () => {

        /** The state of `CERN WP` now (`GET state` of the mock answers after a short delay). */
        const stateNow = async () => (await Promise.all([state(), vi.advanceTimersByTimeAsync(200)]))[0]

        it('the list: no Initialize and no Disconnect, RestartTool of the agent at Developer, every tool command at least Expert', () => {
            const commands = EpicWpAgentMock.getCommands()
            const names = commands.map((command) => command.name)
            expect(names).not.toContain('Initialize')
            expect(names).not.toContain('Disconnect')
            expect(commands.filter((command) => command.origin === 'agent').map((command) => [command.name, command.level]))
                .toEqual([['RestartTool', SvtUserRole.Developer]])
            const tool = commands.filter((command) => command.origin === 'tool')
            expect(tool.filter((command) => ![SvtUserRole.Expert, SvtUserRole.Developer].includes(command.level))).toEqual([])
            expect(tool.find((command) => command.name === 'MoveChuckXY')?.level).toBe(SvtUserRole.Developer)
        })

        it('a User gets 403 for MoveChuckSeparation and ShowStatus; an Expert runs OpenProject', async () => {
            // The role is the agent's first check: before the session and the connection.
            expect(await execute('MoveChuckSeparation'))
                .toMatchObject(refusal(403, 'MoveChuckSeparation needs the role Expert; user 4 has the role User: ' + ASK_EXPERT))
            expect(await execute('ShowStatus'))
                .toMatchObject(refusal(403, 'ShowStatus needs the role Expert; user 4 has the role User: ' + ASK_EXPERT))
            expect(await execute('OpenProject', { projectName: 'P1' })).toMatchObject({ error: { status: 403 } })

            logIn('expert')
            await takeControl()
            await run(F.Connect)
            expect(await execute('OpenProject', { projectName: 'P1' }))
                .toMatchObject({ value: { pending: false, command: 'OpenProject', result: { message: 'Opened the project P1' } } })
            const opened = await stateNow()
            expect(opened.facts).toMatchObject({ projectName: 'P1', after: 'OpenProject' })
            expect(opened.hints).not.toContain(EpicWpAgentHint.OpenProject)
            expect(await execute('MoveChuckSeparation')).toMatchObject({ error: null })
        })

        it('Initialize and Disconnect are unknown commands (404) for every role; the functions Connect and Disconnect work', async () => {
            logIn('developer')
            await takeControl()
            expect(await execute('Initialize')).toMatchObject(refusal(404, 'Unknown command: Initialize'))
            expect(await execute('Disconnect')).toMatchObject(refusal(404, 'Unknown command: Disconnect'))
            expect((await stateNow()).connection.connected).toBe(false)

            expect(await run(F.Connect)).toMatchObject({ error: null })
            expect(await execute('Disconnect')).toMatchObject(refusal(404, 'Unknown command: Disconnect'))
            expect((await stateNow()).connection.connected).toBe(true)
            expect(await run(F.Disconnect)).toMatchObject({ error: null })
            expect((await stateNow()).connection.connected).toBe(false)
        })

        it('the refusals of connected and aligned name the functions', () => {
            expect(EpicWpAgentMock.TEXT.notConnected).toBe('Not connected to the machine: connect first (Connect)')
            expect(EpicWpAgentMock.TEXT.notAligned).toBe('The loaded wafer is not aligned: align it first (AlignLoadedWafer)')
        })

    })

    describe('the setup and the alignment', () => {

        /** An Expert with a session, connected. */
        async function ready(): Promise<void> {
            logIn('expert')
            await takeControl()
            await run(F.Connect)
        }

        async function loadWafer(waferId: number | null, orientation: string | null = 'West') {
            const answer = firstValueFrom(api.setLoadedWafer('CERN WP', { waferId, orientation }))
                .then((value) => ({ value, error: null }), (error: unknown) => ({ value: null, error }))
            await vi.advanceTimersByTimeAsync(1000)
            return answer
        }

        it('a move to a die is refused until InitProbing ran; a new wafer resets it', async () => {
            await ready()
            expect(await execute('MoveChuckRowColumn', { col: 0, row: 1 })).toMatchObject({
                error: { status: 409, error: { message: 'No wafer is recorded as loaded on CERN WP: record it first (SetLoadedWafer)' } },
            })
            expect(await loadWafer(24)).toMatchObject({ value: { setup: { wafer: { id: 24, orientation: 'West' } }, alignment: null } })
            expect(await execute('MoveChuckRowColumn', { col: 0, row: 1 })).toMatchObject({
                error: { status: 409, error: { message: 'The loaded wafer is not aligned: align it first (AlignLoadedWafer)' } },
            })

            expect(await execute('InitProbing', { projectName: 'P1', alignmentProject: 'P1_align', align_die_col: -1, align_die_row: 1 }))
                .toMatchObject({ value: { pending: false, command: 'InitProbing' } })
            const aligned = (await Promise.all([state(), vi.advanceTimersByTimeAsync(1000)]))[0]
            expect(aligned.alignment).toMatchObject({ alignmentProject: 'P1_align', die: { col: -1, row: 1 }, userId: 3 })
            expect(aligned.unmet).not.toContain(EpicWpAgentRequirement.Aligned)
            expect(await execute('MoveChuckRowColumn', { col: 0, row: 1 })).toMatchObject({ value: { pending: false } })

            await loadWafer(25)
            const reset = (await Promise.all([state(), vi.advanceTimersByTimeAsync(1000)]))[0]
            expect(reset.alignment).toBeNull()
            expect(reset.unmet).toContain(EpicWpAgentRequirement.Aligned)
        })

        it('a wafer needs its orientation; an unload does not', async () => {
            await ready()
            expect(await loadWafer(24, null)).toMatchObject({
                error: { status: 400, error: { message: 'orientation is required with a wafer: North, East, South or West' } },
            })
            expect(await loadWafer(null, null)).toMatchObject({ value: { setup: { wafer: null } } })
        })

        it('the key orientation is required in both calls, as the agent has it since #433; its value may be null', async () => {
            await ready()
            const badOrientation = { status: 400, error: { message: 'orientation must be a text (North, East, South or West), or null' } }
            const noWaferKey = { waferId: null } as unknown as EpicWpAgentSetLoadedWaferRequest
            const noProbeCardKey = { probeCardId: 3 } as unknown as EpicWpAgentSetInstalledProbeCardRequest
            const wafer = firstValueFrom(api.setLoadedWafer('CERN WP', noWaferKey)).catch((error: unknown) => error)
            const probeCard = firstValueFrom(api.setInstalledProbeCard('CERN WP', noProbeCardKey)).catch((error: unknown) => error)
            await vi.advanceTimersByTimeAsync(1000)
            expect(await wafer).toMatchObject(badOrientation)
            expect(await probeCard).toMatchObject(badOrientation)

            const recorded = firstValueFrom(api.setInstalledProbeCard('CERN WP', { probeCardId: 3, orientation: null }))
            await vi.advanceTimersByTimeAsync(1000)
            expect(await recorded).toMatchObject({ setup: { probeCard: { id: 3, orientation: null } } })
        })

        it('a User records the probe card (#464: the role User, as for the wafer)', async () => {
            await takeControl()
            const recorded = firstValueFrom(api.setInstalledProbeCard('CERN WP', { probeCardId: 3, orientation: 'North' }))
            await vi.advanceTimersByTimeAsync(1000)
            expect(await recorded).toMatchObject({ setup: { probeCard: { id: 3, orientation: 'North' } } })
        })

    })

    describe('the refusals of the tool', () => {

        it('a wrong parameter: the tool\'s 400 with its text, in the answer and in lastResult', async () => {
            logIn('developer')
            await takeControl()
            await run(F.Connect)
            expect(await execute('MoveChuckXY', { x: 1, y: 2, position: 'Somewhere' })).toMatchObject({
                error: { status: 400, error: { message: 'Invalid value for \'position\': Somewhere (allowed: Zero, Relative, Center)' } },
            })
            expect(await execute('MoveChuckXY', { x: '1', y: 2, position: 'Zero' })).toMatchObject({
                error: { status: 400, error: { message: 'Invalid type for \'x\': expected number' } },
            })
            expect(await execute('MoveChuckZ', { z: 30000 })).toMatchObject({
                error: { status: 400, error: { message: 'Invalid value for \'z\': 30000 is above the maximum 20000' } },
            })
            expect(await execute('MoveChuckXY', { x: 1, y: 2, position: 'Zero', speed: 3 })).toMatchObject({
                error: { status: 400, error: { message: 'Unknown parameter \'speed\' for MoveChuckXY' } },
            })
            const after = (await Promise.all([state(), vi.advanceTimersByTimeAsync(1000)]))[0]
            expect(after.lastResult).toMatchObject({ command: 'MoveChuckXY', status: 'BadRequest', code: 400 })
            expect(after.operation).toBeNull()
        })

        it('the tool refuses at once, also a long command: no steps of progress first', async () => {
            logIn('expert')
            await takeControl()
            await run(F.Connect)
            const loaded = firstValueFrom(api.setLoadedWafer('CERN WP', { waferId: 24, orientation: 'West' }))
            await Promise.all([loaded, vi.advanceTimersByTimeAsync(1000)])
            const answer = firstValueFrom(api.executeCommand('CERN WP', { command: 'InitProbing', params: { projectName: 'P1' } }))
                .then((value) => ({ value, error: null }), (error: unknown) => ({ value: null, error }))
            await vi.advanceTimersByTimeAsync(EpicWpAgentMock.COMMAND_MS)
            expect(await answer).toMatchObject({
                error: { status: 400, error: { message: 'Missing required parameter \'alignmentProject\' for InitProbing' } },
            })
            const after = (await Promise.all([state(), vi.advanceTimersByTimeAsync(200)]))[0]
            expect(after.lastResult).toMatchObject({ command: 'InitProbing', status: 'BadRequest', code: 400 })
            expect(after.alignment).toBeNull()
        })

        it('contact outside the probing area: the tool\'s 409', async () => {
            logIn('expert')
            await takeControl()
            await run(F.Connect)
            const loaded = firstValueFrom(api.setLoadedWafer('CERN WP', { waferId: 24, orientation: 'West' }))
            await Promise.all([loaded, vi.advanceTimersByTimeAsync(1000)])
            expect(await execute('MoveChuckContact')).toMatchObject({
                error: {
                    status: 409,
                    error: { message: 'Contact only in the probing area (SENTIO reports \'OffAxis\'): run MoveChuckWide first' },
                },
            })
            await execute('MoveChuckWide')
            expect(await execute('MoveChuckContact')).toMatchObject({ value: { pending: false } })
        })

    })

    describe('the functions (#463)', () => {

        async function loadWafer(orientation: string): Promise<void> {
            const loaded = firstValueFrom(api.setLoadedWafer('CERN WP', { waferId: 24, orientation }))
            await Promise.all([loaded, vi.advanceTimersByTimeAsync(1000)])
        }

        it('checks the keys first, then the level and the session, with the agent\'s texts', async () => {
            expect(await run(F.MoveToDie, { col: 1 })).toMatchObject(refusal(400, 'MoveToDie takes col and row, or a label'))
            expect(await run(F.MoveToDie, { col: 1, row: 2, label: 'A1' }))
                .toMatchObject(refusal(400, 'MoveToDie takes col and row, or a label'))
            expect(await run(F.AlignLoadedWafer, { wpProjectId: 0 }))
                .toMatchObject(refusal(400, 'wpProjectId must be a positive integer: the id of a WP project'))
            expect(await run(F.Connect, { force: 'yes' })).toMatchObject(refusal(400, 'Invalid type for \'force\': expected boolean'))
            expect(await run(F.Disconnect, { sessionId: 3 })).toMatchObject(refusal(400, 'Unknown parameter \'sessionId\' for Disconnect'))

            expect(await run(F.AlignLoadedWafer, { wpProjectId: 1 }))
                .toMatchObject(refusal(403, 'AlignLoadedWafer needs the role Expert; user 4 has the role User: ' + ASK_EXPERT))
            expect(await run(F.MoveChuckToSafePosition))
                .toMatchObject(refusal(423, 'MoveChuckToSafePosition needs a session: take control first (OpenSession)'))
            await takeControl()
            expect(await run(F.MoveChuckToSafePosition))
                .toMatchObject(refusal(503, 'Not connected to the machine: connect first (Connect)'))
        })

        it('a User connects, and a move is refused while no project is open: the hint says so, the refusal has the text', async () => {
            await takeControl()
            expect(await run(F.Connect)).toMatchObject({ value: { pending: false, result: { message: 'Initialized 127.0.0.1:123' } } })
            const connected = (await Promise.all([state(), vi.advanceTimersByTimeAsync(200)]))[0]
            expect(connected.connection.connected).toBe(true)
            expect(connected.lastResult).toMatchObject({ command: 'Connect', status: 'Success' })
            expect(connected.facts).toMatchObject({ after: 'Connect', projectName: '' })
            expect(connected.hints).toContain(EpicWpAgentHint.OpenProject)

            const noProject = 'No project is open on the machine, so the heights of the chuck are not known. An Expert opens one by '
                + 'aligning the wafer (AlignLoadedWafer)'
            expect(await run(F.MoveChuckToSafePosition)).toMatchObject(refusal(409, noProject))
            const refused = (await Promise.all([state(), vi.advanceTimersByTimeAsync(200)]))[0]
            expect(refused.operation).toBeNull()
            expect(refused.lastResult)
                .toMatchObject({ command: 'MoveChuckToSafePosition', status: 'Conflict', code: 409, message: noProject })
            expect(refused.facts?.after).toBe('ShowStatus')

            expect(await run(F.Disconnect)).toMatchObject({ value: { pending: false } })
        })

        it('an Expert aligns with a project of the mock (202, then the steps), moves on the wafer and goes to contact', async () => {
            logIn('expert')
            await takeControl()
            await run(F.Connect)
            await loadWafer('North')

            expect(await run(F.AlignLoadedWafer, { wpProjectId: 2 })).toMatchObject(refusal(409, 'The project Project #2 is for the '
                + 'orientation South; the loaded wafer is recorded with North: pick a project of that orientation, or record the wafer '
                + 'again (SetLoadedWafer)'))
            expect(await run(F.AlignLoadedWafer, { wpProjectId: 99 })).toMatchObject(refusal(404, 'The DB has no WP project 99'))
            expect(await run(F.AlignLoadedWafer, { wpProjectId: 3 }))
                .toMatchObject(refusal(409, 'The project Project #3 is of another machine: pick a project of CERN WP'))

            const answer = firstValueFrom(api.runFunction('CERN WP', F.AlignLoadedWafer, { wpProjectId: 1, requestId: 'align-1' }))
            await vi.advanceTimersByTimeAsync(2_200)
            expect(await answer).toEqual({ requestId: 'align-1', pending: true })
            const running = (await Promise.all([state(), vi.advanceTimersByTimeAsync(200)]))[0]
            expect(running.operation).toMatchObject({ requestId: 'align-1', command: 'AlignLoadedWafer', progress: { of: 9 } })

            await vi.advanceTimersByTimeAsync(9_000)
            const aligned = (await Promise.all([state(), vi.advanceTimersByTimeAsync(200)]))[0]
            expect(aligned.operation).toBeNull()
            expect(aligned.lastResult).toMatchObject({ requestId: 'align-1', command: 'AlignLoadedWafer', status: 'Success' })
            expect(aligned.alignment)
                .toMatchObject({ projectName: 'Project #1', alignmentProject: 'Align Project A', die: { col: 1, row: 1 } })
            expect(aligned.facts).toMatchObject({ projectName: 'Project #1', after: 'AlignLoadedWafer' })
            expect(aligned.hints).not.toContain(EpicWpAgentHint.OpenProject)

            expect(await run(F.MoveChuckToSafePosition)).toMatchObject({ value: { pending: false } })
            expect(await run(F.MoveChuckToProbingArea)).toMatchObject({ value: { pending: false } })
            expect(await run(F.Contact)).toMatchObject({ value: { pending: false } })
            expect(await run(F.MoveChuckToSeparation)).toMatchObject({ value: { pending: false } })
            expect(await run(F.MoveToDie, { col: 0, row: 1 })).toMatchObject({ value: { pending: false } })
            expect(await run(F.MoveToDie, { label: 'A1' }))
                .toMatchObject(refusal(400, 'The mock agent has no die maps: give col and row instead of the label \'A1\''))
            expect(await run(F.Contact))
                .toMatchObject(refusal(409, 'Contact only in the probing area (SENTIO reports \'OffAxis\'): run MoveChuckWide first'))
            const after = (await Promise.all([state(), vi.advanceTimersByTimeAsync(200)]))[0]
            expect(after.facts?.waferMapDiePosition).toEqual({ colIndex: 0, rowIndex: 1 })
        })

        it('_CloseProject closes the project on the machine: the next move is refused, the hint comes back', async () => {
            logIn('expert')
            await takeControl()
            await run(F.Connect)
            await loadWafer('North')
            await run(F.AlignLoadedWafer, { wpProjectId: 1 })
            await vi.advanceTimersByTimeAsync(9_000)

            logIn('user')
            expect(await execute(EpicWpAgentMock.CLOSE_PROJECT_COMMAND)).toMatchObject({ error: { status: 403 } })
            logIn('expert')
            expect(await execute(EpicWpAgentMock.CLOSE_PROJECT_COMMAND)).toMatchObject({ error: null })
            const closed = (await Promise.all([state(), vi.advanceTimersByTimeAsync(200)]))[0]
            expect(closed.hints).toContain(EpicWpAgentHint.OpenProject)
            expect(await run(F.MoveChuckToProbingArea)).toMatchObject({ error: { status: 409 } })
            expect(await run(F.MoveToDie, { col: 0, row: 1 }))
                .toMatchObject(refusal(409, 'projectName \'Project #1\' is not the open project \'\': open it first (OpenProject)'))
        })

        it('needs a wafer for the alignment, and the alignment for the moves on the wafer', async () => {
            logIn('expert')
            await takeControl()
            await run(F.Connect)
            expect(await run(F.AlignLoadedWafer, { wpProjectId: 1 }))
                .toMatchObject(refusal(409, 'No wafer is recorded as loaded on CERN WP: record it first (SetLoadedWafer)'))
            await loadWafer('North')
            expect(await run(F.Contact)).toMatchObject(refusal(409, 'The loaded wafer is not aligned: align it first (AlignLoadedWafer)'))
        })

    })

    describe('EpicWpAgentMock: the rules of the functions', () => {

        const machine = { id: 1, name: 'CERN WP' }
        const loaded = { id: 24, orientation: 'West' }
        const project = {
            id: 5, wpMachineId: 1, waferTypeId: 1, name: 'P5', asicFamilyType: 'BABYMOSS', orientation: 'West',
            alignmentDie: '-1,1', homeDie: '3,3', alignmentProjectName: 'P5', local2GlobalMap: '{}',
        }
        const fit = (change: Partial<typeof project> | null, waferTypeId: number | null = 1, orientation: string | null = 'West') =>
            EpicWpAgentMock.alignmentOf({
                wpProjectId: 5,
                project: change === null ? null : { ...project, ...change },
                waferTypeId,
                machine,
                loaded: { ...loaded, orientation },
            })

        it('alignmentOf: the refusals of the agent in its order, else the parameters of InitProbing', () => {
            expect(fit(null)).toEqual({ ok: false, code: 404, message: 'The DB has no WP project 5' })
            expect(fit({ wpMachineId: 2 }, null))
                .toMatchObject({ code: 409, message: 'The project P5 is of another machine: pick a project of CERN WP' })
            expect(fit({}, null))
                .toMatchObject({ message: 'The loaded wafer 24 is not in the DB: record the wafer again (SetLoadedWafer)' })
            expect(fit({ waferTypeId: 2 })).toMatchObject({ message: expect.stringContaining('is for another wafer type') })
            expect(fit({}, 1, null))
                .toMatchObject({ message: expect.stringContaining('is for the orientation West; the loaded wafer is recorded with none') })
            expect(fit({ alignmentDie: '1.1', alignmentProjectName: null }))
                .toMatchObject({ message: 'The project P5 has no valid alignment die ("1.1"): correct the project (col,row)' })
            expect(fit({ alignmentProjectName: ' ' }))
                .toMatchObject({ message: 'The project P5 has no alignment project: set it in the project' })
            expect(fit({})).toEqual({
                ok: true,
                params: { projectName: 'P5', alignmentProject: 'P5', align_die_col: -1, align_die_row: 1 },
                steps: 7,
            })
            expect(fit({ alignmentProjectName: 'Other' })).toMatchObject({ ok: true, steps: 9 })
        })

        it('the read of the open project: not read (503), none open, another than the alignment\'s (409); .trex and case', () => {
            const facts = (projectName: string | null, errors: string[] = []) => ({ projectName, errors })
            const noProject = 'No project is open on the machine, so the heights of the chuck are not known. An Expert opens one by '
                + 'aligning the wafer (AlignLoadedWafer)'

            expect(EpicWpAgentMock.openProjectRefusal(null, null)).toEqual({
                code: 503,
                message: 'The open project could not be read from the machine: SENTIO did not report it. Nothing was moved',
            })
            expect(EpicWpAgentMock.openProjectRefusal(facts(null, ['timeout', 'get_project: no answer.']), null)).toEqual({
                code: 503,
                message: 'The open project could not be read from the machine: get_project: no answer. Nothing was moved',
            })
            expect(EpicWpAgentMock.openProjectRefusal(facts('  '), null)).toEqual({ code: 409, message: noProject })
            expect(EpicWpAgentMock.openProjectRefusal(facts('P2'), null)).toBeNull()
            expect(EpicWpAgentMock.openProjectRefusal(facts('P2'), 'P1')).toEqual({
                code: 409,
                message: 'The machine has the project P2 open, not P1, the project of the recorded alignment: align the wafer again '
                    + '(AlignLoadedWafer)',
            })
            expect(EpicWpAgentMock.openProjectRefusal(facts(' p1.TREX '), 'P1')).toBeNull()
            expect(EpicWpAgentMock.isSameProject('P1.trex', 'p1')).toBe(true)
            expect(EpicWpAgentMock.isSameProject('P1', 'P1.trex')).toBe(false)
        })

        it('a read of the "DB" that fails: the agent\'s 503, and the operation ends', async () => {
            const expert: SvtAuthUser = { id: 3, login: 'expert', name: 'Mock Expert', role: SvtUserRole.Expert }
            const agent = new EpicWpAgentMockAgent({ id: 1, name: 'CERN WP', address: '192.0.2.10', port: 35555 }, 'free', {
                projects: () => throwError(() => new Error('the DB agent is away')),
                waferTypeIdOf: () => of(1),
            })
            await firstValueFrom(agent.openSession(expert, {}))
            const connected = firstValueFrom(agent.runFunction(expert, EpicWpAgentFunction.Connect, {}))
            await vi.advanceTimersByTimeAsync(1000)
            await connected
            await firstValueFrom(agent.setLoadedWafer(expert, { waferId: 24, orientation: 'North' }))

            const answer = firstValueFrom(agent.runFunction(expert, EpicWpAgentFunction.AlignLoadedWafer, { wpProjectId: 1 }))
                .catch((error: unknown) => error)
            await vi.advanceTimersByTimeAsync(1000)
            expect(await answer).toMatchObject({ status: 503, error: { message: 'The DB agent does not answer: the DB agent is away' } })
            expect(agent.state.operation).toBeNull()
            expect(agent.state.lastResult).toMatchObject({ command: 'AlignLoadedWafer', status: 'Unavailable', code: 503 })
        })

        it('the hint openProject: only for an empty or blank project name of the copy while connected', () => {
            const connection = { connected: true, address: '192.0.2.10', port: 35555, since: null, addressChanged: false, lastError: null }
            const withProject = (projectName: string | null) => EpicWpAgentMock.newState({
                connection,
                facts: { ...EpicWpAgentMock.initialFacts('2026-12-01T10:00:00.000Z', 'Connect'), projectName },
            })
            expect(withProject('').hints).toContain(EpicWpAgentHint.OpenProject)
            expect(withProject('  ').hints).toContain(EpicWpAgentHint.OpenProject)
            expect(withProject('P1').hints).not.toContain(EpicWpAgentHint.OpenProject)
            expect(withProject(null).hints).not.toContain(EpicWpAgentHint.OpenProject)
        })

    })

    it('_Wait answers 202 after 2 s; its result comes with the state later', async () => {
        logIn('expert')
        const answer = firstValueFrom(api.executeCommand('CERN WP', { command: '_Wait', params: { seconds: 4 }, requestId: 'w1' }))
        await vi.advanceTimersByTimeAsync(2100)
        expect(await answer).toEqual({ requestId: 'w1', pending: true })
        const running = (await Promise.all([state(), vi.advanceTimersByTimeAsync(200)]))[0]
        expect(running.operation).toMatchObject({ requestId: 'w1', command: '_Wait' })

        await vi.advanceTimersByTimeAsync(4000)
        const done = (await Promise.all([state(), vi.advanceTimersByTimeAsync(200)]))[0]
        expect(done.operation).toBeNull()
        expect(done.lastResult).toMatchObject({ requestId: 'w1', command: '_Wait', status: 'Success' })
    })

    it('the stream: open, then the state now, then every change and an event every 5 s', async () => {
        const received: EpicWpAgentEvents.Event[] = []
        const subscription = events.connect('CERN WP').subscribe((event) => received.push(event))
        expect(received.map((event) => event.kind)).toEqual(['status', 'state'])

        await Promise.all([firstValueFrom(api.openSession('CERN WP')), vi.advanceTimersByTimeAsync(1000)])
        expect(received).toHaveLength(3)
        await vi.advanceTimersByTimeAsync(5000)
        expect(received).toHaveLength(4)

        subscription.unsubscribe()
        await vi.advanceTimersByTimeAsync(20_000)
        expect(received).toHaveLength(4)
    })

})
