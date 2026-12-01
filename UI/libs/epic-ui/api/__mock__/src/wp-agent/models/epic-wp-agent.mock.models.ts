import { HttpErrorResponse } from '@angular/common/http'
import {
    EpicUserRole,
    EpicWpAgentCommand,
    EpicWpAgentHint,
    EpicWpAgentRequirement,
    EpicWpAgentState,
    EpicWpAgentStateFacts,
} from 'svt-ts-types'


/**
 * The data of the small WP agent of the mock mode ("Use Mock Data"): enough to show and try the page of a machine with
 * no backend. A demo, not a second agent: the agent and its own mock (`../WPAgentNext`, #441) are the reference.
 */
export namespace EpicWpAgentMock {

    /** A state event this often, as the agent sends one. */
    export const PERIOD_MS = 5000
    /** A command takes this long. */
    export const COMMAND_MS = 300
    /** The long command (`RunPTPA`) takes this long, in one step of progress per second. */
    export const LONG_COMMAND_STEPS = 5
    export const STEP_MS = 1000
    export const TOOL_VERSION = '0.1.0'
    export const AGENT_VERSION = '0.1.0'

    /** A user of another browser who holds `Prague WP` at the start, so that "held by another user" can be seen. */
    export const OTHER_USER = { userId: 99, userName: 'Mock Operator' } as const

    export const TEXT = {
        unknownCommand: (name: string) => `Unknown command: ${name}`,
        needsRole: (what: string, level: string, id: number, role: string) =>
            `${what} needs the role ${level}; user ${id} has the role ${role}`,
        needsSession: (what: string) => `${what} needs a session: take control first (OpenSession)`,
        heldBy: (name: string, process: string, since: string) => `The machine is held by ${name} (${process}) since ${since}`,
        running: (what: string, since: string) => `${what} is running since ${since}: wait for it to end`,
        notConnected: 'Not connected to the machine: run Initialize first',
        noSessionOpen: 'No session is open',
        notLoggedIn: 'Unauthorized',
    } as const

    const requires = (...keys: EpicWpAgentRequirement[]) => [EpicWpAgentRequirement.User, EpicWpAgentRequirement.Role, ...keys]
    const { Session, ToolRunning, Idle, MachineRecord, NoOldAgent, Connected } = EpicWpAgentRequirement

    /** A few commands of the agent's list, with the agent's rules (`requires`, `hints`). */
    export function getCommands(): EpicWpAgentCommand[] {
        const base = { params: {}, hints: [] as EpicWpAgentHint[], long: false, movesChuck: false }
        return [
            {
                ...base,
                name: 'Initialize',
                origin: 'agent',
                group: 'Connection',
                summary: 'Connect to the machine, at the address of its record',
                level: EpicUserRole.User,
                changesMachine: true,
                needsConnection: false,
                params: { force: { type: 'boolean', required: false, default: false } },
                requires: requires(Session, ToolRunning, Idle, MachineRecord, NoOldAgent),
            },
            {
                ...base,
                name: 'Disconnect',
                origin: 'agent',
                group: 'Connection',
                summary: 'Give the machine back to its own screen',
                level: EpicUserRole.User,
                changesMachine: true,
                needsConnection: false,
                requires: requires(Session, ToolRunning, Idle),
            },
            {
                ...base,
                name: 'ShowStatus',
                origin: 'tool',
                group: 'Connection',
                summary: 'Read the machine now',
                level: EpicUserRole.User,
                changesMachine: false,
                needsConnection: false,
                params: { facts: { type: 'boolean', required: false, default: true } },
                requires: requires(ToolRunning, Idle),
            },
            {
                ...base,
                name: 'MoveChuckSeparation',
                origin: 'tool',
                group: 'Chuck',
                summary: 'Move the chuck to separation',
                level: EpicUserRole.User,
                changesMachine: true,
                needsConnection: true,
                requires: requires(Session, ToolRunning, Idle, NoOldAgent, Connected),
            },
            {
                ...base,
                name: 'MoveChuckWide',
                origin: 'tool',
                group: 'Chuck',
                summary: 'Move the chuck to the probing area',
                level: EpicUserRole.Expert,
                changesMachine: true,
                movesChuck: true,
                needsConnection: true,
                requires: requires(Session, ToolRunning, Idle, NoOldAgent, Connected),
                hints: [EpicWpAgentHint.Separation],
            },
            {
                ...base,
                name: 'RunPTPA',
                origin: 'tool',
                group: 'Project and alignment',
                summary: 'Run the probe-to-pad alignment (takes five seconds here)',
                level: EpicUserRole.Expert,
                changesMachine: true,
                movesChuck: true,
                long: true,
                needsConnection: true,
                requires: requires(Session, ToolRunning, Idle, NoOldAgent, Connected),
                hints: [EpicWpAgentHint.Separation],
            },
        ]
    }

