import { HttpErrorResponse, HttpStatusCode } from '@angular/common/http'
import {
    BehaviorSubject,
    catchError,
    EMPTY,
    forkJoin,
    ignoreElements,
    interval,
    map,
    merge,
    Observable,
    of,
    ReplaySubject,
    share,
    take,
    tap,
    throwError,
} from 'rxjs'
import {
    EPIC_WP_AGENT_REPLY_CODE,
    SvtAuthUser,
    SvtUserRole,
    EpicWpAgentCommand,
    EpicWpAgentCommandList,
    EpicWpAgentExecuteCommandRequest,
    EpicWpAgentExecuteCommandResponse,
    EpicWpAgentFunction,
    EpicWpAgentFunctionProject,
    epicWpAgentFunctionRule,
    EpicWpAgentFunctionRequestOf,
    EpicWpAgentFunctionResponse,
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
    EpicWpProject,
    isSvtUserRoleAtLeast,
} from 'svt-ts-types'

import { getMockEpicWpProjectsList } from '../../wp'

import { EpicWpAgentMock } from './epic-wp-agent.mock.models'

import Mock = EpicWpAgentMock


/** The keys of every message of a user. */
const USER_KEYS = [EpicWpAgentRequirement.User, EpicWpAgentRequirement.Role]


/**
 * The tool command that each function sends, as in the agent (`SVT_WP_AGENT_NEXT_FUNCTION_TOOL_COMMANDS`). `Initialize`
 * and `Disconnect` are not in the command list (#464): `apply` knows them for `Connect` and `Disconnect` only.
 */
const FUNCTION_TOOL_COMMANDS: Readonly<Record<EpicWpAgentFunction, string>> = {
    [EpicWpAgentFunction.Connect]: 'Initialize',
    [EpicWpAgentFunction.Disconnect]: 'Disconnect',
    [EpicWpAgentFunction.MoveChuckToSeparation]: 'MoveChuckSeparation',
    [EpicWpAgentFunction.MoveChuckToOffAxis]: 'MoveChuckOffAxis',
    [EpicWpAgentFunction.MoveChuckToSafePosition]: 'MoveChuckSafePosition',
    [EpicWpAgentFunction.AlignLoadedWafer]: 'InitProbing',
    [EpicWpAgentFunction.MoveChuckToProbingArea]: 'MoveChuckWide',
    [EpicWpAgentFunction.MoveToDie]: 'MoveChuckRowColumn',
    [EpicWpAgentFunction.Contact]: 'MoveChuckContact',
}

/**
 * What the mock agent reads of the "DB" for `AlignLoadedWafer`: the WP projects, and the wafer type of a wafer. The
 * mode with no backend gives the mock clients of the projects and the wafers, so that a project corrected on the
 * projects page counts at once.
 */
export type EpicWpAgentMockDb = {
    projects(): Observable<EpicWpProject[]>
    /** The wafer type of a wafer of the "DB", or `null` when it has no such wafer. */
    waferTypeIdOf(waferId: number): Observable<number | null>
}

