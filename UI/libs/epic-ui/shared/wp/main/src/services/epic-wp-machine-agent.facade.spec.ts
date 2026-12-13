import { HttpErrorResponse } from '@angular/common/http'
import { TestBed } from '@angular/core/testing'
import { Store } from '@ngrx/store'
import {
    EpicWafersApiClient,
    EpicWpAgentApiClient,
    EpicWpAgentEvents,
    EpicWpAgentEventsClient,
    EpicWpMachinesApiClient,
    EpicWpProbeCardsApiClient,
} from 'epic-ui/api'
import { EpicWpAgentMock } from 'epic-ui/api/__mock__'
import { EpicAuthService } from 'epic-ui/common/auth'
import { EpicNotificationService } from 'epic-ui/common/components'
import { BehaviorSubject, Observable, of, Subject, throwError } from 'rxjs'
import {
    SvtAuthUser,
    SvtUserRole,
    EpicWpAgentCommandList,
    EpicWpAgentFunction,
    EpicWpAgentMachineState,
    EpicWpAgentReplyStatus,
    EpicWpAgentRequirement,
    EpicWpAgentState,
    EpicWpAgentStateLastResult,
    EpicWpAgentStateSession,
    EpicWpMachine,
} from 'svt-ts-types'

import { EpicWpMachinesActions } from '../store'

import { EpicWpMachineAgentFacade } from './epic-wp-machine-agent.facade'


const T0 = '2026-12-01T10:00:00.000Z'
const ME: SvtAuthUser = { id: 4, login: 'user', name: 'Mock User', role: SvtUserRole.User }
const EXPERT: SvtAuthUser = { id: 3, login: 'expert', name: 'Mock Expert', role: SvtUserRole.Expert }
const MACHINE = { id: 5, name: 'CERN WP', serialNumber: 'C 3451', generalLocation: 'CERN' } as EpicWpMachine
const MINE: EpicWpAgentStateSession = { id: 8, userId: ME.id, userName: ME.name, process: 'Manual', openedAt: T0 }
const OTHERS: EpicWpAgentStateSession = { id: 7, userId: 99, userName: 'Mock Operator', process: 'Manual', openedAt: T0 }
/** An exclusive session of a program of my user (#459): the page cannot send into it. */
const MY_PROCESS: EpicWpAgentStateSession = { id: 9, userId: ME.id, userName: ME.name, process: 'Measurement 1', openedAt: T0 }
const COMMANDS: EpicWpAgentCommandList = { toolVersion: '0.1.0', commands: EpicWpAgentMock.getCommands() }

let seq = 0

/** A new state document of the same run (a new `seq`). */
function state(change: Partial<EpicWpAgentState> = {}): EpicWpAgentState {
    seq += 1
    return { ...EpicWpAgentMock.newState({}, T0), seq, ...change }
}

function online(change: Partial<EpicWpAgentState> = {}): EpicWpAgentMachineState {
    return { online: true, receivedAt: T0, state: state(change) }
}

function httpError(status: number, message: string): HttpErrorResponse {
    return new HttpErrorResponse({ status, error: { statusCode: status, message } })
}