    /**
     * A whole state document of a machine with no session and no connection: the tool runs, the DB was read, nothing
     * is loaded. `change` replaces whole top-level keys; `unmet` and `hints` follow (`withDerived`) unless `change` has
     * them. For the mock agent and the specs.
     */
    export function newState(change: Partial<EpicWpAgentState> = {}, now = new Date().toISOString()): EpicWpAgentState {
        const derived = withDerived({
            wpMachineName: 'CERN WP',
            seq: 1,
            sentAt: now,
            agent: { version: AGENT_VERSION, startedAt: now, mock: true },
            db: { ok: true, lastError: null, checkedAt: now },
            machine: { id: 1, address: '192.0.2.10', port: 35555 },
            oldAgent: { active: false, seenAt: null },
            tool: { running: true, version: TOOL_VERSION, startedAt: now, restarts: 0, lastExit: null },
            connection: { connected: false, address: null, port: null, since: null, addressChanged: false, lastError: null },
            session: null,
            operation: null,
            lastResult: null,
            setup: { wafer: null, probeCard: null },
            alignment: null,
            facts: null,
            unmet: [],
            hints: [],
            ...change,
        })
        return { ...derived, unmet: change.unmet ?? derived.unmet, hints: change.hints ?? derived.hints }
    }

    /** The facts after `Initialize`, as the agent's mock machine has them. */
    export function initialFacts(readAt: string, after: string): EpicWpAgentStateFacts {
        return {
            readAt,
            after,
            x: 1000,
            y: -2000,
            z: 9800,
            chuckZPositionState: 'In Default',
            currentWorkingArea: 'OffAxis',
            cameraMountPoint: 'OffAxisCamera',
            waferMapDiePosition: { colIndex: 0, rowIndex: 0 },
            dieIndex: 46,
            totalDiesNumber: 180,
            projectName: '',
            errors: [],
        }
    }

    /** The derived keys of the state: `unmet` and `hints`, as the agent works them out. */
    export function withDerived(state: EpicWpAgentState): EpicWpAgentState {
        const unmet: EpicWpAgentState['unmet'] = []
        if (!state.tool.running) {
            unmet.push(EpicWpAgentRequirement.ToolRunning)
        }
        if (!state.connection.connected) {
            unmet.push(EpicWpAgentRequirement.Connected)
        }
        if (state.operation) {
            unmet.push(EpicWpAgentRequirement.Idle)
        }
        if (!state.setup?.wafer?.loadId) {
            unmet.push(EpicWpAgentRequirement.WaferLoaded)
        }
        if (!state.alignment) {
            unmet.push(EpicWpAgentRequirement.Aligned)
        }
        const hints = state.facts && state.facts.chuckZPositionState !== 'In Separation' ? [EpicWpAgentHint.Separation] : []
        return { ...state, unmet, hints }
    }

    /** The error body of the BFF for a status of the agent. */
    export function httpError(status: number, message: string): HttpErrorResponse {
        return new HttpErrorResponse({
            status,
            statusText: 'Mock agent',
            error: { statusCode: status, message },
        })
    }

}
