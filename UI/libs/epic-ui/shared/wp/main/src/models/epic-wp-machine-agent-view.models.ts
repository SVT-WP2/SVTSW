import moment from 'moment'
import {
    SvtAuthUser,
    EpicWafer,
    EpicWpAgentFunction,
    EpicWpAgentMachineState,
    EpicWpAgentState,
    EpicWpAgentStateAlignment,
    EpicWpAgentStateFacts,
    EpicWpAgentStateLastResult,
    EpicWpAgentStateOperation,
    EpicWpAgentStateSetup,
    EpicWpAgentStateToolExit,
    EpicWpMachine,
    EpicWpProbeCard,
} from 'svt-ts-types'

import { EpicWpMachineAgent } from './epic-wp-machine-agent.models'

import Agent = EpicWpMachineAgent


/**
 * What the page of one WP machine shows, from the state of its agent: the texts, the marks, and whether a button is
 * shown and why it is disabled. Pure functions, so that every rule has a test and no rule lives only in a template.
 */
export namespace EpicWpMachineAgentView {

    /** The format of a time in the app (the grids show times so). */
    export const TIME_FORMAT = 'DD.MM.YY - HH:mm:ss'

    export const TEXT = {
        notKnown: '-',
        checking: 'checking',
        online: 'online',
        offline: 'offline',
        offlineBanner: (name: string) => `The agent of ${name} is not running`,
        notConnected: 'not connected',
        connected: (address: string, port: number | null, since: string) =>
            `connected to ${address}${port === null ? '' : `:${port}`} since ${since}`,
        addressChanged: 'The address of the machine changed in the DB: connect again to use it',
        toolNotRunning: 'The tool is not running',
        toolEnded: (exit: string, at: string) => ` (it ended: ${exit} at ${at})`,
        dbDown: 'The DB agent does not answer',
        dbNotRead: 'The agent has not read the DB yet',
        commandsError: (error: string) =>
            `The command list of the agent could not be read (${error}): the page tries again with the next state`,
        oldAgent: 'An old WPAgent runs for this machine',
        simulator: 'SIMULATOR',
        streamDown: 'No live stream: the page reads the state every 2 s',
        sessionUnknown: 'The session is not known yet',
        nobodyHolds: 'Nobody holds the machine',
        youHold: (process: string, since: string) => `You hold the machine (${process}) since ${since}`,
        myProcessHolds: (process: string, since: string) => `Your process ${process} holds the machine since ${since}`,
        heldBy: (name: string, process: string, since: string) => `Held by ${name} (${process}) since ${since}`,
        notRead: 'not read yet',
        readAgo: (ago: string, after: string) => `read ${ago}, after ${after}`,
        lastCopy: 'The values are the last copy. They are read again while somebody holds the machine.',
        setupNotKnown: 'not known: the agent has not read the DB yet',
        noWafer: 'no wafer recorded',
        noProbeCard: 'none recorded',
        orientation: (value: string | null) => `orientation ${value ?? '-'}`,
        notAligned: 'not aligned',
        aligned: (at: string, project: string, alignmentProject: string, col: number, row: number) =>
            `aligned at ${at} for the project ${project} (alignment project ${alignmentProject}), die (${col}, ${row})`,
        nothingRuns: 'no command runs',
        noResult: 'no command ended in this run of the agent',
        resultPending: 'still running: the result comes with the state',
    } as const

    export type Severity = 'error' | 'warning' | 'info' | 'success' | 'neutral'

    /** A mark of the header: something that is wrong, or worth seeing. */
    export type Mark = {
        key: 'toolNotRunning' | 'dbDown' | 'oldAgent' | 'simulator' | 'streamDown'
        severity: Severity
        text: string
    }

    /** A button: shown or not, and the reason why it is disabled (`null`: enabled). */
    export type ButtonView = {
        visible: boolean
        disabledReason: string | null
    }

    export type ConnectionView = {
        connected: boolean
        text: string
        /**
         * `connection.lastError` whenever the agent has one: why the connection ended or could not be made, or, while
         * connected, `The machine does not answer since <time>` (a read of the agent's own with no reply for 30 s).
         */
        lastError: string | null
        /** The warning when the record has another address than the connection, or `null`. */
        addressChanged: string | null
    }

    /** `mine`: the page's manual session; `myProcess`: a session of my user with another process (#459); `other`: another user's. */
    export type SessionKind = 'unknown' | 'free' | 'mine' | 'myProcess' | 'other'

    export type SessionView = {
        kind: SessionKind
        text: string
        takeControl: ButtonView
        release: ButtonView
        takeOver: ButtonView
    }