describe('EpicWpMachineAgentFacade', () => {

    let events$: Subject<EpicWpAgentEvents.Event>
    let streamClosed: boolean
    let state$: Subject<EpicWpAgentMachineState>
    let user$: BehaviorSubject<SvtAuthUser | null>
    let calls: string[]
    let facade: EpicWpMachineAgentFacade

    const machinesApi = { fetchOne: vi.fn() }
    const agentApi = {
        fetchState: vi.fn(),
        fetchCommands: vi.fn(),
        executeCommand: vi.fn(),
        runFunction: vi.fn(),
        openSession: vi.fn(),
        closeSession: vi.fn(),
        setLoadedWafer: vi.fn(),
        setInstalledProbeCard: vi.fn(),
    }
    const eventsClient = { connect: vi.fn() }
    const wafersApi = { fetchOne: vi.fn((id: number) => of({ id, serialNumber: `wafer-${id}` })) }
    const probeCardsApi = { fetchOne: vi.fn((id: number) => of({ id, name: `Probe Card #${id}` })) }
    const notifications = { error: vi.fn(), warning: vi.fn() }
    const store = { dispatch: vi.fn() }

    /** The stream gives a value of the machine. */
    const send = (value: EpicWpAgentMachineState) => events$.next({ kind: 'state', machineState: value })
    const status = (value: EpicWpAgentEvents.StreamStatus) => events$.next({ kind: 'status', status: value })

    beforeEach(() => {
        vi.useFakeTimers()
        vi.clearAllMocks()
        seq = 0
        calls = []
        events$ = new Subject()
        streamClosed = false
        state$ = new Subject()
        user$ = new BehaviorSubject<SvtAuthUser | null>(ME)
        machinesApi.fetchOne.mockReturnValue(of(MACHINE))
        agentApi.fetchState.mockImplementation(() => {
            calls.push('fetchState')
            return state$
        })
        agentApi.fetchCommands.mockImplementation(() => of(COMMANDS))
        agentApi.openSession.mockImplementation((_name: string, request: { takeOver?: boolean }) => {
            calls.push(request.takeOver ? 'takeOver' : 'openSession')
            return of({ session: MINE })
        })
        agentApi.closeSession.mockImplementation(() => of({ session: MINE }))
        eventsClient.connect.mockImplementation(() => {
            calls.push('connect')
            return new Observable<EpicWpAgentEvents.Event>((subscriber) => {
                const subscription = events$.subscribe(subscriber)
                return () => {
                    streamClosed = true
                    subscription.unsubscribe()
                }
            })
        })
        TestBed.configureTestingModule({
            providers: [
                EpicWpMachineAgentFacade,
                { provide: EpicWpMachinesApiClient, useValue: machinesApi },
                { provide: EpicWpAgentApiClient, useValue: agentApi },
                { provide: EpicWpAgentEventsClient, useValue: eventsClient },
                { provide: EpicWafersApiClient, useValue: wafersApi },
                { provide: EpicWpProbeCardsApiClient, useValue: probeCardsApi },
                { provide: EpicAuthService, useValue: { user$, user: ME } },
                { provide: EpicNotificationService, useValue: notifications },
                { provide: Store, useValue: store },
            ],
        })
        facade = TestBed.inject(EpicWpMachineAgentFacade)
    })

    afterEach(() => {
        facade.ngOnDestroy()
        vi.useRealTimers()
    })

    /** Starts the page and answers its first `GET state`, then opens the stream. */
    function start(first: EpicWpAgentMachineState = online()): void {
        facade.start(MACHINE.id)
        state$.next(first)
        state$.complete()
        state$ = new Subject()
        status('open')
    }

    describe('the first load', () => {

        it('reads the record, then the state, then opens the stream; and the command list', () => {
            facade.start(MACHINE.id)
            expect(machinesApi.fetchOne).toHaveBeenCalledWith(5)
            expect(facade.machine()).toBe(MACHINE)
            expect(facade.machineProcessing()).toEqual({ processing: false, processingError: null })
            expect(agentApi.fetchCommands).toHaveBeenCalledWith('CERN WP')
            expect(facade.commands()).toBe(COMMANDS)
            expect(calls).toEqual(['fetchState'])

            const first = online()
            state$.next(first)
            state$.complete()

            expect(calls).toEqual(['fetchState', 'connect'])
            expect(eventsClient.connect).toHaveBeenCalledWith('CERN WP')
            expect(facade.agent()).toBe(first)
            expect(facade.stream()).toBe('down')
            status('open')
            expect(facade.stream()).toBe('open')
        })

        it('opens the stream also when the first GET state failed', () => {
            facade.start(MACHINE.id)
            state$.error(httpError(503, 'The user database does not answer'))
            expect(calls).toEqual(['fetchState', 'connect'])
            expect(facade.agent()).toBeNull()
        })

        it('shows the usual error block for an unknown id, with the text of the BFF', () => {
            machinesApi.fetchOne.mockReturnValue(throwError(() => httpError(404, 'Wafer probe machine 77 not found')))
            facade.start(77)
            expect(facade.machineProcessing().processingError?.message).toBe('Wafer probe machine 77 not found')
            expect(facade.machine()).toBeNull()
            expect(agentApi.fetchState).not.toHaveBeenCalled()
        })

        it('follows the states of the stream, and never goes back to an older one', () => {
            start()
            const newer = online()
            send(newer)
            expect(facade.agent()).toBe(newer)

            const older = { ...newer, state: { ...newer.state!, seq: newer.state!.seq - 1 } }
            send(older)
            expect(facade.agent()).toBe(newer)

            const offline = { ...newer, online: false }
            send(offline)
            expect(facade.agent()).toBe(offline)
            expect(facade.online()).toBe(false)
        })

        it('reads the wafer and the probe card of the setup when they change', () => {
            start()
            send(online({ setup: { wafer: { id: 24, orientation: 'West', loadId: 1 }, probeCard: { id: 3, orientation: null } } }))
            expect(facade.wafer()).toEqual({ id: 24, serialNumber: 'wafer-24' })
            expect(facade.probeCard()).toEqual({ id: 3, name: 'Probe Card #3' })
            send(online({ setup: { wafer: { id: 24, orientation: 'West', loadId: 1 }, probeCard: { id: 3, orientation: null } } }))
            expect(wafersApi.fetchOne).toHaveBeenCalledTimes(1)
            send(online({ setup: { wafer: null, probeCard: null } }))
            expect(facade.wafer()).toBeNull()
            expect(facade.probeCard()).toBeNull()
        })

        it('updates the clock every second', () => {
            start()
            const before = facade.now()
            vi.advanceTimersByTime(3000)
            expect(facade.now()).toBe(before + 3000)
        })

    })

    describe('the stream down and back', () => {

        it('asks for the state every 2 s while the stream is down, and stops when it is open again', () => {
            start()
            expect(agentApi.fetchState).toHaveBeenCalledTimes(1)
            vi.advanceTimersByTime(10_000)
            expect(agentApi.fetchState).toHaveBeenCalledTimes(1)

            status('down')
            agentApi.fetchState.mockImplementation(() => of(online()))
            vi.advanceTimersByTime(1999)
            expect(agentApi.fetchState).toHaveBeenCalledTimes(1)
            expect(facade.polling()).toBe(false)
            vi.advanceTimersByTime(1)
            expect(agentApi.fetchState).toHaveBeenCalledTimes(2)
            expect(facade.polling()).toBe(true)
            vi.advanceTimersByTime(4000)
            expect(agentApi.fetchState).toHaveBeenCalledTimes(4)

            status('open')
            expect(facade.polling()).toBe(false)
            vi.advanceTimersByTime(10_000)
            expect(agentApi.fetchState).toHaveBeenCalledTimes(4)
        })

        it('keeps asking when a GET state fails (the BFF away), and takes the answers that come', () => {
            start()
            status('down')
            agentApi.fetchState.mockImplementation(() => throwError(() => httpError(502, 'Bad Gateway')))
            vi.advanceTimersByTime(4000)
            expect(agentApi.fetchState).toHaveBeenCalledTimes(3)
            const back = online()
            agentApi.fetchState.mockImplementation(() => of(back))
            vi.advanceTimersByTime(2000)
            expect(facade.agent()).toBe(back)
        })

        it('asks every 2 s from the start until the stream opens', () => {
            facade.start(MACHINE.id)
            state$.next(online())
            state$.complete()
            agentApi.fetchState.mockImplementation(() => of(online()))
            vi.advanceTimersByTime(2000)
            expect(agentApi.fetchState).toHaveBeenCalledTimes(2)
            status('open')
            vi.advanceTimersByTime(6000)
            expect(agentApi.fetchState).toHaveBeenCalledTimes(2)
        })

    })

    describe('leaving the page', () => {

        it('ends the stream, the polling and the clock', () => {
            start()
            status('down')
            facade.ngOnDestroy()

            expect(streamClosed).toBe(true)
            const now = facade.now()
            vi.advanceTimersByTime(10_000)
            expect(agentApi.fetchState).toHaveBeenCalledTimes(1)
            expect(facade.now()).toBe(now)
        })

    })

    describe('the derived signals', () => {

        it('nobody holds the machine', () => {
            start(online())
            expect([facade.session(), facade.heldByMe(), facade.heldByOther()]).toEqual([null, false, false])
            expect(facade.connected()).toBe(false)
            expect(facade.busy()).toBe(false)
        })

        it('I hold the machine, connected', () => {
            start(online({ session: MINE, connection: { ...online().state!.connection, connected: true } }))
            expect([facade.heldByMe(), facade.heldByOther(), facade.connected()]).toEqual([true, false, true])
        })

        it('another user holds the machine: only an Expert or higher may take it over', () => {
            start(online({ session: OTHERS }))
            expect([facade.heldByMe(), facade.heldByOther(), facade.canTakeOver()]).toEqual([false, true, false])
            user$.next(EXPERT)
            expect(facade.canTakeOver()).toBe(true)
        })

        it('a process of my own user holds the machine (#459): not mine, and any role may take it over', () => {
            start(online({ session: MY_PROCESS }))
            expect([facade.heldByMe(), facade.heldByOther(), facade.canTakeOver()]).toEqual([false, true, true])
        })

        it('busy while an operation runs or a session message holds the slot', () => {
            start(online({ operation: { requestId: 'r1', command: 'RunPTPA', userId: 99, startedAt: T0, progress: null } }))
            expect(facade.busy()).toBe(true)
            send(online({ unmet: [EpicWpAgentRequirement.Idle] }))
            expect(facade.busy()).toBe(true)
            send(online())
            expect(facade.busy()).toBe(false)
        })

    })

    describe('the session calls', () => {

        it('takeControl, release and takeOver send their routes; the state comes with the stream', async () => {
            start()
            expect(await facade.takeControl()).toEqual({ ok: true, value: MINE })
            expect(agentApi.openSession).toHaveBeenLastCalledWith('CERN WP', { process: 'Manual' })
            expect(await facade.takeOver()).toEqual({ ok: true, value: MINE })
            expect(agentApi.openSession).toHaveBeenLastCalledWith('CERN WP', { process: 'Manual', takeOver: true })
            expect(await facade.release()).toEqual({ ok: true, value: MINE })
            expect(agentApi.closeSession).toHaveBeenCalledWith('CERN WP')
            expect(facade.session()).toBeNull()
        })

        it('takeOver takes the machine from a process of my own user: a manual session (#459)', async () => {
            start(online({ session: MY_PROCESS }))
            expect(await facade.takeOver()).toEqual({ ok: true, value: MINE })
            expect(agentApi.openSession).toHaveBeenLastCalledWith('CERN WP', { process: 'Manual', takeOver: true })
            // The state comes with the stream.
            send(online({ session: MINE }))
            expect(facade.heldByMe()).toBe(true)
            expect(facade.sessionNotice()).toBeNull()
        })

        it('returns the text of the BFF and shows it as a toast', async () => {
            start()
            agentApi.openSession.mockReturnValue(throwError(() => httpError(423, 'The machine is held by Mock Operator')))
            expect(await facade.takeControl()).toEqual({ ok: false, message: 'The machine is held by Mock Operator' })
            expect(notifications.error).toHaveBeenCalledWith('The machine is held by Mock Operator', 'CERN WP')
        })

    })

    describe('execute', () => {

        const done = (requestId: string) => ({ requestId, pending: false, command: 'MoveChuckZ', result: { ok: 1 }, warnings: ['w1'] })

        beforeEach(() => {
            agentApi.executeCommand.mockImplementation((_name: string, request: { requestId: string }) => {
                calls.push('execute')
                return of(done(request.requestId))
            })
        })

        it('with no session: takes control first, then sends the command with a new requestId', async () => {
            start()
            calls = []
            const answer = await facade.execute('MoveChuckZ', { z: 9800 })

            expect(calls).toEqual(['openSession', 'execute'])
            const [name, request] = agentApi.executeCommand.mock.calls[0]
            expect(name).toBe('CERN WP')
            expect(request).toMatchObject({ command: 'MoveChuckZ', params: { z: 9800 } })
            expect(request.requestId).toMatch(/^[0-9a-f-]{36}$/)
            expect(answer).toMatchObject({ ok: true, value: { requestId: request.requestId, outcome: 'done', warnings: ['w1'] } })
            expect(facade.lastActivity()).toMatchObject({
                command: 'MoveChuckZ',
                outcome: 'done',
                status: EpicWpAgentReplyStatus.Success,
                result: { ok: 1 },
                warnings: ['w1'],
            })
        })

        it('with my session: sends the command at once', async () => {
            start(online({ session: MINE }))
            calls = []
            await facade.execute('MoveChuckSeparation')
            expect(calls).toEqual(['execute'])
        })

        it('a command that needs no session (ShowStatus) takes no control', async () => {
            start()
            calls = []
            await facade.execute('ShowStatus')
            expect(calls).toEqual(['execute'])
        })

        it('with another user\'s session: stops with that reason, sends nothing, takes nothing over', async () => {
            start(online({ session: OTHERS }))
            calls = []
            expect(await facade.execute('MoveChuckSeparation')).toEqual({ ok: false, message: 'Held by Mock Operator' })
            expect(calls).toEqual([])
            expect(facade.activity()).toEqual([])
            expect(notifications.error).toHaveBeenCalledWith('Held by Mock Operator', 'CERN WP')
        })

        it('with a session of my own process (#459): stops with that reason, sends nothing, takes nothing over', async () => {
            start(online({ session: MY_PROCESS }))
            calls = []
            expect(await facade.execute('MoveChuckSeparation')).toEqual({ ok: false, message: 'Held by your process Measurement 1' })
            expect(calls).toEqual([])
            expect(notifications.error).toHaveBeenCalledWith('Held by your process Measurement 1', 'CERN WP')
            // A command that needs no session is sent as it is.
            await facade.execute('ShowStatus')
            expect(calls).toEqual(['execute'])
        })

        it('stops when taking control fails', async () => {
            start()
            agentApi.openSession.mockReturnValue(throwError(() => httpError(423, 'The machine is held by Mock Operator')))
            expect(await facade.execute('MoveChuckSeparation')).toEqual({ ok: false, message: 'The machine is held by Mock Operator' })
            expect(agentApi.executeCommand).not.toHaveBeenCalled()
        })

        it('an error: the entry fails with the text of the BFF, shown as a toast', async () => {
            start(online({ session: MINE }))
            const notConnected = 'Not connected to the machine: connect first (Connect)'
            agentApi.executeCommand.mockReturnValue(throwError(() => httpError(503, notConnected)))
            const answer = await facade.execute('MoveChuckWide')
            expect(answer).toEqual({ ok: false, message: 'Not connected to the machine: connect first (Connect)' })
            expect(facade.lastActivity()).toMatchObject({
                outcome: 'failed',
                status: EpicWpAgentReplyStatus.Unavailable,
                code: 503,
                message: 'Not connected to the machine: connect first (Connect)',
                sentHere: true,
                userId: ME.id,
            })
            expect(facade.lastActivity()?.finishedAt).not.toBeNull()
            expect(notifications.error).toHaveBeenCalledWith('Not connected to the machine: connect first (Connect)', 'CERN WP')
        })

        it('200: takes the message of the lastResult of the same requestId when a state brings it', async () => {
            start(online({ session: MINE }))
            await facade.execute('ShowStatus')
            const { requestId } = facade.lastActivity()!
            expect(facade.lastActivity()?.message).toBeNull()
            const lastResult = {
                requestId,
                command: 'ShowStatus',
                userId: ME.id,
                status: EpicWpAgentReplyStatus.Success,
                code: 0,
                message: 'The status was read',
                warnings: [],
                finishedAt: T0,
            }
            send(online({ session: MINE, lastResult }))
            expect(facade.lastActivity()).toMatchObject({ outcome: 'done', message: 'The status was read' })
        })

        describe('202', () => {

            const pending = (requestId: string) => ({ requestId, pending: true })

            beforeEach(() => {
                agentApi.executeCommand
                    .mockImplementation((_name: string, request: { requestId: string }) => of(pending(request.requestId)))
            })

            it('pending until a later state has its lastResult: then its status, text and warnings', async () => {
                start(online({ session: MINE }))
                await facade.execute('RunPTPA')
                const { requestId } = facade.lastActivity()!
                expect(facade.lastActivity()?.outcome).toBe('pending')

                const operation = { requestId, command: 'RunPTPA', userId: ME.id, startedAt: T0, progress: { step: 3, of: 5, what: null } }
                send(online({ session: MINE, operation }))
                expect(facade.lastActivity()?.outcome).toBe('pending')

                const lastResult = {
                    requestId,
                    command: 'RunPTPA',
                    userId: ME.id,
                    status: EpicWpAgentReplyStatus.UnexpectedError,
                    code: 500,
                    message: 'PTPA failed',
                    warnings: ['The facts were not read'],
                    finishedAt: T0,
                }
                send(online({ session: MINE, lastResult }))
                expect(facade.lastActivity()).toMatchObject({
                    outcome: 'failed',
                    status: EpicWpAgentReplyStatus.UnexpectedError,
                    message: 'PTPA failed',
                    warnings: ['The facts were not read'],
                    finishedAt: T0,
                })
            })

            it('a result that never arrives ends as "result not known" with the next state that has neither', async () => {
                start(online({ session: MINE }))
                await facade.execute('RunPTPA')
                expect(facade.lastActivity()?.outcome).toBe('pending')

                const other = {
                    requestId: 'another',
                    command: 'ShowStatus',
                    userId: 99,
                    status: EpicWpAgentReplyStatus.Success,
                    code: 0,
                    message: '',
                    warnings: [],
                    finishedAt: T0,
                }
                send(online({ session: MINE, lastResult: other }))
                expect(facade.lastActivity()).toMatchObject({ outcome: 'unknown', message: 'Result not known: check the state' })
            })

            it('the same document again does not end it; the agent restarting does', async () => {
                const first = online({ session: MINE })
                start(first)
                await facade.execute('RunPTPA')
                send({ ...first, online: false })
                expect(facade.lastActivity()?.outcome).toBe('pending')

                const restarted = online({ agent: { ...first.state!.agent, startedAt: '2026-12-01T11:00:00.000Z' } })
                send(restarted)
                expect(facade.lastActivity()?.outcome).toBe('unknown')
            })

            it('an entry that ended as "result not known" takes its lastResult when it comes later', async () => {
                start(online({ session: MINE }))
                await facade.execute('RunPTPA')
                const { requestId } = facade.lastActivity()!
                send(online({ session: MINE }))
                expect(facade.lastActivity()?.outcome).toBe('unknown')

                const lastResult = {
                    requestId,
                    command: 'RunPTPA',
                    userId: ME.id,
                    status: EpicWpAgentReplyStatus.Success,
                    code: 0,
                    message: 'PTPA done',
                    warnings: [],
                    finishedAt: T0,
                }
                send(online({ session: MINE, lastResult }))
                expect(facade.lastActivity())
                    .toMatchObject({ outcome: 'done', status: EpicWpAgentReplyStatus.Success, message: 'PTPA done' })
                expect(facade.activity()).toHaveLength(1)
            })

        })

        it('the row of a command is busy while its request is on its way', async () => {
            start(online({ session: MINE }))
            const answer$ = new Subject<ReturnType<typeof done>>()
            agentApi.executeCommand.mockReturnValue(answer$)
            const answer = facade.execute('ShowStatus')
            await vi.advanceTimersByTimeAsync(0)
            expect([...facade.sending()]).toEqual(['ShowStatus'])

            answer$.next(done(facade.lastActivity()!.requestId))
            answer$.complete()
            await answer
            expect(facade.sending().size).toBe(0)
        })

    })

    describe('runFunction (#463)', () => {

        const F = EpicWpAgentFunction
        const done = (requestId: string) => ({ requestId, pending: false, result: { message: 'done' }, warnings: ['w1'] })

        beforeEach(() => {
            agentApi.runFunction.mockImplementation((_name: string, _fn: string, request: { requestId: string }) => {
                calls.push('runFunction')
                return of(done(request.requestId))
            })
        })

        it('with no session: takes control first, then sends the function with its keys and a new requestId', async () => {
            start()
            calls = []
            const answer = await facade.runFunction(F.Connect, { force: true })

            expect(calls).toEqual(['openSession', 'runFunction'])
            const [name, fn, request] = agentApi.runFunction.mock.calls[0]
            expect([name, fn]).toEqual(['CERN WP', F.Connect])
            expect(request).toEqual({ force: true, requestId: expect.stringMatching(/^[0-9a-f-]{36}$/) })
            expect(answer).toMatchObject({ ok: true, value: { requestId: request.requestId, outcome: 'done', warnings: ['w1'] } })
            expect(facade.lastActivity()).toMatchObject({
                command: 'Connect',
                outcome: 'done',
                status: EpicWpAgentReplyStatus.Success,
                result: { message: 'done' },
                sentHere: true,
            })
        })

        it('with my session: sends at once; with another user\'s session: stops with that reason and sends nothing', async () => {
            start(online({ session: MINE }))
            calls = []
            await facade.runFunction(F.MoveChuckToSafePosition, {})
            expect(calls).toEqual(['runFunction'])

            send(online({ session: OTHERS }))
            calls = []
            expect(await facade.runFunction(F.Disconnect, {})).toEqual({ ok: false, message: 'Held by Mock Operator' })
            expect(calls).toEqual([])
        })

        it('a refusal of the agent: the entry fails with its status and text, shown as a toast', async () => {
            const text = 'No project is open on the machine, so the heights of the chuck are not known. An Expert opens one by '
                + 'aligning the wafer (AlignLoadedWafer)'
            start(online({ session: MINE }))
            agentApi.runFunction.mockReturnValue(throwError(() => httpError(409, text)))

            expect(await facade.runFunction(F.MoveChuckToSeparation, {})).toEqual({ ok: false, message: text })
            expect(facade.lastActivity()).toMatchObject({
                command: 'MoveChuckToSeparation',
                outcome: 'failed',
                status: EpicWpAgentReplyStatus.Conflict,
                code: 409,
                message: text,
            })
            expect(notifications.error).toHaveBeenCalledWith(text, 'CERN WP')
        })

        it('202 (an alignment): pending, its operation in the state, then the lastResult of its requestId ends it', async () => {
            start(online({ session: MINE }))
            agentApi.runFunction.mockImplementation((_name: string, _fn: string, request: { requestId: string }) =>
                of({ requestId: request.requestId, pending: true }))
            await facade.runFunction(F.AlignLoadedWafer, { wpProjectId: 2 })
            const { requestId } = facade.lastActivity()!
            expect(agentApi.runFunction.mock.calls[0].slice(1)).toEqual([F.AlignLoadedWafer, { wpProjectId: 2, requestId }])
            expect(facade.lastActivity()).toMatchObject({ command: 'AlignLoadedWafer', outcome: 'pending' })

            const progress = { step: 3, of: 7, what: null }
            const operation = { requestId, command: 'AlignLoadedWafer', userId: ME.id, startedAt: T0, progress }
            send(online({ session: MINE, operation }))
            expect(facade.lastActivity()?.outcome).toBe('pending')
            expect([...facade.sending()]).toEqual([])

            const lastResult = {
                requestId,
                command: 'AlignLoadedWafer',
                userId: ME.id,
                status: EpicWpAgentReplyStatus.Success,
                code: 0,
                message: 'Probing prepared: wafer aligned using die at Col -1, Row 1',
                warnings: [],
                finishedAt: T0,
            }
            send(online({ session: MINE, lastResult }))
            expect(facade.lastActivity()).toMatchObject({
                command: 'AlignLoadedWafer',
                outcome: 'done',
                message: 'Probing prepared: wafer aligned using die at Col -1, Row 1',
            })
            expect(facade.activity()).toHaveLength(1)
        })

        it('the button of a function is busy while its request is on its way', async () => {
            start(online({ session: MINE }))
            const answer$ = new Subject<ReturnType<typeof done>>()
            agentApi.runFunction.mockReturnValue(answer$)
            const answer = facade.runFunction(F.Contact, {})
            await vi.advanceTimersByTimeAsync(0)
            expect([...facade.sendingFunctions()]).toEqual(['Contact'])
            expect(facade.sending().size).toBe(0)

            answer$.next(done(facade.lastActivity()!.requestId))
            answer$.complete()
            await answer
            expect(facade.sendingFunctions().size).toBe(0)
        })

        it('a double click sends once, also while it takes control first; a command of the same name is apart', async () => {
            start()
            const opened$ = new Subject<{ session: typeof MINE }>()
            agentApi.openSession.mockReturnValueOnce(opened$)
            calls = []

            const first = facade.runFunction(F.Disconnect, {})
            await vi.advanceTimersByTimeAsync(0)
            expect([...facade.sendingFunctions()]).toEqual(['Disconnect'])
            expect([...facade.sending()]).toEqual([])
            expect(await facade.runFunction(F.Disconnect, {})).toEqual({ ok: false, message: 'Disconnect is on its way: it is sent once' })

            opened$.next({ session: MINE })
            opened$.complete()
            await first
            expect(agentApi.runFunction).toHaveBeenCalledTimes(1)
            expect(facade.sendingFunctions().size).toBe(0)
            expect(facade.lastActivity()).toMatchObject({ command: 'Disconnect', isFunction: true })
            expect(notifications.error).not.toHaveBeenCalled()
        })

        it('a function and a command of one name are two: each is busy alone (no command of the list has one since #464)', async () => {
            start(online({ session: MINE }))
            const answer$ = new Subject<ReturnType<typeof done>>()
            agentApi.runFunction.mockReturnValue(answer$)
            agentApi.executeCommand.mockImplementation((_name: string, request: { requestId: string }) =>
                of({ requestId: request.requestId, pending: false, command: 'Disconnect', result: {}, warnings: [] }))
            const fn = facade.runFunction(F.Disconnect, {})
            await vi.advanceTimersByTimeAsync(0)
            expect([...facade.sendingFunctions()]).toEqual(['Disconnect'])
            expect([...facade.sending()]).toEqual([])

            await facade.execute('Disconnect')
            expect(agentApi.executeCommand).toHaveBeenCalledTimes(1)
            expect(facade.activity().map((item) => [item.command, !!item.isFunction]))
                .toEqual([['Disconnect', true], ['Disconnect', false]])

            answer$.next(done(facade.activity()[0].requestId))
            answer$.complete()
            await fn
        })

        it('says why a function cannot run: the role, then the reasons of the state, with no command list', () => {
            agentApi.fetchCommands.mockImplementation(() => new Subject())
            start(online())
            expect(facade.whyFunctionCannotRun(F.Connect)).toBeNull()
            expect(facade.whyFunctionCannotRun(F.MoveChuckToSeparation)).toBe('Not connected: press Connect')
            expect(facade.whyFunctionCannotRun(F.AlignLoadedWafer)).toBe('Needs the role Expert')
            user$.next(EXPERT)
            expect(facade.whyFunctionCannotRun(F.AlignLoadedWafer)).toBe('Not connected: press Connect')
        })

    })

    describe('the activity', () => {

        const result = (requestId: string, change: Partial<EpicWpAgentStateLastResult> = {}): EpicWpAgentStateLastResult => ({
            requestId,
            command: 'MoveChuckWide',
            userId: 99,
            status: EpicWpAgentReplyStatus.Success,
            code: 0,
            message: 'Moved the chuck to the probing area',
            warnings: [],
            finishedAt: T0,
            ...change,
        })

        it('adds the result of another user\'s command once, marked with its user; not the one of the first state', () => {
            start(online({ lastResult: result('before') }))
            expect(facade.activity()).toEqual([])

            send(online({ lastResult: result('theirs', { status: EpicWpAgentReplyStatus.Conflict, code: 409, message: 'Refused' }) }))
            send(online({ lastResult: result('theirs', { status: EpicWpAgentReplyStatus.Conflict, code: 409, message: 'Refused' }) }))
            expect(facade.activity()).toEqual([expect.objectContaining({
                requestId: 'theirs',
                command: 'MoveChuckWide',
                userId: 99,
                sentHere: false,
                outcome: 'failed',
                status: EpicWpAgentReplyStatus.Conflict,
                code: 409,
                message: 'Refused',
            })])
            // Not "your last command" of the header.
            expect(facade.lastActivity()).toBeNull()
        })

        it('keeps the newest 100 entries', () => {
            start(online())
            for (let index = 1; index <= 105; index++) {
                send(online({ lastResult: result(`r${index}`) }))
            }
            expect(facade.activity()).toHaveLength(100)
            expect(facade.activity()[0].requestId).toBe('r6')
            expect(facade.activity().at(-1)?.requestId).toBe('r105')
        })

    })

    describe('the setup', () => {

        const WAFER_SETUP = { wafer: { id: 24, orientation: 'West', loadId: 700 }, probeCard: null }

        beforeEach(() => {
            agentApi.setLoadedWafer.mockImplementation(() => {
                calls.push('setLoadedWafer')
                return of({ setup: WAFER_SETUP, alignment: null })
            })
            agentApi.setInstalledProbeCard.mockImplementation(() => {
                calls.push('setInstalledProbeCard')
                return of({ setup: { wafer: null, probeCard: { id: 3, orientation: null } } })
            })
        })

        it('records a wafer: takes control first, sends the body, and has the list page read the machines again', async () => {
            start()
            calls = []
            expect(await facade.recordSetup('wafer', { id: 24, orientation: 'West' })).toEqual({ ok: true, value: null })
            expect(calls).toEqual(['openSession', 'setLoadedWafer'])
            expect(agentApi.setLoadedWafer).toHaveBeenCalledWith('CERN WP', { waferId: 24, orientation: 'West' })
            expect(store.dispatch).toHaveBeenCalledWith(EpicWpMachinesActions.fetchAllRequestAction({ force: true }))
        })

        it('records as unloaded and as removed with my session: no control taken', async () => {
            start(online({ session: MINE }))
            calls = []
            await facade.recordSetup('wafer', { id: null, orientation: null })
            await facade.recordSetup('probeCard', { id: null, orientation: null })
            expect(calls).toEqual(['setLoadedWafer', 'setInstalledProbeCard'])
            expect(agentApi.setLoadedWafer).toHaveBeenCalledWith('CERN WP', { waferId: null, orientation: null })
            expect(agentApi.setInstalledProbeCard).toHaveBeenCalledWith('CERN WP', { probeCardId: null, orientation: null })
        })

        it('an error of the agent is returned for the dialog, with no toast and no read of the list', async () => {
            start(online({ session: MINE }))
            const busy = httpError(409, 'ShowStatus is running since 10:00: wait for it to end')
            agentApi.setLoadedWafer.mockReturnValue(throwError(() => busy))
            expect(await facade.recordSetup('wafer', { id: 24, orientation: 'West' }))
                .toEqual({ ok: false, message: 'ShowStatus is running since 10:00: wait for it to end' })
            expect(notifications.error).not.toHaveBeenCalled()
            expect(store.dispatch).not.toHaveBeenCalled()
        })

        it('with another user\'s session: stops with that reason and sends nothing', async () => {
            start(online({ session: OTHERS }))
            calls = []
            expect(await facade.recordSetup('probeCard', { id: 3, orientation: null }))
                .toEqual({ ok: false, message: 'Held by Mock Operator' })
            expect(calls).toEqual([])
        })

        it('with a session of my own process (#459): stops with that reason and sends nothing', async () => {
            start(online({ session: MY_PROCESS }))
            calls = []
            expect(await facade.recordSetup('wafer', { id: 24, orientation: 'West' }))
                .toEqual({ ok: false, message: 'Held by your process Measurement 1' })
            expect(facade.whySetupCannotRun('wafer')).toBe('Held by your process Measurement 1')
            expect(calls).toEqual([])
        })

        it('says why it cannot record: no user (the probe card needs User since #464), another user, a command that runs', () => {
            start()
            expect(facade.whySetupCannotRun('wafer')).toBeNull()
            expect(facade.whySetupCannotRun('probeCard')).toBeNull()
            user$.next(null)
            expect(facade.whySetupCannotRun('probeCard')).toBe('Needs the role User')
            user$.next(EXPERT)
            expect(facade.whySetupCannotRun('probeCard')).toBeNull()
            send(online({ session: OTHERS }))
            expect(facade.whySetupCannotRun('wafer')).toBe('Held by Mock Operator')
            const operation = { requestId: 'x', command: 'RunPTPA', userId: EXPERT.id, startedAt: T0, progress: null }
            send(online({ operation }))
            expect(facade.whySetupCannotRun('wafer')).toBe('RunPTPA is running')
        })

    })

    describe('the notice of a session that ended without me', () => {

        it('says once that another user took over', () => {
            start(online({ session: MINE }))
            send(online({ session: OTHERS }))
            expect(facade.sessionNotice()).toBe('Mock Operator took over the machine')
            expect(notifications.warning).toHaveBeenCalledWith('Mock Operator took over the machine', 'CERN WP')

            send(online({ session: OTHERS }))
            expect(notifications.warning).toHaveBeenCalledTimes(1)
            facade.dismissSessionNotice()
            expect(facade.sessionNotice()).toBeNull()
        })

        it('says that the agent restarted and my session ended', () => {
            const before = online({ session: MINE })
            start(before)
            send({ ...before, online: false })
            send(online({ agent: { ...before.state!.agent, startedAt: '2026-12-01T11:00:00.000Z' } }))
            expect(facade.sessionNotice()).toBe('The agent restarted: your session ended')
        })

        it('says once that a process of my own user took over (#459)', () => {
            start(online({ session: MINE }))
            send(online({ session: MY_PROCESS }))
            expect(facade.sessionNotice()).toBe('Your process Measurement 1 took over the machine')
            expect(notifications.warning).toHaveBeenCalledWith('Your process Measurement 1 took over the machine', 'CERN WP')
        })

        it('says nothing when I release the machine', () => {
            start(online({ session: MINE }))
            send(online())
            expect(facade.sessionNotice()).toBeNull()
            expect(notifications.warning).not.toHaveBeenCalled()
        })

    })

    describe('the command list', () => {

        it('is read again when the tool was started again', () => {
            const first = online()
            start(first)
            send(online())
            expect(agentApi.fetchCommands).toHaveBeenCalledTimes(1)
            send(online({ tool: { ...first.state!.tool, startedAt: '2026-12-01T10:05:00.000Z', restarts: 1 } }))
            expect(agentApi.fetchCommands).toHaveBeenCalledTimes(2)
        })

        it('while it cannot be read: says so, and tries again with the next state', () => {
            agentApi.fetchCommands.mockReturnValue(throwError(() => httpError(503, 'The WP agent of CERN WP does not answer')))
            const first = online()
            start(first)
            expect(facade.commands()).toBeNull()
            expect(facade.commandsError()).toBe('The WP agent of CERN WP does not answer')
            expect(facade.whyCannotRun('ShowStatus'))
                .toBe('The command list of the agent could not be read: the page tries again with the next state')
            const callsBefore = agentApi.fetchCommands.mock.calls.length

            send({ ...first })
            expect(agentApi.fetchCommands).toHaveBeenCalledTimes(callsBefore)

            agentApi.fetchCommands.mockReturnValue(of(COMMANDS))
            send(online())
            expect(agentApi.fetchCommands).toHaveBeenCalledTimes(callsBefore + 1)
            expect(facade.commands()).toBe(COMMANDS)
            expect(facade.commandsError()).toBeNull()
            expect(facade.whyCannotRun('ShowStatus')).toBe('Needs the role Expert')
            user$.next(EXPERT)
            expect(facade.whyCannotRun('ShowStatus')).toBeNull()
        })

    })

})
