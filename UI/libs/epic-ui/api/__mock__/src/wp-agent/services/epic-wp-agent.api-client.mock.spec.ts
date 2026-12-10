import { provideHttpClient } from '@angular/common/http'
import { TestBed } from '@angular/core/testing'
import { EpicWpAgentEvents } from 'epic-ui/api'
import { firstValueFrom } from 'rxjs'
import { EpicWpAgentRequirement, EpicWpAgentSetInstalledProbeCardRequest, EpicWpAgentSetLoadedWaferRequest } from 'svt-ts-types'

import { EpicAuthMock } from '../../auth'
import { EpicWpAgentMock } from '../models'

import { EpicWpAgentEventsClientMock } from './epic-wp-agent-events.api-client.mock'
import { EpicWpAgentApiClientMock } from './epic-wp-agent.api-client.mock'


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

    beforeEach(() => {
        vi.useFakeTimers()
        logIn('user')
        TestBed.configureTestingModule({ providers: [provideHttpClient(), EpicWpAgentApiClientMock, EpicWpAgentEventsClientMock] })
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
                'Initialize', 'Disconnect', 'ShowStatus', 'RestartTool',
                'InitProbing', 'RunPTPA', 'SetPTPA',
                'MoveChuckContact', 'MoveChuckSeparation', 'MoveChuckWide',
                'MoveChuckRowColumn', 'MoveChuckXY', 'MoveChuckZ', 'Echo', '_Wait',
            ])
    })

    it('take control, Initialize, Disconnect, release', async () => {
        const opened = firstValueFrom(api.openSession('CERN WP', { process: 'Manual' }))
        await vi.advanceTimersByTimeAsync(1000)
        expect((await opened).session).toMatchObject({ userId: 4, userName: 'Mock User', process: 'Manual' })

        expect(await execute('Initialize')).toMatchObject({ value: { pending: false, command: 'Initialize' }, error: null })
        const connected = (await Promise.all([state(), vi.advanceTimersByTimeAsync(1000)]))[0]
        expect(connected.connection).toMatchObject({ connected: true, address: '127.0.0.1', port: 123 })
        expect(connected.facts?.after).toBe('Initialize')
        expect(connected.lastResult).toMatchObject({ command: 'Initialize', status: 'Success' })

        await execute('Disconnect')
        const released = firstValueFrom(api.closeSession('CERN WP'))
        await vi.advanceTimersByTimeAsync(1000)
        await released
        const after = (await Promise.all([state(), vi.advanceTimersByTimeAsync(1000)]))[0]
        expect(after.connection.connected).toBe(false)
        expect(after.session).toBeNull()
    })

    it('RunPTPA takes five seconds, with a progress in operation', async () => {
        logIn('expert')
        await Promise.all([firstValueFrom(api.openSession('CERN WP')), vi.advanceTimersByTimeAsync(1000)])
        await execute('Initialize')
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
            error: { status: 503, error: { message: 'Not connected to the machine: run Initialize first' } },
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

        expect(await execute('Initialize')).toMatchObject({ value: null, error: { status: 423, error: { message: needsId } } })
        await expect(firstValueFrom(api.closeSession('CERN WP'))).rejects.toMatchObject({ status: 423, error: { message: needsId } })
        await expect(firstValueFrom(api.setLoadedWafer('CERN WP', { waferId: 24, orientation: 'West' })))
            .rejects.toMatchObject({ status: 423, error: { message: needsId } })
        await expect(firstValueFrom(api.openSession('CERN WP', { process: 'Manual' }))).rejects.toMatchObject({
            status: 423,
            error: { message: `${held}: wait until that session is closed, or take it over (TakeOverSession)` },
        })
        // A command that only reads needs no session.
        expect(await execute('ShowStatus')).toMatchObject({ error: null })

        const taken = firstValueFrom(api.openSession('CERN WP', { process: 'Manual', takeOver: true }))
        await vi.advanceTimersByTimeAsync(1000)
        const manual = (await taken).session
        expect(manual).toMatchObject({ id: session.id + 1, userId: 4, process: 'Manual' })
        // Manual to Manual: the session as it is.
        const again = firstValueFrom(api.openSession('CERN WP', { process: 'Manual' }))
        await vi.advanceTimersByTimeAsync(1000)
        expect((await again).session).toEqual(manual)
        expect(await execute('Initialize')).toMatchObject({ error: null })
    })

    describe('the setup and the alignment', () => {

        /** An Expert with a session, connected. */
        async function ready(): Promise<void> {
            logIn('expert')
            await Promise.all([firstValueFrom(api.openSession('CERN WP')), vi.advanceTimersByTimeAsync(1000)])
            await execute('Initialize')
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
                error: { status: 409, error: { message: 'The loaded wafer is not aligned: run InitProbing first' } },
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

        it('the probe card needs the role Expert', async () => {
            await Promise.all([firstValueFrom(api.openSession('CERN WP')), vi.advanceTimersByTimeAsync(1000)])
            await expect(firstValueFrom(api.setInstalledProbeCard('CERN WP', { probeCardId: 3, orientation: null })))
                .rejects.toMatchObject({ status: 403 })
        })

    })

    describe('the refusals of the tool', () => {

        it('a wrong parameter: the tool\'s 400 with its text, in the answer and in lastResult', async () => {
            logIn('developer')
            await Promise.all([firstValueFrom(api.openSession('CERN WP')), vi.advanceTimersByTimeAsync(1000)])
            await execute('Initialize')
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
            await Promise.all([firstValueFrom(api.openSession('CERN WP')), vi.advanceTimersByTimeAsync(1000)])
            await execute('Initialize')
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
            await Promise.all([firstValueFrom(api.openSession('CERN WP')), vi.advanceTimersByTimeAsync(1000)])
            await execute('Initialize')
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

    it('_Wait answers 202 after 2 s; its result comes with the state later', async () => {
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