    export type FactRow = {
        label: string
        value: string
    }

    export type OperationView = {
        text: string
        /** `step <n> of <m>: <what>`, or `null` without a progress. */
        progress: string | null
    }

    export type LastResultView = {
        text: string
        message: string | null
        time: string
    }

    export type ActivityView = {
        text: string
        severity: Severity
        warnings: string[]
    }

    export function formatTime(value: string | null | undefined): string {
        return value ? moment(value).format(TIME_FORMAT) : TEXT.notKnown
    }

    /** How long ago `from` was at `now` (milliseconds): `12 s ago`, `3 min ago`, `2 h ago`, `4 d ago`. */
    export function ageText(from: string, now: number): string {
        const seconds = Math.max(0, Math.floor((now - Date.parse(from)) / 1000))
        if (seconds < 60) {
            return `${seconds} s ago`
        }
        if (seconds < 3600) {
            return `${Math.floor(seconds / 60)} min ago`
        }
        if (seconds < 86400) {
            return `${Math.floor(seconds / 3600)} h ago`
        }
        return `${Math.floor(seconds / 86400)} d ago`
    }

    /** The serial number and the location of the machine record. */
    export function machineLineOf(machine: Pick<EpicWpMachine, 'serialNumber' | 'generalLocation'>): string {
        return [machine.serialNumber, machine.generalLocation].filter((part) => !!part).join(' · ')
    }

    /** `agent <version> · tool <version>`, or `null` with no state. */
    export function versionsOf(state: EpicWpAgentState | null): string | null {
        if (!state) {
            return null
        }
        return `agent ${state.agent.version} · tool ${state.tool.version ?? TEXT.notKnown}`
    }

    /** `online`, `offline`, or `checking` before the first answer. */
    export function agentStatusOf(agent: EpicWpAgentMachineState | null): string {
        if (!agent) {
            return TEXT.checking
        }
        return agent.online ? TEXT.online : TEXT.offline
    }

    /** The banner "The agent of <name> is not running" while the agent is offline (no state for 15 s); `null` otherwise. */
    export function offlineBannerOf(agent: EpicWpAgentMachineState | null, machineName: string): string | null {
        return agent && !agent.online ? TEXT.offlineBanner(machineName) : null
    }

    /**
     * "connected to <address>:<port> since <time>" or "not connected", with `connection.lastError` whenever there is one
     * (the agent sets it to `null` from a new connection on, and while connected only for a machine that does not
     * answer), and the warning of a changed address while connected.
     */
    export function connectionOf(state: EpicWpAgentState | null): ConnectionView {
        const connection = state?.connection
        const lastError = connection?.lastError || null
        if (!connection?.connected) {
            return {
                connected: false,
                text: TEXT.notConnected,
                lastError,
                addressChanged: null,
            }
        }
        return {
            connected: true,
            text: TEXT.connected(connection.address ?? TEXT.notKnown, connection.port, formatTime(connection.since)),
            lastError,
            addressChanged: connection.addressChanged ? TEXT.addressChanged : null,
        }
    }

    /** `exit code <n>` or `signal <name>`. */
    export function exitText(exit: EpicWpAgentStateToolExit): string {
        if (exit.signal) {
            return `signal ${exit.signal}`
        }
        return exit.code === null ? 'no exit code' : `exit code ${exit.code}`
    }

    /**
     * The marks of what else is wrong, each only when it is: the tool is not running (with its last exit), the DB agent
     * does not answer, an old WPAgent runs for this machine, the agent runs on the simulator; and the page asking for the
     * state every 2 s while the stream is down (`polling`).
     */
    export function marksOf(state: EpicWpAgentState | null, polling = false): Mark[] {
        const marks: Mark[] = []
        if (state && !state.tool.running) {
            const exit = state.tool.lastExit
            marks.push({
                key: 'toolNotRunning',
                severity: 'error',
                text: TEXT.toolNotRunning + (exit ? TEXT.toolEnded(exitText(exit), formatTime(exit.at)) : ''),
            })
        }
        if (state && !state.db.ok) {
            // `ok: false` with no `checkedAt` is the time before the agent's first read, not a DB agent that does not answer.
            marks.push({
                key: 'dbDown',
                severity: 'warning',
                text: state.db.checkedAt === null ? TEXT.dbNotRead : TEXT.dbDown + (state.db.lastError ? `: ${state.db.lastError}` : ''),
            })
        }
        if (state?.oldAgent.active) {
            marks.push({ key: 'oldAgent', severity: 'error', text: TEXT.oldAgent })
        }
        if (state?.agent.mock) {
            marks.push({ key: 'simulator', severity: 'warning', text: TEXT.simulator })
        }
        if (polling) {
            marks.push({ key: 'streamDown', severity: 'neutral', text: TEXT.streamDown })
        }
        return marks
    }

