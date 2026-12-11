import { HttpErrorResponse } from '@angular/common/http'
import { computed, inject, Injectable, OnDestroy, Signal, signal } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { Store } from '@ngrx/store'
import {
    EpicWafersApiClient,
    EpicWpAgentApiClient,
    EpicWpAgentEventsClient,
    EpicWpMachinesApiClient,
    EpicWpProbeCardsApiClient,
    toEpicApiErrorMessage,
} from 'epic-ui/api'
import { EpicAuthService } from 'epic-ui/common/auth'
import { EpicNotificationService } from 'epic-ui/common/components'
import { ProcessingStore } from 'epic-ui/utils'
import {
    BehaviorSubject,
    catchError,
    distinctUntilChanged,
    EMPTY,
    exhaustMap,
    firstValueFrom,
    interval,
    map,
    Observable,
    of,
    Subject,
    Subscription,
    switchMap,
    takeUntil,
    tap,
    timer,
} from 'rxjs'
import {
    SvtAuthUser,
    EpicWafer,
    EpicWpAgentCommandList,
    EpicWpAgentExecuteCommandPending,
    EpicWpAgentFunction,
    epicWpAgentFunctionRule,
    EpicWpAgentFunctionRequestOf,
    EpicWpAgentMachineState,
    EpicWpAgentReplyStatus,
    EpicWpAgentRequirement,
    EpicWpAgentState,
    EpicWpAgentStateSession,
    EpicWpMachine,
    EpicWpProbeCard,
} from 'svt-ts-types'

import { EpicWpMachineAgent, EpicWpMachineSetupDialog } from '../models'
import { EpicWpMachinesActions } from '../store'

import Agent = EpicWpMachineAgent


/**
 * The live data of the page of one WP machine (`/wp-machines/details/:wpMachineId`, #436), and the only thing its
 * components talk to (through the page). **Provided by the page, not in root**: one instance per open page, and no
 * NgRx store. When the page is left, the stream and every timer end (`ngOnDestroy`).
 *
 * - `start(wpMachineId)` reads the machine record (`GET /api/wp-machines/:id`), then the state (`GET .../state`), then
 *   opens the stream. While the stream is down, it asks for the state every 2 s; when it is open again, it stops.
 * - The command list is read when the page opens, and again when the tool was started again (`tool.version` or
 *   `tool.startedAt` changed). While it cannot be read, the page says so and tries again with the next state.
 * - A `401` of any call is the interceptor's (the log-in page); while the stream is down, the next `GET state` shows it.
 * - The session calls, `execute` and the setup calls never guess the state: it arrives through the stream.
 * - A failed call is returned to the caller with the text of the BFF (`CallResult`), and shown as a toast (the setup
 *   calls: in their dialog).
 * - `activity` holds the commands of this visit, at most 100: those that this page sent, and the `lastResult` of a
 *   command that another user or another browser sent.
 */
@Injectable()
export class EpicWpMachineAgentFacade implements OnDestroy {

    /** The machine record; `null` until it is read. */
    readonly machine = signal<EpicWpMachine | null>(null)
    /** The read of the record: a loader, then the record or the usual error block. */
    readonly machineProcessing = signal<ProcessingStore.EventProcessingState>(ProcessingStore.getDefaultProcessingState(true))
    /** `{ online, receivedAt, state }` of the BFF, from the stream (or `GET state` while it is down); `null` before the first. */
    readonly agent = signal<EpicWpAgentMachineState | null>(null)
    readonly stream = signal<Agent.StreamStatus>('down')
    /** The stream is down and the page asks for the state every 2 s (from the first ask until the stream is open again). */
    readonly polling = signal(false)
    /** The logged-in user. */
    readonly me: Signal<SvtAuthUser | null>
    /** The command list of the agent (`GET .../commands`); `null` while it was never read. */
    readonly commands = signal<EpicWpAgentCommandList | null>(null)
    /** The text of the last failed read of the command list; `null` after a read that worked. */
    readonly commandsError = signal<string | null>(null)
    readonly commandsLoading = signal(false)
    /** The commands of this visit, oldest first, at most {@link EpicWpMachineAgent.ACTIVITY_LIMIT}. */
    readonly activity = signal<Agent.Activity[]>([])
    /** What the page says once when my session ended without me; `null` when there is nothing to say (or it was dismissed). */
    readonly sessionNotice = signal<string | null>(null)
    /** The loaded wafer of the state, as `GET /api/wafers/:id` gives it; `null` while not read or with no wafer. */
    readonly wafer = signal<EpicWafer | null>(null)
    /** The installed probe card of the state, as `GET /api/wp-probe-cards/:id` gives it. */
    readonly probeCard = signal<EpicWpProbeCard | null>(null)
    /** The time now, every second: the age of the facts. */
    readonly now = signal(Date.now())

