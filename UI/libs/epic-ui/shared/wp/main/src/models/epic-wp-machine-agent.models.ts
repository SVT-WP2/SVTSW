import { EpicWpAgentEvents } from 'epic-ui/api'
import {
    EPIC_WP_AGENT_REPLY_CODE,
    SvtAuthUser,
    SvtUserRole,
    EpicWpAgentCommand,
    EpicWpAgentFunction,
    epicWpAgentFunctionRule,
    EpicWpAgentMachineState,
    EpicWpAgentReplyStatus,
    EpicWpAgentRequirement,
    EpicWpAgentState,
    EpicWpAgentStateLastResult,
    EpicWpAgentStateSession,
    isSvtUserRoleAtLeast,
} from 'svt-ts-types'


/**
 * The rules of the page of one WP machine (`/wp-machines/details/:wpMachineId`) that do not need Angular: why a command
 * cannot run, what a new state says about the session and about a command that answered `202`. The facade
 * (`EpicWpMachineAgentFacade`) and the components use them; no such rule lives only in a template.
 */
export namespace EpicWpMachineAgent {

    export type StreamStatus = EpicWpAgentEvents.StreamStatus

    /** While the stream is down, the page asks for the state this often (A18). */
    export const POLL_INTERVAL_MS = 2000

    /**
     * The process of a session that the page opens: `Manual`, the one process that the agent shares among the clients of
     * its owner (#459). The page is a manual client: it sends no `sessionId`, so a session of my user with another
     * process (an exclusive one, of a program) refuses its commands.
     */
    export const SESSION_PROCESS = 'Manual'

    /** The answer of a call of the facade: never thrown; a failure has the text to show (the BFF's, or the page's). */
    export type CallResult<TValue> =
        | { ok: true; value: TValue }
        | { ok: false; message: string }

    /** The activity list of the page keeps at most this many entries, the newest (in memory only). */
    export const ACTIVITY_LIMIT = 100

    /** The lowest role for each setup message (the agent checks it: `SetLoadedWafer` `User`, `SetInstalledProbeCard` `Expert`). */
    export const SETUP_LEVELS = {
        wafer: SvtUserRole.User,
        probeCard: SvtUserRole.Expert,
    } as const

    /** What a setup dialog records: the loaded wafer or the installed probe card. */
    export type SetupKind = keyof typeof SETUP_LEVELS

    /**
     * Where a command of this visit is: `running` until its answer; `pending` after a `202` (it may still run);
     * `done` with its result; `failed` with the error; `unknown` when a later state has neither its `operation` nor its
     * `lastResult`.
     */
    export type ActivityOutcome = 'running' | 'pending' | 'done' | 'failed' | 'unknown'

    /**
     * One command of this visit (`activity` of the facade): a command that this page sent, or the `lastResult` of a
     * command that another user or another browser sent (`sentHere: false`).
     */
    export type Activity = {
        requestId: string
        /** The name of the command, or of the function (#463), as the agent names it in `operation` and `lastResult`. */
        command: string
        /**
         * This page sent it as a function of the agent (#463), not as a command of the list: `Disconnect` is both. Absent
         * for a command, and for the result of another client (the state does not say).
         */
        isFunction?: boolean
        /** The sender: my user for a command of this page; `userId` of the `lastResult` of another one. */
        userId: number | null
        /** This page sent it. */
        sentHere: boolean
        /** When the page sent it, or when the other one ended (ISO). */
        startedAt: string
        outcome: ActivityOutcome
        /** The status of the agent's answer: `Success` for a `200`, the one of `lastResult` after a `202`; else `null`. */
        status: EpicWpAgentReplyStatus | null
        /** The code of the agent's answer (`0` for `Success`, the HTTP status of a refusal), or `null` while not known. */
        code: number | null
        /** The text of the result (of `lastResult`), of the error, or of "result not known"; `null` while there is none. */
        message: string | null
        warnings: string[]
        /** The `result` of a `200`; `null` otherwise. */
        result: Record<string, unknown> | null
        /** When the outcome was known (ISO); `null` while `running` or `pending`. */
        finishedAt: string | null
    }