    /** The note of the header while the command list cannot be read, with the text of the BFF; `null` otherwise. */
    export function commandsErrorOf(error: string | null): string | null {
        return error ? TEXT.commandsError(error) : null
    }

    /**
     * The buttons of the header: **Connect** (the function `Connect`) while not connected, **Reconnect** (`Connect` with
     * `force: true`) and **Disconnect** (the function `Disconnect`) while connected (#463). Each is disabled with the
     * reason of `EpicWpMachineAgent.whyFunctionCannotRun` (the agent is offline, another user holds the machine, the tool
     * is not running, a command is running, an old WPAgent runs, …); the functions need no command list.
     */
    export function connectionButtonsOf(
        agent: EpicWpAgentMachineState | null,
        me: SvtAuthUser | null,
    ): { connect: ButtonView; reconnect: ButtonView; disconnect: ButtonView } {
        const connected = !!agent?.state?.connection.connected
        const connect = Agent.whyFunctionCannotRun(EpicWpAgentFunction.Connect, agent, me)
        return {
            connect: { visible: !connected, disabledReason: connect },
            reconnect: { visible: connected, disabledReason: connect },
            disconnect: { visible: connected, disabledReason: Agent.whyFunctionCannotRun(EpicWpAgentFunction.Disconnect, agent, me) },
        }
    }

    /**
     * The session panel: nobody holds the machine (**Take control**); I hold it (**Release**, disabled while a command
     * runs); a process of my own user holds it (#459: **Take over** for every role, disabled while a command runs; no
     * **Release**, which the agent refuses to a manual client); another user holds it (**Take over**, only for `Expert`
     * and higher, disabled while a command runs). Every button is disabled while the agent is offline.
     */
    export function sessionOf(agent: EpicWpAgentMachineState | null, me: SvtAuthUser | null): SessionView {
        const hidden: ButtonView = { visible: false, disabledReason: null }
        const state = agent?.state ?? null
        if (!state) {
            return { kind: 'unknown', text: TEXT.sessionUnknown, takeControl: hidden, release: hidden, takeOver: hidden }
        }
        const offline = agent?.online ? null : Agent.TEXT.offline
        const busy = Agent.isBusy(state) ? Agent.runningText(state) : null
        const session = state.session
        if (!session) {
            return {
                kind: 'free',
                text: TEXT.nobodyHolds,
                takeControl: { visible: true, disabledReason: offline },
                release: hidden,
                takeOver: hidden,
            }
        }
        const since = formatTime(session.openedAt)
        if (Agent.isMySession(session, me)) {
            return {
                kind: 'mine',
                text: TEXT.youHold(session.process, since),
                takeControl: hidden,
                release: { visible: true, disabledReason: offline ?? busy },
                takeOver: hidden,
            }
        }
        if (Agent.isMyOtherProcess(session, me)) {
            return {
                kind: 'myProcess',
                text: TEXT.myProcessHolds(session.process, since),
                takeControl: hidden,
                release: hidden,
                takeOver: { visible: true, disabledReason: offline ?? busy },
            }
        }
        return {
            kind: 'other',
            text: TEXT.heldBy(Agent.holderName(session), session.process, since),
            takeControl: hidden,
            release: hidden,
            takeOver: { visible: Agent.canTakeOver(me, session), disabledReason: offline ?? busy },
        }
    }

    function valueText(value: string | number | null): string {
        return value === null || value === '' ? TEXT.notKnown : String(value)
    }

    /**
     * The machine facts of the copy, when there are any: X, Y, Z, the Z state, the work area, the die (column, row,
     * index of total) and the open project. `facts.errors` are shown apart. `[]` with no facts.
     */
    export function factRowsOf(facts: EpicWpAgentStateFacts | null): FactRow[] {
        if (!facts) {
            return []
        }
        const die = facts.waferMapDiePosition
        const index = facts.dieIndex === null ? null : `${facts.dieIndex} of ${valueText(facts.totalDiesNumber)}`
        const dieParts = [
            die ? `column ${die.colIndex}, row ${die.rowIndex}` : null,
            index,
        ].filter((part) => part !== null)
        return [
            { label: 'X', value: valueText(facts.x) },
            { label: 'Y', value: valueText(facts.y) },
            { label: 'Z', value: valueText(facts.z) },
            { label: 'Z state', value: valueText(facts.chuckZPositionState) },
            { label: 'Work area', value: valueText(facts.currentWorkingArea) },
            { label: 'Die', value: dieParts.length ? dieParts.join(', ') : TEXT.notKnown },
            { label: 'Open project', value: valueText(facts.projectName) },
        ]
    }