    readonly state = computed<EpicWpAgentState | null>(() => this.agent()?.state ?? null)
    readonly online = computed(() => !!this.agent()?.online)
    readonly connected = computed(() => !!this.state()?.connection.connected)
    readonly session = computed<EpicWpAgentStateSession | null>(() => this.state()?.session ?? null)
    /** The page's own session: my user, the process `Manual` (#459). */
    readonly heldByMe = computed(() => Agent.isMySession(this.session(), this.me()))
    /**
     * A session that the page cannot use: another user's, or an exclusive session of a process of my own user (#459). For
     * another user's alone, compare `session.userId`.
     */
    readonly heldByOther = computed(() => !!this.session() && !this.heldByMe())
    readonly canTakeOver = computed(() => Agent.canTakeOver(this.me(), this.session()))
    /** An operation runs (or a session message holds the slot of the agent). */
    readonly busy = computed(() => Agent.isBusy(this.state()))
    /** The last command that this page sent (the header shows it). */
    readonly lastActivity = computed<Agent.Activity | null>(() => this.activity().filter((item) => item.sentHere).at(-1) ?? null)
    /** The commands whose request of this page is on its way, also while it takes control first (their rows are busy). */
    readonly sending = computed(() => Agent.namesInFlight(this.inFlight(), 'command'))
    /** The functions whose request of this page is on its way (#463): their buttons are busy, those of the header too. */
    readonly sendingFunctions = computed(() => Agent.namesInFlight(this.inFlight(), 'function'))

    // DI
    protected readonly machinesApi = inject(EpicWpMachinesApiClient)
    protected readonly agentApi = inject(EpicWpAgentApiClient)
    protected readonly eventsClient = inject(EpicWpAgentEventsClient)
    protected readonly wafersApi = inject(EpicWafersApiClient)
    protected readonly probeCardsApi = inject(EpicWpProbeCardsApiClient)
    protected readonly authService = inject(EpicAuthService)
    protected readonly notifications = inject(EpicNotificationService)
    protected readonly store = inject(Store)

    /**
     * The requests of this page from the click to their answer (`Agent.inFlightKey`): also while it takes control first.
     * A second request of the same command or function meanwhile is not sent (at most once from one intent).
     */
    protected readonly inFlight = signal<ReadonlySet<string>>(new Set())
    protected readonly destroyed$ = new Subject<void>()
    protected readonly streamStatus$ = new BehaviorSubject<Agent.StreamStatus>('down')
    /** The last state document that the page took: the base of the session notice and of the `202` entries. */
    protected lastState: EpicWpAgentState | null = null
    /** The `202` entries, each with the document that the page had when its answer came. */
    protected pendingSince = new Map<string, EpicWpAgentState | null>()
    protected commandsSubscription: Subscription | null = null
    protected waferId: number | null = null
    protected probeCardId: number | null = null
    protected isDestroyed = false

    constructor() {
        this.me = toSignal(this.authService.user$, { initialValue: this.authService.user })
    }

    get machineName(): string | null {
        return this.machine()?.name ?? null
    }

    /** Reads the record, then the state, then opens the stream; the clock of the page starts too. */
    start(wpMachineId: number): void {
        interval(1000)
            .pipe(takeUntil(this.destroyed$))
            .subscribe(() => this.now.set(Date.now()))

        this.machinesApi.fetchOne(wpMachineId)
            .pipe(takeUntil(this.destroyed$))
            .subscribe({
                next: (machine) => {
                    this.machine.set(machine)
                    this.machineProcessing.set(ProcessingStore.getDefaultProcessingState())
                    this.connect(machine.name)
                },
                error: (error: unknown) => {
                    this.machineProcessing.set({
                        processing: false,
                        processingError: new Error(toEpicApiErrorMessage(error, `The WP machine ${wpMachineId} could not be read`)),
                    })
                },
            })
    }

    /** Take control: `OpenSession`. */
    takeControl(): Promise<Agent.CallResult<EpicWpAgentStateSession>> {
        return this.sessionCall((name) => this.agentApi.openSession(name, { process: Agent.SESSION_PROCESS }))
    }

