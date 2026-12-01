import { provideHttpClient } from '@angular/common/http'
import { TestBed } from '@angular/core/testing'
import { EpicWpAgentEvents } from 'epic-ui/api'
import { firstValueFrom } from 'rxjs'
import { EpicWpAgentRequirement } from 'svt-ts-types'

import { EpicAuthMock } from '../../auth'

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
            .toEqual(['Initialize', 'Disconnect', 'ShowStatus', 'MoveChuckSeparation', 'MoveChuckWide', 'RunPTPA'])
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