    /** The age of the copy: "read 12 s ago, after MoveChuckWide", or "not read yet". */
    export function factsAgeOf(facts: EpicWpAgentStateFacts | null, now: number): string {
        return facts ? TEXT.readAgo(ageText(facts.readAt, now), facts.after) : TEXT.notRead
    }

    /** The note under the facts while nobody holds the machine (the agent reads them only during a session); `null` otherwise. */
    export function lastCopyNoteOf(state: EpicWpAgentState | null): string | null {
        return state && !state.session ? TEXT.lastCopy : null
    }

    /** The loaded wafer: its serial number (or its id while the wafer is not read) and its orientation. */
    export function waferOf(setup: EpicWpAgentStateSetup | null, wafer: Pick<EpicWafer, 'id' | 'serialNumber'> | null): string {
        if (!setup) {
            return TEXT.setupNotKnown
        }
        if (!setup.wafer) {
            return TEXT.noWafer
        }
        const name = wafer?.id === setup.wafer.id ? wafer.serialNumber : `wafer ${setup.wafer.id}`
        return `${name}, ${TEXT.orientation(setup.wafer.orientation)}`
    }

    /** The installed probe card: its name (or its id while the card is not read) and its orientation. */
    export function probeCardOf(
        setup: EpicWpAgentStateSetup | null,
        probeCard: Pick<EpicWpProbeCard, 'id' | 'name'> | null,
    ): string {
        if (!setup) {
            return TEXT.setupNotKnown
        }
        if (!setup.probeCard) {
            return TEXT.noProbeCard
        }
        const name = probeCard?.id === setup.probeCard.id ? probeCard.name : `probe card ${setup.probeCard.id}`
        return `${name}, ${TEXT.orientation(setup.probeCard.orientation)}`
    }

    /**
     * "aligned at <time> for the project <projectName> (alignment project <alignmentProject>), die (<col>, <row>)", or "not
     * aligned". The project of the alignment is the one that the moves on the wafer need open (#463).
     */
    export function alignmentOf(alignment: EpicWpAgentStateAlignment | null): string {
        if (!alignment) {
            return TEXT.notAligned
        }
        const { alignedAt, projectName, alignmentProject, die } = alignment
        return TEXT.aligned(formatTime(alignedAt), projectName, alignmentProject, die.col, die.row)
    }

    /** The command in progress: "<command> since <time>", with "step <n> of <m>: <what>" when it has a progress. */
    export function operationOf(operation: EpicWpAgentStateOperation | null): OperationView {
        if (!operation) {
            return { text: TEXT.nothingRuns, progress: null }
        }
        const progress = operation.progress
        return {
            text: `${operation.command} since ${formatTime(operation.startedAt)}`,
            progress: progress ? `step ${progress.step} of ${progress.of}` + (progress.what ? `: ${progress.what}` : '') : null,
        }
    }

    /** The last result of the agent: "<command>: <status>", its message and its time; `null` without one. */
    export function lastResultOf(lastResult: EpicWpAgentStateLastResult | null): LastResultView | null {
        if (!lastResult) {
            return null
        }
        return {
            text: `${lastResult.command}: ${lastResult.status}`,
            message: lastResult.message || null,
            time: formatTime(lastResult.finishedAt),
        }
    }

    /** The last command of this visit, for the header: "<command>: <what became of it>". */
    export function activityOf(activity: Agent.Activity | null): ActivityView | null {
        if (!activity) {
            return null
        }
        const { command, message, warnings } = activity
        switch (activity.outcome) {
            case 'running':
                return { text: `${command}: running`, severity: 'info', warnings }
            case 'pending':
                return { text: `${command}: ${TEXT.resultPending}`, severity: 'info', warnings }
            case 'done': {
                const text = `${command}: ${activity.status ?? 'Success'}` + (message ? `: ${message}` : '')
                return { text, severity: 'success', warnings }
            }
            case 'failed':
                return { text: `${command}: ${message ?? activity.status ?? 'failed'}`, severity: 'error', warnings }
            case 'unknown':
                return { text: `${command}: ${Agent.TEXT.resultNotKnown}`, severity: 'warning', warnings }
        }
    }

}