/** The "DB" of a mock agent with no clients (the specs): the made-up projects of the mock, and the wafer type 1 for every wafer. */
export const EPIC_WP_AGENT_MOCK_DB: EpicWpAgentMockDb = {
    projects: () => of(getMockEpicWpProjectsList()),
    waferTypeIdOf: () => of(1),
}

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
 * and taken over, the functions `Connect` and `Disconnect` that flip the connection, the setup (a new wafer resets the
 * alignment), the commands of `EpicWpAgentMock.getCommands()` (each of the tool needs at least `Expert`, #464):
 * `OpenProject` opens a project, `InitProbing` records an alignment, a move to a die needs one, `RunPTPA` and
 * `InitProbing` take five seconds with a progress, `_Wait` answers `202`. It checks what the agent checks, in its order,
 * with the texts of the agent's mock, and the parameters as the tool does. A command runs to its end even when the page
 * that sent it is left. The nine functions (#462) follow the table of the functions and the rules of the agent: the
 * keys, the checks, the read of the open project before a move (none after `Connect` and after `_CloseProject`),
 * `AlignLoadedWafer` with the WP projects of the "DB" (`202` after 2 s, then 7 or 9 steps).
 */
export class EpicWpAgentMockAgent {

    /** The state now, then every change and every 5 s while somebody listens. */
    readonly states$: Observable<EpicWpAgentMachineState>

    protected readonly state$: BehaviorSubject<EpicWpAgentState>
    protected nextSessionId = 1
    protected nextLoadId = 1

    constructor(
        protected readonly machine: EpicWpAgentMockMachine,
        setup: 'free' | 'heldByOther' = 'free',
        protected readonly db: EpicWpAgentMockDb = EPIC_WP_AGENT_MOCK_DB,
    ) {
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

    /**
     * `POST commands`: a command that is not in the list is `404 Unknown command: <name>` (also `Initialize` and
     * `Disconnect`, #464); then the agent's checks, then the command takes its time (with a progress when it is long) and ends
     * with a `lastResult`. A refusal of the tool (a wrong parameter, a die that is not on the map, contact outside the
     * probing area) ends it at once with the tool's code and text, as the agent passes them on. `_Wait` answers `202` after 2 s
     * and ends later, as the BFF does after 20 s.
     */
    execute(user: SvtAuthUser | null, request: EpicWpAgentExecuteCommandRequest): Observable<EpicWpAgentExecuteCommandResponse> {
        const command = Mock.getCommands().find((item) => item.name === request.command)
        if (!command) {
            return throwError(() => Mock.httpError(HttpStatusCode.NotFound, Mock.TEXT.unknownCommand(request.command)))
        }
        const refusal = this.check(user, command.name, command.level, command.requires)
        if (refusal) {
            return throwError(() => refusal)
        }
        const params = request.params ?? {}
        const requestId = request.requestId ?? `mock-${Date.now()}`
        const startedAt = new Date().toISOString()
        // `RestartTool` holds no slot and sets no `operation`, as in the agent.
        const holdsSlot = command.requires.includes(EpicWpAgentRequirement.Idle)
        if (holdsSlot) {
            this.update({ operation: { requestId, command: command.name, userId: user!.id, startedAt, progress: null } })
        }
        const done$ = new ReplaySubject<EpicWpAgentExecuteCommandResponse>(1)
        const finish = () => {
            const finishedAt = new Date().toISOString()
            const failure = this.toolRefusal(command, params)
            const outcome = failure ?? { code: 0, message: this.apply(command.name, params, user!.id) }
            this.update({
                ...(holdsSlot ? { operation: null } : {}),
                lastResult: {
                    requestId,
                    command: command.name,
                    userId: user!.id,
                    status: failure ? this.statusOf(failure.code) : EpicWpAgentReplyStatus.Success,
                    code: outcome.code,
                    message: outcome.message,
                    warnings: [],
                    finishedAt,
                },
            })
            if (failure) {
                done$.error(Mock.httpError(failure.code, failure.message))
                return
            }
            done$.next({ requestId, pending: false, command: command.name, result: { message: outcome.message }, warnings: [] })
            done$.complete()
        }
        if (this.toolRefusal(command, params)) {
            // The tool checks the parameters and the contact before it does anything: its refusal comes at once.
            setTimeout(finish, Mock.COMMAND_MS)
            return done$.asObservable()
        }
        if (command.name === Mock.PENDING_COMMAND) {
            const seconds = typeof params['seconds'] === 'number' ? params['seconds'] : 10
            setTimeout(() => done$.next({ requestId, pending: true }), Mock.PENDING_AFTER_MS)
            this.runSteps(Math.max(1, Math.round(seconds)), finish)
            return done$.pipe(take(1))
        }
        if (command.long) {
            this.runSteps(Mock.LONG_COMMAND_STEPS, finish)
        }
        else {
            setTimeout(finish, Mock.COMMAND_MS)
        }
        return done$.asObservable()
    }

    /**
     * A function (#462, `POST .../functions/<route>`), as the agent runs it: its keys (`400`), then the checks of its row
     * of the table in their order; the operation with the name of the function; then for a move with an open project the
     * read of the machine (`after: ShowStatus`) and its refusals (`409` with no project open, or another one than the
     * project of the alignment); `MoveToDie` the tool's check of the project instead. `AlignLoadedWafer` reads the project
     * and the wafer of the "DB", refuses by the agent's rule, else answers `202` after 2 s and runs `InitProbing` in 7 or 9
     * steps. A refusal after the checks ends the operation with a `lastResult`, as in the agent.
     */
    runFunction<TFunction extends EpicWpAgentFunction>(
        user: SvtAuthUser | null,
        fn: TFunction,
        request: EpicWpAgentFunctionRequestOf<TFunction>,
    ): Observable<EpicWpAgentFunctionResponse> {
        const rule = epicWpAgentFunctionRule(fn)
        if (!rule) {
            return throwError(() => Mock.httpError(HttpStatusCode.NotFound, Mock.TEXT.unknownCommand(fn)))
        }
        const data = request as Record<string, unknown>
        const invalid = Mock.functionParamsRefusal(rule, data)
        if (invalid) {
            return throwError(() => Mock.httpError(HttpStatusCode.BadRequest, invalid))
        }
        const refusal = this.check(user, fn, rule.level, [...rule.requires])
        if (refusal) {
            return throwError(() => refusal)
        }
        const userId = user!.id
        const requestId = request.requestId ?? `mock-${Date.now()}`
        this.update({ operation: { requestId, command: fn, userId, startedAt: new Date().toISOString(), progress: null } })
        const done$ = new ReplaySubject<EpicWpAgentFunctionResponse>(1)
        const end = (outcome: { code: number; message: string }) => {
            this.update({
                operation: null,
                lastResult: {
                    requestId,
                    command: fn,
                    userId,
                    status: outcome.code === 0 ? EpicWpAgentReplyStatus.Success : this.statusOf(outcome.code),
                    code: outcome.code,
                    message: outcome.message,
                    warnings: [],
                    finishedAt: new Date().toISOString(),
                },
            })
            if (outcome.code !== 0) {
                done$.error(Mock.httpError(outcome.code, outcome.message))
                return
            }
            done$.next({ requestId, pending: false, result: { message: outcome.message }, warnings: [] })
            done$.complete()
        }
        if (fn === EpicWpAgentFunction.AlignLoadedWafer) {
            this.align(data['wpProjectId'] as number, userId, requestId, done$, end)
            return done$.pipe(take(1))
        }
        setTimeout(() => end(this.runMove(fn, rule.openProject, data, userId)), Mock.COMMAND_MS)
        return done$.asObservable()
    }

    /**
     * `OpenSession`, or `TakeOverSession` with `takeOver` (#459): the sender's manual session is returned to a `Manual`
     * request as it is; the sender's session in any other case is 423 for `OpenSession` and a new session for
     * `TakeOverSession` (role `User`); another user's is 423, or taken over with the role `Expert`.
     */
    openSession(user: SvtAuthUser | null, request: EpicWpAgentOpenSessionRequest): Observable<EpicWpAgentSessionResponse> {
        const type = request.takeOver ? 'TakeOverSession' : 'OpenSession'
        const session = this.state.session
        const own = !!session && session.userId === user?.id
        const level = request.takeOver && session && !own ? SvtUserRole.Expert : SvtUserRole.User
        const keys = request.takeOver ? [EpicWpAgentRequirement.Idle] : []
        const refusal = this.check(user, type, level, [...USER_KEYS, ...keys])
        if (refusal) {
            return throwError(() => refusal)
        }
        const process = request.process?.trim() || Mock.MANUAL_PROCESS
        if (session && own && session.process === Mock.MANUAL_PROCESS && process === Mock.MANUAL_PROCESS) {
            return of({ session })
        }
        if (session && !request.takeOver) {
            const text = (own ? Mock.TEXT.ownSessionHeld : Mock.TEXT.heldBy)(this.holderName(session), session.process, session.openedAt)
            return throwError(() => Mock.httpError(HttpStatusCode.Locked, text))
        }
        const opened: EpicWpAgentStateSession = {
            id: this.nextSessionId++,
            userId: user!.id,
            userName: user!.name,
            process,
            openedAt: new Date().toISOString(),
        }
        this.update({ session: opened })
        return of({ session: opened })
    }

    closeSession(user: SvtAuthUser | null): Observable<EpicWpAgentSessionResponse> {
        const refusal = this.check(user, 'CloseSession', SvtUserRole.User, USER_KEYS)
        if (refusal) {
            return throwError(() => refusal)
        }
        const session = this.state.session
        if (!session) {
            return throwError(() => Mock.httpError(HttpStatusCode.Conflict, Mock.TEXT.noSessionOpen))
        }
        const notMine = this.sessionRefusal('CloseSession', session, user!)
        if (notMine) {
            return throwError(() => notMine)
        }
        const busy = this.check(user, 'CloseSession', SvtUserRole.User, [EpicWpAgentRequirement.Idle])
        if (busy) {
            return throwError(() => busy)
        }
        this.update({ session: null })
        return of({ session })
    }

    setLoadedWafer(user: SvtAuthUser | null, request: EpicWpAgentSetLoadedWaferRequest): Observable<EpicWpAgentSetLoadedWaferResponse> {
        if (!Mock.hasOrientationKey(request)) {
            return throwError(() => Mock.httpError(HttpStatusCode.BadRequest, Mock.TEXT.badOrientation))
        }
        if (request.waferId !== null && !request.orientation?.trim()) {
            return throwError(() => Mock.httpError(HttpStatusCode.BadRequest, Mock.TEXT.orientationRequired))
        }
        const keys = [...USER_KEYS, EpicWpAgentRequirement.Session, EpicWpAgentRequirement.Idle]
        const refusal = this.check(user, 'SetLoadedWafer', SvtUserRole.User, keys)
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
        user: SvtAuthUser | null,
        request: EpicWpAgentSetInstalledProbeCardRequest,
    ): Observable<EpicWpAgentSetInstalledProbeCardResponse> {
        if (!Mock.hasOrientationKey(request)) {
            return throwError(() => Mock.httpError(HttpStatusCode.BadRequest, Mock.TEXT.badOrientation))
        }
        const keys = [...USER_KEYS, EpicWpAgentRequirement.Session, EpicWpAgentRequirement.Idle]
        const refusal = this.check(user, 'SetInstalledProbeCard', SvtUserRole.User, keys)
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
        user: SvtAuthUser | null,
        what: string,
        level: SvtUserRole,
        requires: EpicWpAgentRequirement[],
    ): HttpErrorResponse | null {
        const state = this.state
        if (!user) {
            return Mock.httpError(HttpStatusCode.Unauthorized, Mock.TEXT.notLoggedIn)
        }
        if (requires.includes(EpicWpAgentRequirement.Role) && !isSvtUserRoleAtLeast(user.role, level)) {
            return Mock.httpError(HttpStatusCode.Forbidden, Mock.TEXT.needsRole(what, level, user.id, user.role))
        }
        if (requires.includes(EpicWpAgentRequirement.Session)) {
            const notMine = this.sessionRefusal(what, state.session, user)
            if (notMine) {
                return notMine
            }
        }
        if (requires.includes(EpicWpAgentRequirement.Idle) && state.operation) {
            return Mock.httpError(HttpStatusCode.Conflict, Mock.TEXT.running(state.operation.command, state.operation.startedAt))
        }
        if (requires.includes(EpicWpAgentRequirement.Connected) && !state.connection.connected) {
            return Mock.httpError(HttpStatusCode.ServiceUnavailable, Mock.TEXT.notConnected)
        }
        if (requires.includes(EpicWpAgentRequirement.WaferLoaded) && !state.setup?.wafer?.loadId) {
            return Mock.httpError(HttpStatusCode.Conflict, Mock.TEXT.noWafer(this.machine.name))
        }
        if (requires.includes(EpicWpAgentRequirement.Aligned) && !state.alignment) {
            return Mock.httpError(HttpStatusCode.Conflict, Mock.TEXT.notAligned)
        }
        return null
    }

    /** What the tool refuses after the agent's checks: its parameters, a die that is not on the map, contact outside the probing area. */
    protected toolRefusal(command: EpicWpAgentCommand, params: Record<string, unknown>): { code: number; message: string } | null {
        const invalid = Mock.checkParams(command, params)
        if (invalid) {
            return { code: HttpStatusCode.BadRequest, message: invalid }
        }
        if (command.name === 'MoveChuckRowColumn') {
            const col = params['col'] as number
            const row = params['row'] as number
            const range = Mock.DIE_RANGE
            if (col < range.colMin || col > range.colMax || row < range.rowMin || row > range.rowMax) {
                return { code: HttpStatusCode.InternalServerError, message: Mock.TEXT.dieNotOnMap(command.name, col, row) }
            }
        }
        const area = this.state.facts?.currentWorkingArea ?? null
        if (command.name === 'MoveChuckContact' && area !== 'Probing') {
            return { code: HttpStatusCode.Conflict, message: Mock.TEXT.contactOutsideProbingArea(area ?? '-') }
        }
        return null
    }

    /**
     * A function that is not `AlignLoadedWafer`, once its operation is set: the read of the open project when it needs
     * one (not for `MoveToDie`: the tool checks the project it is sent), the tool's own refusals, then the move. Its code
     * (`0`) and text.
     */
    protected runMove(
        fn: EpicWpAgentFunction,
        openProject: EpicWpAgentFunctionProject | null,
        data: Record<string, unknown>,
        userId: number,
    ): { code: number; message: string } {
        const command = FUNCTION_TOOL_COMMANDS[fn]
        if (openProject !== null && fn !== EpicWpAgentFunction.MoveToDie) {
            const facts = this.state.facts
            if (facts) {
                this.update({ facts: { ...facts, readAt: new Date().toISOString(), after: 'ShowStatus' } })
            }
            const aligned = openProject === EpicWpAgentFunctionProject.Alignment ? this.state.alignment?.projectName ?? '' : null
            const refusal = Mock.openProjectRefusal(facts, aligned)
            if (refusal) {
                return refusal
            }
        }
        const params: Record<string, unknown> = fn === EpicWpAgentFunction.Connect
            ? { force: data['force'] === true }
            : Object.fromEntries(Object.entries(data).filter(([key]) => key !== 'requestId'))
        if (fn === EpicWpAgentFunction.MoveToDie) {
            if (typeof data['label'] === 'string') {
                return { code: HttpStatusCode.BadRequest, message: Mock.TEXT.noDieMaps(data['label']) }
            }
            const project = this.state.alignment?.projectName ?? ''
            const open = this.state.facts?.projectName ?? ''
            if (!Mock.isSameProject(open, project)) {
                return { code: HttpStatusCode.Conflict, message: Mock.TEXT.notTheOpenProject(project, open) }
            }
        }
        const entry = Mock.getCommands().find((item) => item.name === command)
        const failure = entry ? this.toolRefusal(entry, params) : null
        if (failure) {
            return failure
        }
        return { code: 0, message: this.apply(command, params, userId, fn) }
    }

    /**
     * `AlignLoadedWafer` once its operation is set: the project and the wafer type of the loaded wafer from the "DB", the
     * fit by the agent's rule (a refusal ends the operation), else `202` after 2 s and `InitProbing` in its steps.
     */
    protected align(
        wpProjectId: number,
        userId: number,
        requestId: string,
        done$: ReplaySubject<EpicWpAgentFunctionResponse>,
        end: (outcome: { code: number; message: string }) => void,
    ): void {
        const loaded = this.state.setup?.wafer
        if (!loaded) {
            end({ code: HttpStatusCode.Conflict, message: Mock.TEXT.noWafer(this.machine.name) })
            return
        }
        // A read that fails is the agent's 503 (`The DB agent does not answer: <reason>`), not a project that is not there.
        forkJoin({
            projects: this.db.projects(),
            waferTypeId: this.db.waferTypeIdOf(loaded.id),
        }).pipe(
            catchError((error: unknown) => {
                const reason = error instanceof Error ? error.message : String(error)
                end({ code: HttpStatusCode.ServiceUnavailable, message: Mock.TEXT.dbDoesNotAnswer(reason) })
                return EMPTY
            }),
        ).subscribe(({ projects, waferTypeId }) => {
            const fit = Mock.alignmentOf({
                wpProjectId,
                project: projects.find((project) => project.id === wpProjectId) ?? null,
                waferTypeId,
                machine: { id: this.machine.id, name: this.machine.name },
                loaded: { id: loaded.id, orientation: loaded.orientation },
            })
            if (fit.ok === false) {
                end(fit)
                return
            }
            setTimeout(() => done$.next({ requestId, pending: true }), Mock.PENDING_AFTER_MS)
            this.runSteps(fit.steps, () => end({
                code: 0,
                message: this.apply('InitProbing', fit.params, userId, EpicWpAgentFunction.AlignLoadedWafer),
            }))
        })
    }

    protected statusOf(code: number): EpicWpAgentReplyStatus {
        const found = Object.entries(EPIC_WP_AGENT_REPLY_CODE).find(([, value]) => value === code)
        return (found?.[0] as EpicWpAgentReplyStatus | undefined) ?? EpicWpAgentReplyStatus.UnexpectedError
    }

    /** `steps` steps of a second, each with a progress, then `done`. */
    protected runSteps(steps: number, done: () => void): void {
        let step = 0
        const timer = setInterval(() => {
            step += 1
            if (step > steps) {
                clearInterval(timer)
                done()
                return
            }
            const operation = this.state.operation
            if (operation) {
                this.update({ operation: { ...operation, progress: { step, of: steps, what: `Step ${step}` } } })
            }
        }, Mock.STEP_MS)
    }

    /**
     * The check `session` for a manual request (the page sends no `sessionId`, #459): 423 with no session, in another
     * user's session, and in an exclusive session (any other process than `Manual`) of the sender's own user.
     */
    protected sessionRefusal(what: string, session: EpicWpAgentStateSession | null, user: SvtAuthUser): HttpErrorResponse | null {
        if (!session) {
            return Mock.httpError(HttpStatusCode.Locked, Mock.TEXT.needsSession(what))
        }
        if (session.userId !== user.id) {
            return this.heldByError(session)
        }
        if (session.process !== Mock.MANUAL_PROCESS) {
            const text = Mock.TEXT.needsSessionId(this.holderName(session), session.process, session.openedAt)
            return Mock.httpError(HttpStatusCode.Locked, text)
        }
        return null
    }

    protected holderName(session: EpicWpAgentStateSession): string {
        return session.userName ?? `user ${session.userId}`
    }

    protected heldByError(session: EpicWpAgentStateSession): HttpErrorResponse {
        return Mock.httpError(HttpStatusCode.Locked, Mock.TEXT.heldBy(this.holderName(session), session.process, session.openedAt))
    }

    /**
     * What a command does to the simulated machine; its text for `lastResult`. `Initialize` and `Disconnect` are the
     * functions `Connect` and `Disconnect` (no command of the list has their names, #464).
     */
    protected apply(command: EpicWpAgentCommand['name'], params: Record<string, unknown>, userId: number, after = command): string {
        const now = new Date().toISOString()
        const { connection, facts, setup } = this.state
        const { address, port } = this.machine
        const read = (change: Partial<EpicWpAgentStateFacts> = {}): void => this.update({
            facts: { ...(facts ?? Mock.initialFacts(now, after)), readAt: now, after, ...change },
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
                    // The machine keeps its open project while connections come and go, as a prober does.
                    facts: { ...Mock.initialFacts(now, after), projectName: facts?.projectName ?? '' },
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
                read({ x: 0, y: 0, currentWorkingArea: 'Probing', cameraMountPoint: 'Scope' })
                return 'Moved the chuck to the probing area'
            case 'MoveChuckOffAxis':
                read({ currentWorkingArea: 'OffAxis', cameraMountPoint: 'OffAxisCamera' })
                return 'Probe station is in off-axis position'
            case 'MoveChuckSafePosition':
                read({
                    x: 0,
                    y: 0,
                    z: 0,
                    chuckZPositionState: 'In Default',
                    currentWorkingArea: 'OffAxis',
                    cameraMountPoint: 'OffAxisCamera',
                })
                return 'Probe station is in safe position'
            case 'OpenProject': {
                const projectName = String(params['projectName'])
                read({ projectName })
                return `Opened the project ${projectName}`
            }
            case Mock.CLOSE_PROJECT_COMMAND:
                if (facts) {
                    read({ projectName: '' })
                }
                return 'The project was closed on the machine'
            case 'MoveChuckContact':
                read({ chuckZPositionState: 'In Contact' })
                return 'Moved the chuck to contact'
            case 'InitProbing': {
                const col = typeof params['align_die_col'] === 'number' ? params['align_die_col'] : -1
                const row = typeof params['align_die_row'] === 'number' ? params['align_die_row'] : 1
                const projectName = String(params['projectName'])
                read({
                    chuckZPositionState: 'In Separation',
                    currentWorkingArea: 'OffAxis',
                    cameraMountPoint: 'OffAxisCamera',
                    projectName,
                    waferMapDiePosition: { colIndex: col, rowIndex: row },
                })
                const loadId = setup?.wafer?.loadId
                if (loadId) {
                    this.update({
                        alignment: {
                            loadId,
                            alignedAt: now,
                            projectName,
                            alignmentProject: String(params['alignmentProject']),
                            die: { col, row },
                            userId,
                        },
                    })
                }
                return `Probing prepared: wafer aligned using die at Col ${col}, Row ${row}`
            }
            case 'MoveChuckRowColumn': {
                const col = params['col'] as number
                const row = params['row'] as number
                read({
                    currentWorkingArea: 'OffAxis',
                    cameraMountPoint: 'OffAxisCamera',
                    x: col * 3000,
                    y: row * 2500,
                    waferMapDiePosition: { colIndex: col, rowIndex: row },
                })
                return `Moved to die col=${col}, row=${row}`
            }
            case 'MoveChuckXY':
                read({ x: Number(params['x']), y: Number(params['y']) })
                return `Moved the chuck to x=${String(params['x'])}, y=${String(params['y'])} (${String(params['position'])})`
            case 'MoveChuckZ':
                read({ z: Number(params['z']), chuckZPositionState: 'In Default' })
                return `Moved the chuck to z=${String(params['z'])}`
            case 'SetPTPA':
                read()
                return `PTPA ${params['enable'] ? 'on' : 'off'}`
            case 'Echo':
                return `Echo: ${JSON.stringify(params)}`
            case 'RestartTool':
                this.update({
                    tool: { ...this.state.tool, startedAt: now, restarts: this.state.tool.restarts + 1 },
                    connection: { ...connection, connected: false, address: null, port: null, since: null },
                })
                return 'The tool was restarted'
            case Mock.PENDING_COMMAND:
                return 'Waited'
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
