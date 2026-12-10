import { HttpErrorResponse } from '@angular/common/http'
import {
    SvtUserRole,
    EpicWpAgentCommand,
    EpicWpAgentCommandParam,
    EpicWpAgentCommandParamType,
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
    /** The long commands (`RunPTPA`, `InitProbing`) take this long, in one step of progress per second. */
    export const LONG_COMMAND_STEPS = 5
    export const STEP_MS = 1000
    /** `_Wait` answers `202` (still running) after this long, as the BFF does after 20 s, and ends after its `seconds`. */
    export const PENDING_AFTER_MS = 2000
    /** The command that answers `202` and finishes later. */
    export const PENDING_COMMAND = '_Wait'
    /** The die map of the mock: columns -6 to 3, rows -4 to 13 (as the agent's mock and the tool's simulator). */
    export const DIE_RANGE = { colMin: -6, colMax: 3, rowMin: -4, rowMax: 13 } as const
    export const TOOL_VERSION = '0.1.0'
    export const AGENT_VERSION = '0.1.0'

    /** A user of another browser who holds `Prague WP` at the start, so that "held by another user" can be seen. */
    export const OTHER_USER = { userId: 99, userName: 'Mock Operator' } as const

    /**
     * The one process that the agent shares among the clients of its owner (#459). A session with another process is
     * exclusive: the page, a manual client, cannot send into it.
     */
    export const MANUAL_PROCESS = 'Manual'

    export const TEXT = {
        unknownCommand: (name: string) => `Unknown command: ${name}`,
        needsRole: (what: string, level: string, id: number, role: string) =>
            `${what} needs the role ${level}; user ${id} has the role ${role}`,
        needsSession: (what: string) => `${what} needs a session: take control first (OpenSession)`,
        heldBy: (name: string, process: string, since: string) => `The machine is held by ${name} (${process}) since ${since}`,
        needsSessionId: (name: string, process: string, since: string) =>
            `The machine is held by ${name} (${process}) since ${since}: a request for that session carries its sessionId. `
            + 'To work by hand, take it over (TakeOverSession)',
        ownSessionHeld: (name: string, process: string, since: string) =>
            `The machine is held by ${name} (${process}) since ${since}: wait until that session is closed, or take it over `
            + '(TakeOverSession)',
        running: (what: string, since: string) => `${what} is running since ${since}: wait for it to end`,
        notConnected: 'Not connected to the machine: run Initialize first',
        noSessionOpen: 'No session is open',
        notLoggedIn: 'Unauthorized',
        noWafer: (name: string) => `No wafer is recorded as loaded on ${name}: record it first (SetLoadedWafer)`,
        notAligned: 'The loaded wafer is not aligned: run InitProbing first',
        orientationRequired: 'orientation is required with a wafer: North, East, South or West',
        badOrientation: 'orientation must be a text (North, East, South or West), or null',
        unknownParam: (name: string, command: string) => `Unknown parameter '${name}' for ${command}`,
        missingParam: (name: string, command: string) => `Missing required parameter '${name}' for ${command}`,
        wrongType: (name: string, type: string) => `Invalid type for '${name}': expected ${type}`,
        notAChoice: (name: string, value: unknown, choices: unknown[]) =>
            `Invalid value for '${name}': ${String(value)} (allowed: ${choices.map(String).join(', ')})`,
        belowMinimum: (name: string, value: number, minimum: number) =>
            `Invalid value for '${name}': ${value} is below the minimum ${minimum}`,
        aboveMaximum: (name: string, value: number, maximum: number) =>
            `Invalid value for '${name}': ${value} is above the maximum ${maximum}`,
        contactOutsideProbingArea: (area: string) => `Contact only in the probing area (SENTIO reports '${area}'): run MoveChuckWide first`,
        dieNotOnMap: (command: string, col: number, row: number) =>
            `${command} failed: The die (${col}, ${row}) is not on the wafer map (columns ${DIE_RANGE.colMin} to ${DIE_RANGE.colMax}, `
            + `rows ${DIE_RANGE.rowMin} to ${DIE_RANGE.rowMax})`,
    } as const

    const requires = (...keys: EpicWpAgentRequirement[]) => [EpicWpAgentRequirement.User, EpicWpAgentRequirement.Role, ...keys]
    const { Session, ToolRunning, Idle, MachineRecord, NoOldAgent, Connected, WaferLoaded, Aligned } = EpicWpAgentRequirement
    /** The keys of a tool command that changes the machine and needs the connection. */
    const changes = (...more: EpicWpAgentRequirement[]) => requires(Session, ToolRunning, Idle, NoOldAgent, Connected, ...more)

    /**
     * A part of the agent's list with the agent's rules (`requires`, `hints`): a command of each group and of each type
     * of parameter, the two rules of the setup (a move to a die needs an alignment, which `InitProbing` records and a new
     * wafer resets), two long commands with a progress, and `_Wait`, which answers `202` and ends later. `Echo` has an
     * `object` parameter and one of a type that the page does not know (the tool has neither today).
     */
    export function getCommands(): EpicWpAgentCommand[] {
        const base = { params: {}, hints: [] as EpicWpAgentHint[], long: false, movesChuck: false }
        return [
            {
                ...base,
                name: 'Initialize',
                origin: 'agent',
                group: 'Connection',
                summary: 'Connect to the machine, at the address of its record',
                level: SvtUserRole.User,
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
                level: SvtUserRole.User,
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
                level: SvtUserRole.User,
                changesMachine: false,
                needsConnection: false,
                params: { facts: { type: 'boolean', required: false, default: true } },
                requires: requires(ToolRunning, Idle),
            },
            {
                ...base,
                name: 'RestartTool',
                origin: 'agent',
                group: 'Connection',
                summary: 'End the tool process and start it again, also while a command runs: the way out when the tool hangs',
                level: SvtUserRole.Developer,
                changesMachine: false,
                needsConnection: false,
                requires: requires(),
            },
            {
                ...base,
                name: 'InitProbing',
                origin: 'tool',
                group: 'Project and alignment',
                summary: 'Prepare the probing and align the wafer (takes five seconds here): records the alignment',
                level: SvtUserRole.User,
                changesMachine: true,
                long: true,
                needsConnection: true,
                params: {
                    projectName: { type: 'string', required: true, description: 'the project of the measurement' },
                    alignmentProject: {
                        type: 'string',
                        required: true,
                        description: 'the project to align with (the same name when the project aligns on itself)',
                    },
                    align_die_col: { type: 'integer', required: false, default: -1, description: 'the column of the die to align on' },
                    align_die_row: { type: 'integer', required: false, default: 1, description: 'the row of the die to align on' },
                },
                requires: changes(WaferLoaded),
            },
            {
                ...base,
                name: 'RunPTPA',
                origin: 'tool',
                group: 'Project and alignment',
                summary: 'Run the probe-to-pad alignment (takes five seconds here)',
                level: SvtUserRole.Expert,
                changesMachine: true,
                movesChuck: true,
                long: true,
                needsConnection: true,
                requires: changes(),
                hints: [EpicWpAgentHint.Separation],
            },
            {
                ...base,
                name: 'SetPTPA',
                origin: 'tool',
                group: 'Project and alignment',
                summary: 'Switch PTPA (probe tip to pad alignment) on or off',
                level: SvtUserRole.Expert,
                changesMachine: true,
                movesChuck: true,
                needsConnection: true,
                params: { enable: { type: 'boolean', required: true, description: 'true: on, false: off' } },
                requires: changes(),
                hints: [EpicWpAgentHint.Separation],
            },
            {
                ...base,
                name: 'MoveChuckContact',
                origin: 'tool',
                group: 'Chuck',
                summary: 'Move the chuck up to contact; only in the probing area (run MoveChuckWide first)',
                level: SvtUserRole.User,
                changesMachine: true,
                needsConnection: true,
                requires: changes(WaferLoaded),
                hints: [EpicWpAgentHint.ProbingArea],
            },
            {
                ...base,
                name: 'MoveChuckSeparation',
                origin: 'tool',
                group: 'Chuck',
                summary: 'Move the chuck to separation',
                level: SvtUserRole.User,
                changesMachine: true,
                needsConnection: true,
                requires: changes(),
            },
            {
                ...base,
                name: 'MoveChuckWide',
                origin: 'tool',
                group: 'Chuck',
                summary: 'Move the chuck to the probing area',
                level: SvtUserRole.Expert,
                changesMachine: true,
                movesChuck: true,
                needsConnection: true,
                requires: changes(),
                hints: [EpicWpAgentHint.Separation],
            },
            {
                ...base,
                name: 'MoveChuckRowColumn',
                origin: 'tool',
                group: 'Die',
                summary: 'Move to a die by its column and row (the off-axis area first)',
                level: SvtUserRole.Expert,
                changesMachine: true,
                movesChuck: true,
                needsConnection: true,
                params: {
                    col: { type: 'integer', required: true, description: 'the column of the die' },
                    row: { type: 'integer', required: true, description: 'the row of the die' },
                    subsite: { type: 'integer', required: false, default: 0, description: 'kept in the reply; not sent to the machine' },
                },
                requires: changes(WaferLoaded, Aligned),
                hints: [EpicWpAgentHint.Separation],
            },
            {
                ...base,
                name: 'MoveChuckXY',
                origin: 'tool',
                group: 'XY moves',
                summary: 'Move the chuck in X and Y (µm): Zero sets the position, Relative adds to it, Center is the center plus (x, y)',
                level: SvtUserRole.Developer,
                changesMachine: true,
                movesChuck: true,
                needsConnection: true,
                params: {
                    x: { type: 'number', required: true, description: 'µm' },
                    y: { type: 'number', required: true, description: 'µm' },
                    position: {
                        type: 'string',
                        required: true,
                        choices: ['Zero', 'Relative', 'Center'],
                        description: 'the reference of x and y',
                    },
                },
                requires: changes(),
                hints: [EpicWpAgentHint.Separation],
            },
            {
                ...base,
                name: 'MoveChuckZ',
                origin: 'tool',
                group: 'Heights',
                summary: 'Move the chuck to the height z (µm, Zero reference)',
                level: SvtUserRole.Developer,
                changesMachine: true,
                movesChuck: true,
                needsConnection: true,
                params: {
                    z: { type: 'number', required: true, minimum: 0, maximum: 20000, description: 'µm, Zero reference: the height' },
                },
                requires: changes(),
                hints: [EpicWpAgentHint.Separation],
            },
            {
                ...base,
                name: 'Echo',
                origin: 'tool',
                group: 'Other',
                summary: 'Give the parameters back (mock only): a JSON object, and a type that the page does not know',
                level: SvtUserRole.User,
                changesMachine: false,
                needsConnection: false,
                params: {
                    data: { type: 'object', required: true, description: 'any JSON object' },
                    // A type that the contract does not name: the page must still show a field for it (a text of JSON).
                    items: { type: 'array' as unknown as EpicWpAgentCommandParamType, required: false, description: 'any JSON value' },
                },
                requires: requires(ToolRunning, Idle),
            },
            {
                ...base,
                name: PENDING_COMMAND,
                origin: 'tool',
                group: 'Testing',
                summary: 'Wait (mock only): the answer is 202 after 2 s, the result comes with the state',
                level: SvtUserRole.User,
                changesMachine: false,
                long: true,
                needsConnection: false,
                params: {
                    seconds: { type: 'integer', required: false, default: 10, minimum: 3, maximum: 60, description: 'how long it runs' },
                },
                requires: requires(ToolRunning, Idle),
            },
        ]
    }

    /**
     * The tool's check of the parameters, with its texts (`400`): an unknown key, a missing required one, a wrong type,
     * a value that is not one of the choices, a value out of its limits. `null` when they pass. A type that the contract
     * does not name takes any value.
     */
    export function checkParams(command: EpicWpAgentCommand, params: Record<string, unknown>): string | null {
        for (const key of Object.keys(params)) {
            if (!(key in command.params)) {
                return TEXT.unknownParam(key, command.name)
            }
        }
        for (const [name, param] of Object.entries(command.params)) {
            const value = params[name]
            if (value === undefined || value === null) {
                if (param.required) {
                    return TEXT.missingParam(name, command.name)
                }
                continue
            }
            const refusal = checkValue(name, param, value)
            if (refusal) {
                return refusal
            }
        }
        return null
    }

    /**
     * The body of a setup call has the key `orientation`, a text or `null` (the agent's first check since #433: a missing
     * key is a `400`, although its value may be `null`).
     */
    export function hasOrientationKey(request: object): boolean {
        const orientation = (request as { orientation?: unknown }).orientation
        return 'orientation' in request && (orientation === null || typeof orientation === 'string')
    }

    function checkValue(name: string, param: EpicWpAgentCommandParam, value: unknown): string | null {
        const typeOk: Record<string, boolean> = {
            string: typeof value === 'string',
            number: typeof value === 'number' && Number.isFinite(value),
            integer: typeof value === 'number' && Number.isInteger(value),
            boolean: typeof value === 'boolean',
            object: typeof value === 'object' && !Array.isArray(value),
        }
        if (typeOk[param.type] === false) {
            return TEXT.wrongType(name, param.type)
        }
        if (param.choices && !param.choices.includes(value)) {
            return TEXT.notAChoice(name, value, param.choices)
        }
        if (typeof value === 'number' && param.minimum !== undefined && value < param.minimum) {
            return TEXT.belowMinimum(name, value, param.minimum)
        }
        if (typeof value === 'number' && param.maximum !== undefined && value > param.maximum) {
            return TEXT.aboveMaximum(name, value, param.maximum)
        }
        return null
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
        return { ...state, unmet, hints: hintsOf(state) }
    }

    /**
     * The hints of the state, by the agent's rule, while connected and with facts: `separation` unless the chuck is
     * `In Separation`, or `In Default` at the off-axis camera; `probingArea` outside the probing area.
     */
    export function hintsOf(state: EpicWpAgentState): EpicWpAgentHint[] {
        const facts = state.facts
        if (!state.connection.connected || !facts) {
            return []
        }
        const hints: EpicWpAgentHint[] = []
        const inSeparation = facts.chuckZPositionState === 'In Separation'
            || (facts.chuckZPositionState === 'In Default' && facts.cameraMountPoint === 'OffAxisCamera')
        if (!inSeparation) {
            hints.push(EpicWpAgentHint.Separation)
        }
        if (facts.currentWorkingArea !== 'Probing') {
            hints.push(EpicWpAgentHint.ProbingArea)
        }
        return hints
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