    export const TEXT = {
        offline: 'The agent is not running',
        needsRole: (level: string) => `Needs the role ${level}`,
        heldBy: (name: string) => `Held by ${name}`,
        heldByMyProcess: (process: string) => `Held by your process ${process}`,
        oldAgent: 'An old WPAgent runs for this machine',
        toolNotRunning: 'The tool is not running',
        running: (command: string) => `${command} is running`,
        aCommandRuns: 'A command is running',
        notConnected: 'Not connected: press Connect',
        noWafer: 'No wafer is recorded as loaded',
        notAligned: 'The wafer is not aligned: run InitProbing',
        resultNotKnown: 'Result not known: check the state',
        tookOver: (name: string) => `${name} took over the machine`,
        myProcessTookOver: (process: string) => `Your process ${process} took over the machine`,
        agentRestarted: 'The agent restarted: your session ended',
        commandsUnknown: 'The command list of the agent could not be read: the page tries again with the next state',
        commandsLoading: 'The command list of the agent is being read',
        noSuchCommand: (name: string) => `The agent has no command ${name}`,
        noMachine: 'The machine is not loaded',
        alreadySending: (name: string) => `${name} is on its way: it is sent once`,
        pageLeft: 'The page was left before the answer',
        takeOverNeedsRole: `Needs the role ${SvtUserRole.Expert}`,
        setupNotKnown: 'The setup is not known: the agent has not read the DB yet',
    } as const

    /** What the page sends: a command of the list (`ExecuteCommand`) or a function of the agent (#463). */
    export type SendKind = 'command' | 'function'

    /** The key of a request of the page that is on its way: a command and a function of one name (`Disconnect`) are two. */
    export function inFlightKey(kind: SendKind, name: string): string {
        return `${kind}:${name}`
    }