    /** Release: `CloseSession` (the owner only). */
    release(): Promise<Agent.CallResult<EpicWpAgentStateSession>> {
        return this.sessionCall((name) => this.agentApi.closeSession(name))
    }

    /**
     * Take over: `TakeOverSession` with `Manual` (the page asks first, naming the other user, or my process): `Expert` and
     * higher for another user's session, any role for a session of a process of my own user (#459).
     */
    takeOver(): Promise<Agent.CallResult<EpicWpAgentStateSession>> {
        return this.sessionCall((name) => this.agentApi.openSession(name, { process: Agent.SESSION_PROCESS, takeOver: true }))
    }

    /**
     * Sends a command of the list (`POST .../commands`) with a new `requestId`, and keeps it in `activity` (`track`):
     * it takes control first when the command needs a session (`session` in its `requires`) and none is open.
     */
    async execute(command: string, params: Record<string, unknown> = {}): Promise<Agent.CallResult<Agent.Activity>> {
        const entry = this.commands()?.commands.find((item) => item.name === command)
        return this.track(
            'command',
            command,
            !!entry?.requires.includes(EpicWpAgentRequirement.Session),
            (name, requestId) => this.agentApi.executeCommand(name, { command, params, requestId }),
        )
    }

    /**
     * Sends a function of the agent (#463, `POST .../functions/<route>`) with a new `requestId`, and keeps it in
     * `activity` with the name of the function, as `execute` does for a command: it takes control first when no session
     * is open (every function needs one), stops with "Held by …" when the machine is held, and follows a `202` until
     * the `lastResult` with its `requestId`. No retry.
     */
    runFunction<TFunction extends EpicWpAgentFunction>(
        fn: TFunction,
        request: Omit<EpicWpAgentFunctionRequestOf<TFunction>, 'requestId'>,
    ): Promise<Agent.CallResult<Agent.Activity>> {
        const needsSession = !!epicWpAgentFunctionRule(fn)?.requires.includes(EpicWpAgentRequirement.Session)
        return this.track(
            'function',
            fn,
            needsSession,
            (name, requestId) => this.agentApi.runFunction(name, fn, { ...request, requestId } as EpicWpAgentFunctionRequestOf<TFunction>),
        )
    }

    /** Why a function of the agent cannot run now (the header's buttons and the functions panel, #463), or `null`. */
    whyFunctionCannotRun(fn: EpicWpAgentFunction): string | null {
        return Agent.whyFunctionCannotRun(fn, this.agent(), this.me())
    }

    /** Why a command of the list cannot run now (the header's buttons, "Read now", the commands of #437), or `null`. */
    whyCannotRun(command: string): string | null {
        return Agent.whyNamedCommandCannotRun(command, this.commands()?.commands ?? null, this.agent(), this.me(), this.commandsLoading())
    }

    /** Why the loaded wafer or the installed probe card cannot be recorded now, or `null`. */
    whySetupCannotRun(kind: Agent.SetupKind): string | null {
        return Agent.whySetupCannotRun(kind, this.agent(), this.me())
    }

    /**
     * Records the loaded wafer (`PUT .../loaded-wafer`, `SetLoadedWafer`) or the installed probe card
     * (`PUT .../installed-probe-card`, `SetInstalledProbeCard`); `id: null` records that none is there. It takes
     * control first when no session is open, as `execute` does. The new setup arrives through the stream; after a
     * success the store of the list page reads the machines again (it keeps them, and would show the old wafer). A
     * failure is returned (the dialog shows it), not shown as a toast.
     */
    async recordSetup(kind: Agent.SetupKind, request: EpicWpMachineSetupDialog.Request): Promise<Agent.CallResult<null>> {
        const name = this.machineName
        if (!name) {
            return { ok: false, message: Agent.TEXT.noMachine }
        }
        const controlled = await this.ensureSession(true)
        if (controlled.ok === false) {
            return controlled
        }
        const reply = kind === 'wafer'
            ? await this.call(this.agentApi.setLoadedWafer(name, { waferId: request.id, orientation: request.orientation }))
            : await this.call(this.agentApi.setInstalledProbeCard(name, { probeCardId: request.id, orientation: request.orientation }))
        if (reply.ok === false) {
            return { ok: false, message: toEpicApiErrorMessage(reply.error) }
        }
        this.store.dispatch(EpicWpMachinesActions.fetchAllRequestAction({ force: true }))
        return { ok: true, value: null }
    }

