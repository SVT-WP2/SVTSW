import { HttpErrorResponse, HttpStatusCode } from '@angular/common/http'
import {
    BehaviorSubject,
    ignoreElements,
    interval,
    map,
    merge,
    Observable,
    of,
    ReplaySubject,
    share,
    tap,
    throwError,
} from 'rxjs'
import {
    EpicAuthUser,
    EpicUserRole,
    EpicWpAgentCommand,
    EpicWpAgentCommandList,
    EpicWpAgentExecuteCommandDone,
    EpicWpAgentExecuteCommandRequest,
    EpicWpAgentMachineState,
    EpicWpAgentOpenSessionRequest,
    EpicWpAgentReplyStatus,
    EpicWpAgentRequirement,
    EpicWpAgentSessionResponse,
    EpicWpAgentSetInstalledProbeCardRequest,
    EpicWpAgentSetInstalledProbeCardResponse,
    EpicWpAgentSetLoadedWaferRequest,
    EpicWpAgentSetLoadedWaferResponse,
    EpicWpAgentState,
    EpicWpAgentStateFacts,
    EpicWpAgentStateSession,
    isEpicUserRoleAtLeast,
} from 'svt-ts-types'

import { EpicWpAgentMock } from './epic-wp-agent.mock.models'

import Mock = EpicWpAgentMock


/** The keys of every message of a user. */
const USER_KEYS = [EpicWpAgentRequirement.User, EpicWpAgentRequirement.Role]


/** What the mock agent needs of a machine record. */
export type EpicWpAgentMockMachine = {
    id: number
    name: string
    address: string
    port: number
}

/**
 * The small WP agent of one machine in the mock mode, in memory: a state that changes (an event every 5 s, the facts
 * read again every 5 s while a session holds the machine and it is connected), a session that can be taken, released
 * and taken over, `Initialize` and `Disconnect` that flip the connection, a few commands, and `RunPTPA`, which takes
 * five seconds with a progress. It checks what the agent checks, in its order, with the texts of the agent's mock. A
 * command runs to its end even when the page that sent it is left.
 */
export class EpicWpAgentMockAgent {

    /** The state now, then every change and every 5 s while somebody listens. */
    readonly states$: Observable<EpicWpAgentMachineState>

    protected readonly state$: BehaviorSubject<EpicWpAgentState>
    protected nextSessionId = 1
    protected nextLoadId = 1

    constructor(protected readonly machine: EpicWpAgentMockMachine, setup: 'free' | 'heldByOther' = 'free') {
        const state = Mock.newState({
            wpMachineName: machine.name,
            machine: { id: machine.id, address: machine.address, port: machine.port },
        })
        this.state$ = new BehaviorSubject(Mock.withDerived(setup === 'heldByOther' ? this.heldByOther(state) : state))
        const ticks$ = interval(Mock.PERIOD_MS)
            .pipe(
                tap(() => this.tick()),
                ignoreElements(),
                share(),
            )
        this.states$ = merge(
            this.state$.pipe(map((current) => this.machineState(current))),
            ticks$,
        )
    }

    get state(): EpicWpAgentState {
        return this.state$.getValue()
    }

    /** `GET state`: the state now, online. */
    currentMachineState(): EpicWpAgentMachineState {
        return this.machineState(this.state)
    }

    commandList(): EpicWpAgentCommandList {
        return { toolVersion: Mock.TOOL_VERSION, commands: Mock.getCommands() }
    }

    execute(user: EpicAuthUser | null, request: EpicWpAgentExecuteCommandRequest): Observable<EpicWpAgentExecuteCommandDone> {
        const command = Mock.getCommands().find((item) => item.name === request.command)
        if (!command) {
            return throwError(() => Mock.httpError(HttpStatusCode.NotFound, Mock.TEXT.unknownCommand(request.command)))
        }
        const refusal = this.check(user, command.name, command.level, command.requires)
        if (refusal) {
            return throwError(() => refusal)
        }
        const requestId = request.requestId ?? `mock-${Date.now()}`
        const startedAt = new Date().toISOString()
        this.update({ operation: { requestId, command: command.name, userId: user!.id, startedAt, progress: null } })
        const done$ = new ReplaySubject<EpicWpAgentExecuteCommandDone>(1)
        const finish = () => {
            const message = this.apply(command.name, request.params ?? {})
            const finishedAt = new Date().toISOString()
            this.update({
                operation: null,
                lastResult: {
                    requestId,
                    command: command.name,
                    userId: user!.id,
                    status: EpicWpAgentReplyStatus.Success,
                    code: 0,
                    message,
                    warnings: [],
                    finishedAt,
                },
            })
            done$.next({ requestId, pending: false, command: command.name, result: { message }, warnings: [] })
            done$.complete()
        }
        if (command.long) {
            let step = 0
            const timer = setInterval(() => {
                step += 1
                if (step > Mock.LONG_COMMAND_STEPS) {
                    clearInterval(timer)
                    finish()
                    return
                }
                const operation = this.state.operation
                if (operation) {
                    this.update({ operation: { ...operation, progress: { step, of: Mock.LONG_COMMAND_STEPS, what: `Step ${step}` } } })
                }
            }, Mock.STEP_MS)
        }
        else {
            setTimeout(finish, Mock.COMMAND_MS)
        }
        return done$.asObservable()
    }

