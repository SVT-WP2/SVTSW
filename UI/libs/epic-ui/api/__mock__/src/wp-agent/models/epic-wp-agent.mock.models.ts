import { HttpErrorResponse, HttpStatusCode } from '@angular/common/http'
import {
    SvtUserRole,
    EpicWpAgentCommand,
    EpicWpAgentCommandParam,
    EpicWpAgentCommandParamType,
    EpicWpAgentFunction,
    EpicWpAgentFunctionRule,
    EpicWpAgentHint,
    EpicWpAgentRequirement,
    EpicWpAgentState,
    EpicWpAgentStateFacts,
    EpicWpProject,
    parseEpicWpDie,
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
    /**
     * The command that closes the project on the machine (mock only), as a person at the SENTIO screen may do, as `_Mock
     * closeProject` of the agent's mock: a function that needs an open project is refused until an alignment opens one.
     */
    export const CLOSE_PROJECT_COMMAND = '_CloseProject'
    /** The steps of `AlignLoadedWafer` (the agent's mock: 7, and 2 more when the alignment project is another one). */
    export const ALIGN_STEPS = 7
    export const ALIGN_STEPS_OTHER_PROJECT = 9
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
            `${what} needs the role ${level}; user ${id} has the role ${role}: ask a user with the role ${level} or higher`,
        needsSession: (what: string) => `${what} needs a session: take control first (OpenSession)`,
        heldBy: (name: string, process: string, since: string) => `The machine is held by ${name} (${process}) since ${since}`,
        needsSessionId: (name: string, process: string, since: string) =>
            `The machine is held by ${name} (${process}) since ${since}: a request for that session carries its sessionId. `
            + 'To work by hand, take it over (TakeOverSession)',
        ownSessionHeld: (name: string, process: string, since: string) =>
            `The machine is held by ${name} (${process}) since ${since}: wait until that session is closed, or take it over `
            + '(TakeOverSession)',
        running: (what: string, since: string) => `${what} is running since ${since}: wait for it to end`,
        notConnected: 'Not connected to the machine: connect first (Connect)',
        noSessionOpen: 'No session is open',
        notLoggedIn: 'Unauthorized',
        noWafer: (name: string) => `No wafer is recorded as loaded on ${name}: record it first (SetLoadedWafer)`,
        notAligned: 'The loaded wafer is not aligned: align it first (AlignLoadedWafer)',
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
        // The functions (#462), with the texts of the agent (`svt-wp-agent-next-function-rules.ts`).
        badProjectId: 'wpProjectId must be a positive integer: the id of a WP project',
        badDie: 'MoveToDie takes col and row, or a label',
        projectNotRead: (reason: string) => `The open project could not be read from the machine: ${reason}. Nothing was moved`,
        projectNotReported: 'SENTIO did not report it',
        noProjectOpen: 'No project is open on the machine, so the heights of the chuck are not known. An Expert opens one by aligning '
            + 'the wafer (AlignLoadedWafer)',
        otherProjectOpen: (open: string, aligned: string) =>
            `The machine has the project ${open} open, not ${aligned}, the project of the recorded alignment: align the wafer again `
            + '(AlignLoadedWafer)',
        dbDoesNotAnswer: (reason: string) => `The DB agent does not answer: ${reason}`,
        noProject: (id: number) => `The DB has no WP project ${id}`,
        otherMachine: (name: string, machine: string) => `The project ${name} is of another machine: pick a project of ${machine}`,
        waferNotInDb: (id: number) => `The loaded wafer ${id} is not in the DB: record the wafer again (SetLoadedWafer)`,
        otherWaferType: (name: string) =>
            `The project ${name} is for another wafer type than the loaded wafer: pick a project of its wafer type`,
        otherOrientation: (name: string, project: string, wafer: string) =>
            `The project ${name} is for the orientation ${project}; the loaded wafer is recorded with ${wafer}: pick a project of that `
            + 'orientation, or record the wafer again (SetLoadedWafer)',
        noOrientation: 'none',
        badAlignmentDie: (name: string, value: string) =>
            `The project ${name} has no valid alignment die ("${value}"): correct the project (col,row)`,
        noAlignmentProject: (name: string) => `The project ${name} has no alignment project: set it in the project`,
        // The tool, for `MoveToDie` (its `MoveChuckRowColumn`), as the agent's mock.
        notTheOpenProject: (project: string, open: string) =>
            `projectName '${project}' is not the open project '${open}': open it first (OpenProject)`,
        noDieMaps: (label: string) => `The mock agent has no die maps: give col and row instead of the label '${label}'`,
        dieNotOnMap: (command: string, col: number, row: number) =>
            `${command} failed: The die (${col}, ${row}) is not on the wafer map (columns ${DIE_RANGE.colMin} to ${DIE_RANGE.colMax}, `
            + `rows ${DIE_RANGE.rowMin} to ${DIE_RANGE.rowMax})`,
    } as const

    const requires = (...keys: EpicWpAgentRequirement[]) => [EpicWpAgentRequirement.User, EpicWpAgentRequirement.Role, ...keys]
    const { Session, ToolRunning, Idle, NoOldAgent, Connected, WaferLoaded, Aligned } = EpicWpAgentRequirement
    /** The keys of a tool command that changes the machine and needs the connection. */
    const changes = (...more: EpicWpAgentRequirement[]) => requires(Session, ToolRunning, Idle, NoOldAgent, Connected, ...more)

    /**
     * A part of the agent's list with the agent's rules (`requires`, `hints`, the level): a command of each group and of
     * each type of parameter, the two rules of the setup (a move to a die needs an alignment, which `InitProbing` records
     * and a new wafer resets), two long commands with a progress, and `_Wait`, which answers `202` and ends later. `Echo`
     * has an `object` parameter and one of a type that the page does not know (the tool has neither today). As in the
     * agent since #464: a command of the tool needs at least `Expert` (the higher of its own level and `Expert`), and the
     * list has no `Initialize` and no `Disconnect` (the functions `Connect` and `Disconnect` do that); `RestartTool` is
     * the one command of the agent.
     */
    export function getCommands(): EpicWpAgentCommand[] {
        const base = { params: {}, hints: [] as EpicWpAgentHint[], long: false, movesChuck: false }
        return [
            {
                ...base,
                name: 'ShowStatus',
                origin: 'tool',
                group: 'Connection',
                summary: 'Read the machine now',
                level: SvtUserRole.Expert,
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
                name: 'OpenProject',
                origin: 'tool',
                group: 'Project and alignment',
                summary: 'Open a SENTIO project (SENTIO restores its heights)',
                level: SvtUserRole.Expert,
                changesMachine: true,
                movesChuck: true,
                needsConnection: true,
                params: { projectName: { type: 'string', required: true, description: 'the name of the SENTIO project' } },
                requires: changes(),
                hints: [EpicWpAgentHint.Separation],
            },
            {
                ...base,
                name: 'InitProbing',
                origin: 'tool',
                group: 'Project and alignment',
                summary: 'Prepare the probing and align the wafer (takes five seconds here): records the alignment',
                level: SvtUserRole.Expert,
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
                level: SvtUserRole.Expert,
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
                level: SvtUserRole.Expert,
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
                level: SvtUserRole.Expert,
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
                name: CLOSE_PROJECT_COMMAND,
                origin: 'tool',
                group: 'Testing',
                summary: 'Close the project on the machine (mock only), as a person at the SENTIO screen may: a move is then refused',
                // A command of the tool needs at least `Expert`, the rule of the list (#464).
                level: SvtUserRole.Expert,
                changesMachine: false,
                needsConnection: false,
                requires: requires(ToolRunning, Idle),
            },
            {
                ...base,
                name: PENDING_COMMAND,
                origin: 'tool',
                group: 'Testing',
                summary: 'Wait (mock only): the answer is 202 after 2 s, the result comes with the state',
                level: SvtUserRole.Expert,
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
     * The keys of a function (#462), as the agent checks them before anything else (`svtWpAgentNextFunctionParamsOf`): a
     * key that is not `requestId` nor one of the function is `Unknown parameter`; `force` of `Connect` a boolean (or
     * absent, or `null`); `wpProjectId` of `AlignLoadedWafer` an integer from 1 to 2147483647; `MoveToDie` `col` and `row`
     * (integers) without `label`, or a `label` (not blank) without them. The text of the refusal (`400`), or `null`.
     */
    export function functionParamsRefusal(
        rule: Pick<EpicWpAgentFunctionRule, 'name' | 'params'>,
        data: Record<string, unknown>,
    ): string | null {
        for (const key of Object.keys(data)) {
            if (key !== 'requestId' && !rule.params.includes(key)) {
                return TEXT.unknownParam(key, rule.name)
            }
        }
        const has = (key: string) => data[key] !== undefined
        switch (rule.name) {
            case EpicWpAgentFunction.Connect: {
                const force = data['force']
                return force === undefined || force === null || typeof force === 'boolean' ? null : TEXT.wrongType('force', 'boolean')
            }
            case EpicWpAgentFunction.AlignLoadedWafer: {
                const id = data['wpProjectId']
                return typeof id === 'number' && Number.isInteger(id) && id >= 1 && id <= 2147483647 ? null : TEXT.badProjectId
            }
            case EpicWpAgentFunction.MoveToDie: {
                const byDie = !has('label') && Number.isInteger(data['col']) && Number.isInteger(data['row'])
                const label = data['label']
                const byLabel = !has('col') && !has('row') && typeof label === 'string' && label.trim() !== ''
                return byDie || byLabel ? null : TEXT.badDie
            }
            default:
                return null
        }
    }

    /** What the fit of a project needs: the project, the wafer type of the loaded wafer, the machine, the loaded wafer. */
    export type AlignmentInput = {
        wpProjectId: number
        project: EpicWpProject | null
        /** The wafer type of the loaded wafer, as the DB has it; `null` when the DB has no such wafer. */
        waferTypeId: number | null
        machine: { id: number; name: string }
        loaded: { id: number; orientation: string | null }
    }

    /**
     * Whether a WP project fits the loaded wafer for `AlignLoadedWafer`, by the agent's rule and in its order
     * (`svtWpAgentNextAlignmentFit`): no such project (404); a project of another machine, the wafer not in the DB,
     * another wafer type, another orientation (compared exactly after trimming; none never fits), an alignment die that is
     * not a die, no alignment project (each 409). Else the parameters of `InitProbing`.
     */
    export function alignmentOf(
        input: AlignmentInput,
    ): { ok: true; params: Record<string, unknown>; steps: number } | { ok: false; code: number; message: string } {
        const { project, machine, loaded } = input
        if (!project) {
            return { ok: false, code: HttpStatusCode.NotFound, message: TEXT.noProject(input.wpProjectId) }
        }
        const conflict = (message: string) => ({ ok: false as const, code: HttpStatusCode.Conflict, message })
        const name = project.name
        if (project.wpMachineId !== machine.id) {
            return conflict(TEXT.otherMachine(name, machine.name))
        }
        if (input.waferTypeId === null) {
            return conflict(TEXT.waferNotInDb(loaded.id))
        }
        if (project.waferTypeId !== input.waferTypeId) {
            return conflict(TEXT.otherWaferType(name))
        }
        const projectOrientation = project.orientation?.trim() || null
        const waferOrientation = loaded.orientation?.trim() || null
        if (!projectOrientation || !waferOrientation || projectOrientation !== waferOrientation) {
            return conflict(TEXT.otherOrientation(name, projectOrientation ?? TEXT.noOrientation, waferOrientation ?? TEXT.noOrientation))
        }
        const die = parseEpicWpDie(project.alignmentDie ?? '')
        if (!die) {
            return conflict(TEXT.badAlignmentDie(name, project.alignmentDie ?? ''))
        }
        const alignmentProject = project.alignmentProjectName?.trim()
        if (!alignmentProject) {
            return conflict(TEXT.noAlignmentProject(name))
        }
        return {
            ok: true,
            params: { projectName: name, alignmentProject, align_die_col: die.col, align_die_row: die.row },
            steps: alignmentProject.toLowerCase() === name.trim().toLowerCase() ? ALIGN_STEPS : ALIGN_STEPS_OTHER_PROJECT,
        }
    }

    /**
     * The read of the open project before a move (the agent's `svtWpAgentNextOpenProjectRefusal`): `facts` of the read,
     * and the project of the recorded alignment when the function needs that one (`null`: any project will do). The
     * refusal, or `null` when the move may be sent: `projectName` not read (503), none open (409), another one than the
     * project of the alignment (409).
     */
    export function openProjectRefusal(
        facts: Pick<EpicWpAgentStateFacts, 'projectName' | 'errors'> | null,
        aligned: string | null,
    ): { code: number; message: string } | null {
        const open = facts?.projectName
        if (typeof open !== 'string') {
            const reason = facts?.errors.find((error) => error.startsWith('get_project')) ?? facts?.errors[0] ?? TEXT.projectNotReported
            return { code: HttpStatusCode.ServiceUnavailable, message: TEXT.projectNotRead(reason.trim().replace(/\.+$/, '')) }
        }
        if (open.trim() === '') {
            return { code: HttpStatusCode.Conflict, message: TEXT.noProjectOpen }
        }
        if (aligned !== null && !isSameProject(open, aligned)) {
            return { code: HttpStatusCode.Conflict, message: TEXT.otherProjectOpen(open, aligned) }
        }
        return null
    }

    /**
     * Two names are the same project by the rule of the tool, as the agent compares them: trimmed, without case, and a
     * `.trex` at the end of SENTIO's answer dropped.
     */
    export function isSameProject(reported: string, given: string): boolean {
        const name = reported.trim().replace(/\.trex$/i, '')
        return name.trim().toLowerCase() === given.trim().toLowerCase()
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

    /** The facts after a connect (the function `Connect`, the tool's `Initialize`), as the agent's mock machine has them. */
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
     * `In Separation`, or `In Default` at the off-axis camera; `probingArea` outside the probing area; `openProject` while
     * the copy says that no project is open (an empty or blank `projectName`; `null`, not read, says nothing).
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
        if (facts.projectName !== null && facts.projectName.trim() === '') {
            hints.push(EpicWpAgentHint.OpenProject)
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