    /** The names of the commands, or of the functions, among the keys of the requests on their way. */
    export function namesInFlight(keys: ReadonlySet<string>, kind: SendKind): ReadonlySet<string> {
        const prefix = inFlightKey(kind, '')
        return new Set([...keys].filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length)))
    }

    /** The name of the owner of a session: its `userName`, or `user <id>` while the agent has not read the name. */
    export function holderName(session: Pick<EpicWpAgentStateSession, 'userId' | 'userName'>): string {
        return session.userName?.trim() || `user ${session.userId}`
    }

    /**
     * The open session is the page's: a session of `me` with the process {@link SESSION_PROCESS} (#459), which the agent
     * lets every manual client of its owner use. A session of `me` with another process is not (see {@link isMyOtherProcess}).
     */
    export function isMySession(session: EpicWpAgentStateSession | null, me: SvtAuthUser | null): boolean {
        return !!session && !!me && session.userId === me.id && session.process === SESSION_PROCESS
    }

    /**
     * The open session is of `me`, with another process than {@link SESSION_PROCESS}: an exclusive session of a program of
     * my user (#459). The agent refuses the page's requests inside it; the page may take it over with any role.
     */
    export function isMyOtherProcess(session: EpicWpAgentStateSession | null, me: SvtAuthUser | null): boolean {
        return !!session && !!me && session.userId === me.id && session.process !== SESSION_PROCESS
    }

    /**
     * The role of `me` takes `session` over, as the agent checks it (#459): any role for a session of my own user (and
     * with none open); `Expert` or higher for the session of another user.
     */
    export function canTakeOver(me: SvtAuthUser | null, session: EpicWpAgentStateSession | null): boolean {
        if (!me) {
            return false
        }
        return !session || session.userId === me.id || isSvtUserRoleAtLeast(me.role, SvtUserRole.Expert)
    }

    /** Why the page cannot use a session that is not its own: `Held by your process <process>`, or `Held by <name>`. */
    export function heldText(session: EpicWpAgentStateSession, me: SvtAuthUser | null): string {
        return isMyOtherProcess(session, me) ? TEXT.heldByMyProcess(session.process) : TEXT.heldBy(holderName(session))
    }

    /** A command or a session message holds the operation slot of the agent. */
    export function isBusy(state: EpicWpAgentState | null): boolean {
        return !!state && (!!state.operation || state.unmet.includes(EpicWpAgentRequirement.Idle))
    }

    /** The text of a running command: `<command> is running`, or "A command is running" while a session message holds the slot. */
    export function runningText(state: EpicWpAgentState): string {
        return state.operation ? TEXT.running(state.operation.command) : TEXT.aCommandRuns
    }

    /**
     * Why a command of the list cannot run now, or `null`: the first reason that applies, in the order of the agent's
     * checks (the contract, "Requirements": `session`, `toolRunning`, `idle`, `machineRecord`, `noOldAgent`,
     * `connected`, `waferLoaded`, `aligned`), so that the page and the agent agree. No open session is not a reason (the
     * page takes control with the first command); `Initialize` is not blocked for `machineRecord` (the agent answers); a
     * key of `requires` that the page does not know is ignored (the agent still checks it).
     */
    export function whyCommandCannotRun(
        command: { level: EpicWpAgentCommand['level']; requires: readonly EpicWpAgentRequirement[] },
        agent: EpicWpAgentMachineState | null,
        me: SvtAuthUser | null,
    ): string | null {
        const state = agent?.state ?? null
        if (!agent?.online || !state) {
            return TEXT.offline
        }
        if (!me || !isSvtUserRoleAtLeast(me.role, command.level)) {
            return TEXT.needsRole(command.level)
        }
        const requires = (key: EpicWpAgentRequirement) => command.requires.includes(key)
        const unmet = (key: EpicWpAgentRequirement) => requires(key) && (state.unmet as EpicWpAgentRequirement[]).includes(key)
        if (requires(EpicWpAgentRequirement.Session) && state.session && !isMySession(state.session, me)) {
            return heldText(state.session, me)
        }
        if (unmet(EpicWpAgentRequirement.ToolRunning)) {
            return TEXT.toolNotRunning
        }
        if (unmet(EpicWpAgentRequirement.Idle)) {
            return runningText(state)
        }
        if (requires(EpicWpAgentRequirement.NoOldAgent) && state.oldAgent.active) {
            return TEXT.oldAgent
        }
        if (unmet(EpicWpAgentRequirement.Connected)) {
            return TEXT.notConnected
        }
        if (unmet(EpicWpAgentRequirement.WaferLoaded)) {
            return TEXT.noWafer
        }
        if (unmet(EpicWpAgentRequirement.Aligned)) {
            return TEXT.notAligned
        }
        return null
    }

    /**
     * Why a function of the agent (#462) cannot run now, or `null`: the rules of {@link whyCommandCannotRun} with the level
     * and the `requires` of its row of the table of the functions (`EPIC_WP_AGENT_FUNCTIONS`), in the order of the agent's
     * checks. The page knows each function: it needs no command list. No open session is not a reason (the page takes
     * control first); the open project is not one either (the agent reads the machine before the move: a hint).
     */
    export function whyFunctionCannotRun(
        fn: EpicWpAgentFunction,
        agent: EpicWpAgentMachineState | null,
        me: SvtAuthUser | null,
    ): string | null {
        const rule = epicWpAgentFunctionRule(fn)
        return rule ? whyCommandCannotRun(rule, agent, me) : TEXT.noSuchCommand(fn)
    }

    /**
     * Why a command of the list, found by its name, cannot run: as `whyCommandCannotRun`, and a text of its own while the
     * list is not known or does not have the command.
     */
    export function whyNamedCommandCannotRun(
        name: string,
        commands: EpicWpAgentCommand[] | null,
        agent: EpicWpAgentMachineState | null,
        me: SvtAuthUser | null,
        commandsLoading = false,
    ): string | null {
        const offline = !agent?.online || !agent.state
        if (offline) {
            return TEXT.offline
        }
        if (!commands) {
            return commandsLoading ? TEXT.commandsLoading : TEXT.commandsUnknown
        }
        const command = commands.find((item) => item.name === name)
        return command ? whyCommandCannotRun(command, agent, me) : TEXT.noSuchCommand(name)
    }

    /**
     * Why a setup message (`SetLoadedWafer`, `SetInstalledProbeCard`) cannot be sent now, or `null`: in the order of the
     * agent's checks (`user`, `role`, `session`, `idle`, then the DB). No open session is not a reason (the page takes
     * control first, as for a command).
     */
    export function whySetupCannotRun(kind: SetupKind, agent: EpicWpAgentMachineState | null, me: SvtAuthUser | null): string | null {
        const state = agent?.state ?? null
        if (!agent?.online || !state) {
            return TEXT.offline
        }
        const level = SETUP_LEVELS[kind]
        if (!me || !isSvtUserRoleAtLeast(me.role, level)) {
            return TEXT.needsRole(level)
        }
        if (state.session && !isMySession(state.session, me)) {
            return heldText(state.session, me)
        }
        if (isBusy(state)) {
            return runningText(state)
        }
        if (!state.setup) {
            return TEXT.setupNotKnown
        }
        return null
    }

    /** The status of the agent for an HTTP status of the BFF (`409` → `Conflict`), or `null` for one that the agent never gives. */
    export function statusOfCode(code: number): EpicWpAgentReplyStatus | null {
        const found = (Object.entries(EPIC_WP_AGENT_REPLY_CODE) as [EpicWpAgentReplyStatus, number][]).find(([, value]) => value === code)
        return found && found[0] !== EpicWpAgentReplyStatus.Success ? found[0] : null
    }

    /** The entry of a command that another user or another browser sent, from its `lastResult`. */
    export function activityOfLastResult(lastResult: EpicWpAgentStateLastResult): Activity {
        return withLastResult({
            requestId: lastResult.requestId,
            command: lastResult.command,
            userId: lastResult.userId,
            sentHere: false,
            startedAt: lastResult.finishedAt,
            outcome: 'done',
            status: null,
            code: null,
            message: null,
            warnings: [],
            result: null,
            finishedAt: null,
        }, lastResult)
    }

    /** The list with `entry` added at its end, keeping the newest {@link ACTIVITY_LIMIT} entries. */
    export function withActivity(list: Activity[], entry: Activity): Activity[] {
        return [...list, entry].slice(-ACTIVITY_LIMIT)
    }

    /**
     * `next` is an older document of the same run of the agent than `current` (a lower `seq`, or the same `seq` sent
     * earlier): an answer of `GET state` that a state of the stream overtook. The page keeps `current` then, as the BFF
     * does, so that it never goes back.
     */
    export function isOlderState(next: EpicWpAgentState, current: EpicWpAgentState): boolean {
        if (next.agent.startedAt !== current.agent.startedAt) {
            return false
        }
        if (next.seq !== current.seq) {
            return next.seq < current.seq
        }
        return Date.parse(next.sentAt) < Date.parse(current.sentAt)
    }

    /** `next` is another state document than `previous`: another run, another `seq` or another `sentAt`. */
    export function isNewDocument(previous: EpicWpAgentState | null, next: EpicWpAgentState): boolean {
        if (!previous) {
            return true
        }
        return previous.agent.startedAt !== next.agent.startedAt
            || previous.seq !== next.seq
            || previous.sentAt !== next.sentAt
    }

    /** The tool was started again: its `version` or its `startedAt` changed (the command list is read again). */
    export function isToolChanged(previous: EpicWpAgentState | null, next: EpicWpAgentState): boolean {
        return !!previous && (previous.tool.version !== next.tool.version || previous.tool.startedAt !== next.tool.startedAt)
    }

    /**
     * What two states one after the other say about the page's session of `meId` (my user, {@link SESSION_PROCESS}), said
     * once by the page: another user took the machine over (a new session of another user); a process of my own user took
     * it over (a new session of mine with another process, #459); or the agent restarted (no session, and
     * `agent.startedAt` changed). `null` in every other case, also when I released the machine myself.
     */
    export function sessionNoticeOf(previous: EpicWpAgentState | null, next: EpicWpAgentState, meId: number | null): string | null {
        const mine = previous?.session
        if (!previous || !mine || meId === null || mine.userId !== meId || mine.process !== SESSION_PROCESS) {
            return null
        }
        if (next.session && next.session.id !== mine.id && next.session.userId !== meId) {
            return TEXT.tookOver(holderName(next.session))
        }
        if (next.session && next.session.id !== mine.id && next.session.process !== SESSION_PROCESS) {
            return TEXT.myProcessTookOver(next.session.process)
        }
        if (!next.session && next.agent.startedAt !== previous.agent.startedAt) {
            return TEXT.agentRestarted
        }
        return null
    }

    /**
     * What a state says about a command that answered `202`: `done` with its `lastResult`; `pending` while it is the
     * `operation`; `unknown` when neither has its `requestId` (the request may have been lost, or another command ended
     * while the stream was down). No retry.
     */
    export function pendingOutcomeOf(
        requestId: string,
        state: EpicWpAgentState | null,
    ): { outcome: 'done'; lastResult: EpicWpAgentStateLastResult } | { outcome: 'pending' } | { outcome: 'unknown' } {
        if (state?.lastResult?.requestId === requestId) {
            return { outcome: 'done', lastResult: state.lastResult }
        }
        if (state?.operation?.requestId === requestId) {
            return { outcome: 'pending' }
        }
        return { outcome: 'unknown' }
    }

    /** The entry of a command when its `lastResult` arrived: its status, text, warnings and time. */
    export function withLastResult(activity: Activity, lastResult: EpicWpAgentStateLastResult): Activity {
        return {
            ...activity,
            outcome: lastResult.status === EpicWpAgentReplyStatus.Success ? 'done' : 'failed',
            status: lastResult.status,
            code: lastResult.code,
            message: lastResult.message || null,
            warnings: lastResult.warnings,
            finishedAt: lastResult.finishedAt,
        }
    }

    /**
     * A `requestId` for `POST commands`: a UUID. `crypto.randomUUID` exists only in a secure context (HTTPS or
     * `localhost`); a page served over plain HTTP from a host name gets one made from `crypto.getRandomValues`.
     */
    export function newRequestId(): string {
        const webCrypto = globalThis.crypto
        if (typeof webCrypto?.randomUUID === 'function') {
            return webCrypto.randomUUID()
        }
        const bytes = new Uint8Array(16)
        webCrypto.getRandomValues(bytes)
        bytes[6] = (bytes[6] & 0x0f) | 0x40
        bytes[8] = (bytes[8] & 0x3f) | 0x80
        const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
        return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
    }

}