    dismissSessionNotice(): void {
        this.sessionNotice.set(null)
    }

    ngOnDestroy(): void {
        this.isDestroyed = true
        this.destroyed$.next()
        this.destroyed$.complete()
        this.streamStatus$.complete()
        this.commandsSubscription?.unsubscribe()
    }

    /** The state first, then the stream (whatever the state answered), and the polling while the stream is down. */
    protected connect(name: string): void {
        this.loadCommands(name)
        this.agentApi.fetchState(name)
            .pipe(
                catchError(() => of(null)),
                takeUntil(this.destroyed$),
            )
            .subscribe((value) => {
                if (value) {
                    this.take(value)
                }
                this.openStream(name)
            })
    }

    protected openStream(name: string): void {
        this.eventsClient.connect(name)
            .pipe(takeUntil(this.destroyed$))
            .subscribe((event) => {
                if (event.kind === 'status') {
                    this.stream.set(event.status)
                    this.streamStatus$.next(event.status)
                }
                else {
                    this.take(event.machineState)
                }
            })

        this.streamStatus$
            .pipe(
                distinctUntilChanged(),
                switchMap((status) => {
                    if (status === 'open') {
                        this.polling.set(false)
                        return EMPTY
                    }
                    return timer(Agent.POLL_INTERVAL_MS, Agent.POLL_INTERVAL_MS)
                        .pipe(
                            tap(() => this.polling.set(true)),
                            exhaustMap(() => this.agentApi.fetchState(name).pipe(catchError(() => EMPTY))),
                        )
                }),
                takeUntil(this.destroyed$),
            )
            .subscribe((value) => this.take(value))
    }

    /** Takes a value of the stream or of `GET state`, unless its state is older than the one the page has. */
    protected take(value: EpicWpAgentMachineState): void {
        const current = this.agent()?.state
        if (current && value.state && Agent.isOlderState(value.state, current)) {
            return
        }
        this.agent.set(value)
        const state = value.state
        if (!state || !Agent.isNewDocument(this.lastState, state)) {
            return
        }
        const previous = this.lastState
        this.lastState = state

        const notice = Agent.sessionNoticeOf(previous, state, this.me()?.id ?? null)
        if (notice) {
            this.sessionNotice.set(notice)
            this.notifications.warning(notice, this.machineName)
        }
        const name = this.machineName
        if (name && (Agent.isToolChanged(previous, state) || (this.commandsError() !== null && !this.commandsLoading()))) {
            this.loadCommands(name)
        }
        this.resolvePending(state, true)
        this.addOtherResult(previous, state)
        this.followSetup(state)
    }

    /**
     * A `lastResult` that this page did not send (another user's command, or one of another browser) is added to the
     * activity once, when a later state brings it. The one in the first state of the visit ended before the page was
     * opened: the state panel shows it.
     */
    protected addOtherResult(previous: EpicWpAgentState | null, state: EpicWpAgentState): void {
        const lastResult = state.lastResult
        if (!previous || !lastResult || lastResult.requestId === previous.lastResult?.requestId) {
            return
        }
        if (this.activity().some((item) => item.requestId === lastResult.requestId)) {
            return
        }
        this.activity.update((list) => Agent.withActivity(list, Agent.activityOfLastResult(lastResult)))
    }

    /**
     * Ends the `202` entries that a state can end: `done` (or `failed`) with the `lastResult` of the same `requestId`;
     * `unknown` when a newer document than the one at the `202` has neither its `operation` nor its `lastResult`.
     */
    protected resolvePending(state: EpicWpAgentState | null, isNewState: boolean): void {
        const lastResult = state?.lastResult
        if (lastResult) {
            // A command that answered `200` gets the message of its `lastResult` (the answer has none); one that ended
            // as "result not known" (its `lastResult` came after a newer state that had neither) gets its result now.
            this.updateActivity(lastResult.requestId, (item) => {
                if (item.outcome === 'unknown') {
                    return Agent.withLastResult(item, lastResult)
                }
                return item.outcome === 'done' && item.message === null ? { ...item, message: lastResult.message || null } : item
            })
        }
        for (const [requestId, since] of this.pendingSince) {
            const found = Agent.pendingOutcomeOf(requestId, state)
            if (found.outcome === 'done') {
                this.pendingSince.delete(requestId)
                this.updateActivity(requestId, (item) => Agent.withLastResult(item, found.lastResult))
            }
            else if (found.outcome === 'unknown' && isNewState && state && Agent.isNewDocument(since, state)) {
                this.pendingSince.delete(requestId)
                this.updateActivity(requestId, (item) => ({
                    ...item,
                    outcome: 'unknown',
                    message: Agent.TEXT.resultNotKnown,
                    finishedAt: new Date().toISOString(),
                }))
            }
        }
    }