    openSession(user: EpicAuthUser | null, request: EpicWpAgentOpenSessionRequest): Observable<EpicWpAgentSessionResponse> {
        const type = request.takeOver ? 'TakeOverSession' : 'OpenSession'
        const level = request.takeOver ? EpicUserRole.Expert : EpicUserRole.User
        const keys = request.takeOver ? [EpicWpAgentRequirement.Idle] : []
        const refusal = this.check(user, type, level, [...USER_KEYS, ...keys])
        if (refusal) {
            return throwError(() => refusal)
        }
        const session = this.state.session
        if (session?.userId === user!.id) {
            return of({ session })
        }
        if (session && !request.takeOver) {
            return throwError(() => this.heldByError(session))
        }
        const opened: EpicWpAgentStateSession = {
            id: this.nextSessionId++,
            userId: user!.id,
            userName: user!.name,
            process: request.process?.trim() || 'Manual',
            openedAt: new Date().toISOString(),
        }
        this.update({ session: opened })
        return of({ session: opened })
    }

    closeSession(user: EpicAuthUser | null): Observable<EpicWpAgentSessionResponse> {
        const refusal = this.check(user, 'CloseSession', EpicUserRole.User, USER_KEYS)
        if (refusal) {
            return throwError(() => refusal)
        }
        const session = this.state.session
        if (!session) {
            return throwError(() => Mock.httpError(HttpStatusCode.Conflict, Mock.TEXT.noSessionOpen))
        }
        if (session.userId !== user!.id) {
            return throwError(() => this.heldByError(session))
        }
        const busy = this.check(user, 'CloseSession', EpicUserRole.User, [EpicWpAgentRequirement.Idle])
        if (busy) {
            return throwError(() => busy)
        }
        this.update({ session: null })
        return of({ session })
    }

    setLoadedWafer(user: EpicAuthUser | null, request: EpicWpAgentSetLoadedWaferRequest): Observable<EpicWpAgentSetLoadedWaferResponse> {
        const keys = [...USER_KEYS, EpicWpAgentRequirement.Session, EpicWpAgentRequirement.Idle]
        const refusal = this.check(user, 'SetLoadedWafer', EpicUserRole.User, keys)
        if (refusal) {
            return throwError(() => refusal)
        }
        const wafer = request.waferId === null
            ? null
            : { id: request.waferId, orientation: request.orientation, loadId: this.nextLoadId++ }
        const setup = { probeCard: null, ...this.state.setup, wafer }
        this.update({ setup, alignment: null })
        return of({ setup, alignment: null })
    }

    setInstalledProbeCard(
        user: EpicAuthUser | null,
        request: EpicWpAgentSetInstalledProbeCardRequest,
    ): Observable<EpicWpAgentSetInstalledProbeCardResponse> {
        const keys = [...USER_KEYS, EpicWpAgentRequirement.Session, EpicWpAgentRequirement.Idle]
        const refusal = this.check(user, 'SetInstalledProbeCard', EpicUserRole.Expert, keys)
        if (refusal) {
            return throwError(() => refusal)
        }
        const probeCard = request.probeCardId === null ? null : { id: request.probeCardId, orientation: request.orientation }
        const setup = { wafer: null, ...this.state.setup, probeCard }
        this.update({ setup })
        return of({ setup })
    }