    /** Reads the loaded wafer and the installed probe card of the state when they change. */
    protected followSetup(state: EpicWpAgentState): void {
        const waferId = state.setup?.wafer?.id ?? null
        if (waferId !== this.waferId) {
            this.waferId = waferId
            this.wafer.set(null)
            if (waferId !== null) {
                this.wafersApi.fetchOne(waferId)
                    .pipe(
                        catchError(() => EMPTY),
                        takeUntil(this.destroyed$),
                    )
                    .subscribe((wafer) => {
                        if (this.waferId === wafer?.id) {
                            this.wafer.set(wafer)
                        }
                    })
            }
        }
        const probeCardId = state.setup?.probeCard?.id ?? null
        if (probeCardId !== this.probeCardId) {
            this.probeCardId = probeCardId
            this.probeCard.set(null)
            if (probeCardId !== null) {
                this.probeCardsApi.fetchOne(probeCardId)
                    .pipe(
                        catchError(() => EMPTY),
                        takeUntil(this.destroyed$),
                    )
                    .subscribe((probeCard) => {
                        if (this.probeCardId === probeCard?.id) {
                            this.probeCard.set(probeCard)
                        }
                    })
            }
        }
    }

    protected loadCommands(name: string): void {
        this.commandsSubscription?.unsubscribe()
        this.commandsLoading.set(true)
        this.commandsSubscription = this.agentApi.fetchCommands(name)
            .pipe(takeUntil(this.destroyed$))
            .subscribe({
                next: (list) => {
                    this.commands.set(list)
                    this.commandsError.set(null)
                    this.commandsLoading.set(false)
                },
                error: (error: unknown) => {
                    // The text of the BFF, or the short default: the header puts it inside its own sentence.
                    this.commandsError.set(toEpicApiErrorMessage(error))
                    this.commandsLoading.set(false)
                },
            })
    }

    /**
     * Before a request that needs a session (`needed`): nothing when I hold the machine (my manual session); "Held by
     * <name>" when another user does, "Held by your process <process>" when a process of my user does (#459; never a
     * take-over by itself); else take control (`OpenSession`). Shows no toast: the caller does.
     */
    protected async ensureSession(needed: boolean): Promise<Agent.CallResult<null>> {
        if (!needed || this.heldByMe()) {
            return { ok: true, value: null }
        }
        const session = this.session()
        if (session) {
            return { ok: false, message: Agent.heldText(session, this.me()) }
        }
        const name = this.machineName
        if (!name) {
            return { ok: false, message: Agent.TEXT.noMachine }
        }
        const opened = await this.call(this.agentApi.openSession(name, { process: Agent.SESSION_PROCESS }))
        if (opened.ok === false) {
            return { ok: false, message: toEpicApiErrorMessage(opened.error) }
        }
        return { ok: true, value: null }
    }

    /**
     * Sends a command or a function (`send`) with a new `requestId`, and keeps it in `activity` as `command`.
     *
     * 0. While a request of the same command or function of this page is on its way (also while it takes control), the
     *    second one is not sent: a double click sends once.
     * 1. When it needs a session and none is open: take control first. When another user holds the machine: stop with
     *    that reason (never a take-over by itself).
     * 2. `pending: false` (`200`): the result and its warnings. `pending: true` (`202`): the result is the `lastResult`
     *    of a later state with the same `requestId`; when a later state has neither its `operation` nor its
     *    `lastResult`, the entry ends as "result not known". No retry. An error: its message.
     */
    protected async track(
        kind: Agent.SendKind,
        command: string,
        needsSession: boolean,
        send: (name: string, requestId: string) => Observable<
            { pending: false; result: Record<string, unknown>; warnings: string[] } | EpicWpAgentExecuteCommandPending
        >,
    ): Promise<Agent.CallResult<Agent.Activity>> {
        const name = this.machineName
        if (!name) {
            return this.fail(Agent.TEXT.noMachine)
        }
        const key = Agent.inFlightKey(kind, command)
        if (this.inFlight().has(key)) {
            return { ok: false, message: Agent.TEXT.alreadySending(command) }
        }
        this.inFlight.update((keys) => new Set([...keys, key]))
        try {
            return await this.sendTracked(kind, command, name, needsSession, send)
        }
        finally {
            this.inFlight.update((keys) => new Set([...keys].filter((item) => item !== key)))
        }
    }

    /** `track` once the request is on its way: the session, the entry of the activity, the answer. */
    protected async sendTracked(
        kind: Agent.SendKind,
        command: string,
        name: string,
        needsSession: boolean,
        send: (name: string, requestId: string) => Observable<
            { pending: false; result: Record<string, unknown>; warnings: string[] } | EpicWpAgentExecuteCommandPending
        >,
    ): Promise<Agent.CallResult<Agent.Activity>> {
        const controlled = await this.ensureSession(needsSession)
        if (controlled.ok === false) {
            this.toastError(controlled.message)
            return controlled
        }
        const requestId = Agent.newRequestId()
        this.activity.update((list) => Agent.withActivity(list, {
            requestId,
            command,
            ...(kind === 'function' ? { isFunction: true } : {}),
            userId: this.me()?.id ?? null,
            sentHere: true,
            startedAt: new Date().toISOString(),
            outcome: 'running',
            status: null,
            code: null,
            message: null,
            warnings: [],
            result: null,
            finishedAt: null,
        }))
        const reply = await this.call(send(name, requestId))
        if (reply.ok === false) {
            const message = toEpicApiErrorMessage(reply.error)
            const code = reply.error instanceof HttpErrorResponse && reply.error.status > 0 ? reply.error.status : null
            this.updateActivity(requestId, (item) => ({
                ...item,
                outcome: 'failed',
                status: code === null ? null : Agent.statusOfCode(code),
                code,
                message,
                finishedAt: new Date().toISOString(),
            }))
            this.toastError(message)
            return { ok: false, message }
        }
        const answer = reply.value
        if (answer.pending === true) {
            this.updateActivity(requestId, (item) => ({ ...item, outcome: 'pending' }))
            this.pendingSince.set(requestId, this.lastState)
            this.resolvePending(this.lastState, false)
        }
        else {
            const { warnings, result } = answer
            const lastResult = this.lastState?.lastResult
            this.updateActivity(requestId, (item) => ({
                ...item,
                outcome: 'done',
                status: EpicWpAgentReplyStatus.Success,
                code: 0,
                message: lastResult?.requestId === requestId ? lastResult.message || null : null,
                warnings,
                result,
                finishedAt: new Date().toISOString(),
            }))
        }
        return { ok: true, value: this.activity().find((item) => item.requestId === requestId)! }
    }

    protected async sessionCall(
        request: (name: string) => Observable<{ session: EpicWpAgentStateSession }>,
    ): Promise<Agent.CallResult<EpicWpAgentStateSession>> {
        const name = this.machineName
        if (!name) {
            return this.fail(Agent.TEXT.noMachine)
        }
        const reply = await this.call(request(name))
        if (reply.ok === false) {
            return this.fail(toEpicApiErrorMessage(reply.error))
        }
        return { ok: true, value: reply.value.session }
    }

    /**
     * The first value of a call, or its error, or an error when the page is left before the answer. It never rejects:
     * zone.js reports a promise that rejects at once (a mock answer) as unhandled before `await` takes it.
     */
    protected call<TValue>(request$: Observable<TValue>): Promise<{ ok: true; value: TValue } | { ok: false; error: unknown }> {
        return firstValueFrom(
            request$.pipe(
                map((value) => ({ ok: true as const, value })),
                catchError((error: unknown) => of({ ok: false as const, error })),
                takeUntil(this.destroyed$),
            ),
            { defaultValue: { ok: false as const, error: new Error(Agent.TEXT.pageLeft) } },
        )
    }

    protected fail(message: string): Agent.CallResult<never> {
        this.toastError(message)
        return { ok: false, message }
    }

    protected toastError(message: string): void {
        if (!this.isDestroyed) {
            this.notifications.error(message, this.machineName)
        }
    }

    protected updateActivity(requestId: string, change: (item: Agent.Activity) => Agent.Activity): void {
        this.activity.update((list) => list.map((item) => item.requestId === requestId ? change(item) : item))
    }

}