    /** The checks of the agent, in its order, for the keys that this mock knows. */
    protected check(
        user: EpicAuthUser | null,
        what: string,
        level: EpicUserRole,
        requires: EpicWpAgentRequirement[],
    ): HttpErrorResponse | null {
        const state = this.state
        if (!user) {
            return Mock.httpError(HttpStatusCode.Unauthorized, Mock.TEXT.notLoggedIn)
        }
        if (requires.includes(EpicWpAgentRequirement.Role) && !isEpicUserRoleAtLeast(user.role, level)) {
            return Mock.httpError(HttpStatusCode.Forbidden, Mock.TEXT.needsRole(what, level, user.id, user.role))
        }
        if (requires.includes(EpicWpAgentRequirement.Session)) {
            if (!state.session) {
                return Mock.httpError(HttpStatusCode.Locked, Mock.TEXT.needsSession(what))
            }
            if (state.session.userId !== user.id) {
                return this.heldByError(state.session)
            }
        }
        if (requires.includes(EpicWpAgentRequirement.Idle) && state.operation) {
            return Mock.httpError(HttpStatusCode.Conflict, Mock.TEXT.running(state.operation.command, state.operation.startedAt))
        }
        if (requires.includes(EpicWpAgentRequirement.Connected) && !state.connection.connected) {
            return Mock.httpError(HttpStatusCode.ServiceUnavailable, Mock.TEXT.notConnected)
        }
        return null
    }

    protected heldByError(session: EpicWpAgentStateSession): HttpErrorResponse {
        const name = session.userName ?? `user ${session.userId}`
        return Mock.httpError(HttpStatusCode.Locked, Mock.TEXT.heldBy(name, session.process, session.openedAt))
    }

    /** What a command does to the simulated machine; its text for `lastResult`. */
    protected apply(command: EpicWpAgentCommand['name'], params: Record<string, unknown>): string {
        const now = new Date().toISOString()
        const { connection, facts } = this.state
        const { address, port } = this.machine
        const read = (change: Partial<EpicWpAgentStateFacts> = {}): void => this.update({
            facts: { ...(facts ?? Mock.initialFacts(now, command)), readAt: now, after: command, ...change },
        })
        switch (command) {
            case 'Initialize': {
                const keep = connection.connected && !params['force']
                this.update({
                    connection: {
                        connected: true,
                        address,
                        port,
                        since: keep ? connection.since : now,
                        addressChanged: false,
                        lastError: null,
                    },
                    facts: Mock.initialFacts(now, 'Initialize'),
                })
                return keep ? `Already connected to ${address}:${port}` : `Initialized ${address}:${port}`
            }
            case 'Disconnect':
                this.update({ connection: { ...connection, connected: false, address: null, port: null, since: null } })
                return 'Disconnected'
            case 'ShowStatus':
                if (!connection.connected) {
                    return 'Not connected: the facts were not read'
                }
                read()
                return 'The status was read'
            case 'MoveChuckSeparation':
                read({ chuckZPositionState: 'In Separation' })
                return 'Moved the chuck to separation'
            case 'MoveChuckWide':
                read({ x: 0, y: 0, currentWorkingArea: 'Probing' })
                return 'Moved the chuck to the probing area'
            default:
                read()
                return `${command} done`
        }
    }

    /** An event of the period: the facts are read again while a session holds the connected machine and nothing runs. */
    protected tick(): void {
        const { session, connection, operation, facts } = this.state
        if (session && connection.connected && !operation && facts) {
            this.update({ facts: { ...facts, readAt: new Date().toISOString(), after: 'ShowStatus' } })
        }
        else {
            this.update({})
        }
    }

    protected update(change: Partial<EpicWpAgentState>): void {
        const current = this.state
        this.state$.next(Mock.withDerived({ ...current, ...change, seq: current.seq + 1, sentAt: new Date().toISOString() }))
    }

    protected machineState(state: EpicWpAgentState): EpicWpAgentMachineState {
        return { online: true, receivedAt: state.sentAt, state }
    }

    /** `Prague WP` at the start: held by a user of another browser, connected, with a wafer, a probe card and an alignment. */
    protected heldByOther(state: EpicWpAgentState): EpicWpAgentState {
        const hourAgo = new Date(Date.now() - 3600_000).toISOString()
        const loadId = this.nextLoadId++
        return {
            ...state,
            session: { id: this.nextSessionId++, ...Mock.OTHER_USER, process: 'Manual', openedAt: hourAgo },
            connection: {
                connected: true,
                address: this.machine.address,
                port: this.machine.port,
                since: hourAgo,
                addressChanged: false,
                lastError: null,
            },
            setup: { wafer: { id: 1, orientation: 'North', loadId }, probeCard: { id: 1, orientation: 'North' } },
            alignment: {
                loadId,
                alignedAt: hourAgo,
                projectName: 'Mock_project',
                alignmentProject: 'Mock_align',
                die: { col: -1, row: 1 },
                userId: Mock.OTHER_USER.userId,
            },
            facts: { ...Mock.initialFacts(hourAgo, 'InitProbing'), chuckZPositionState: 'In Separation', projectName: 'Mock_project' },
        }
    }

}
