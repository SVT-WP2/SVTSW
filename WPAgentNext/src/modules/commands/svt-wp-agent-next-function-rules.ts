import {
    EpicWpAgentFunction,
    EpicWpAgentFunctionRule,
    EpicWpProject,
    parseEpicWpDie,
} from 'svt-ts-types'


/**
 * The rules of the functions (#462) that the agent and the mock agent share, each one pure function with its texts, so
 * that the two cannot drift. The table of the functions (level, `requires`, hints, the open project) is
 * `EPIC_WP_AGENT_FUNCTIONS` of `svt-ts-types`, the one place for the agent, the mock and the page.
 */

/** The texts of the functions, word for word as #462 gives them. Every refusal says what to do next. */
export const SVT_WP_AGENT_NEXT_FUNCTION_TEXT = {
    // The data of a function (400)
    unknownParam: (name: string, fn: string) => `Unknown parameter '${name}' for ${fn}`,
    wrongType: (name: string, type: string) => `Invalid type for '${name}': expected ${type}`,
    badProjectId: 'wpProjectId must be a positive integer: the id of a WP project',
    badDie: 'MoveToDie takes col and row, or a label',
    // The open project
    projectNotRead: (reason: string) =>
        `The open project could not be read from the machine: ${reason.trim().replace(/\.+$/, '')}. Nothing was moved`,
    noProjectOpen: 'No project is open on the machine, so the heights of the chuck are not known. An Expert opens one by aligning '
        + 'the wafer (AlignLoadedWafer)',
    otherProjectOpen: (open: string, aligned: string) =>
        `The machine has the project ${open} open, not ${aligned}, the project of the recorded alignment: align the wafer again `
        + '(AlignLoadedWafer)',
    /** Why the project could not be read, when the facts have neither `projectName` nor an error of its query. */
    projectNotReported: 'SENTIO did not report it',
    noFacts: 'the reply of ShowStatus has no facts',
    // AlignLoadedWafer
    dbDoesNotAnswer: (reason: string) => `The DB agent does not answer: ${reason}`,
    dbAnswered: (status: string, message: string) => `The DB agent answered ${status}${message ? `: ${message}` : ''}`,
    dbUnreadable: 'The DB agent sent data that the agent cannot read',
    noProject: (id: number) => `The DB has no WP project ${id}`,
    /** The record of the machine went away between the checks and the reads of `AlignLoadedWafer` (a read of the DB). */
    noMachineRecord: (name: string) =>
        `The DB has no record of the WP machine ${name} any more: nothing was sent. Check the machine in the DB, then align again`,
    otherMachine: (name: string, machine: string) => `The project ${name} is of another machine: pick a project of ${machine}`,
    waferNotInDb: (id: number) => `The loaded wafer ${id} is not in the DB: record the wafer again (SetLoadedWafer)`,
    otherWaferType: (name: string) =>
        `The project ${name} is for another wafer type than the loaded wafer: pick a project of its wafer type`,
    otherOrientation: (name: string, project: string, wafer: string) =>
        `The project ${name} is for the orientation ${project}; the loaded wafer is recorded with ${wafer}: pick a project of that `
        + 'orientation, or record the wafer again (SetLoadedWafer)',
    /** How a missing orientation shows in `otherOrientation`. */
    noOrientation: 'none',
    badAlignmentDie: (name: string, value: string) =>
        `The project ${name} has no valid alignment die ("${value}"): correct the project (col,row)`,
    noAlignmentProject: (name: string) => `The project ${name} has no alignment project: set it in the project`,
} as const

/** The tool command that each function sends (`Connect` and `Disconnect`: the tool's `Initialize` and `Disconnect`). */
export const SVT_WP_AGENT_NEXT_FUNCTION_TOOL_COMMANDS: Readonly<Record<EpicWpAgentFunction, string>> = {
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
 * The functions whose open project the tool checks itself, right before it moves: `MoveToDie` sends `projectName` (the
 * project of the recorded alignment), and the tool refuses (409) when SENTIO has another one open. The agent does not
 * read the machine for them.
 */
export const SVT_WP_AGENT_NEXT_PROJECT_CHECKED_BY_TOOL: readonly EpicWpAgentFunction[] = [EpicWpAgentFunction.MoveToDie]

/** The keys that every function takes besides its own. */
const FRAME_KEYS: readonly string[] = ['wpMachineName', 'requestId', 'sessionId']

/** The largest id of a PostgreSQL `integer`. */
const MAX_ID = 2147483647

/** The extension of a SENTIO project file, which SENTIO may give at the end of the name (`WPTool/wptool/checks/project.py`). */
const PROJECT_EXTENSION = '.trex'

const TRUE = ['true', '1', 'yes']
const FALSE = ['false', '0', 'no']

/**
 * Two names are the same project by the rule of the tool (`same_project` of `WPTool/wptool/checks/project.py`): `reported`
 * is SENTIO's answer, `given` the name of a request or of a record. Both trimmed, compared without case, and a `.trex` at
 * the end of SENTIO's answer dropped.
 */
export function svtWpAgentNextSameProject(reported: string, given: string): boolean {
    let name = reported.trim()
    if (name.toLowerCase().endsWith(PROJECT_EXTENSION)) {
        name = name.slice(0, -PROJECT_EXTENSION.length)
    }
    return name.trim().toLowerCase() === given.trim().toLowerCase()
}

/**
 * `force` as the tool takes it (`WPTool/wptool/params.py`), the rule of the function `Connect` (it sends it as `force` of
 * the tool's `Initialize`): a boolean, or `true`/`false`, `1`/`0`, `yes`/`no` as a text (any case, spaces around); absent or `null` is
 * `false`. `undefined` for any other value (a refusal: `Invalid type for 'force': expected boolean`).
 */
export function svtWpAgentNextForceOf(value: unknown): boolean | undefined {
    if (value === null || value === undefined) {
        return false
    }
    if (typeof value === 'boolean') {
        return value
    }
    const text = typeof value === 'string' ? value.trim().toLowerCase() : null
    if (text !== null && TRUE.includes(text)) {
        return true
    }
    if (text !== null && FALSE.includes(text)) {
        return false
    }
    return undefined
}

/** The keys of a function, read from its `data`: the parameters of the run, or the text of the refusal (400). */
export type SvtWpAgentNextFunctionParams =
    | { ok: true; params: Record<string, unknown> }
    | { ok: false; message: string }

/**
 * The keys of a function in `data` (#462), checked before `sessionId` and the `requestId`: a key that is not one of the
 * frame (`wpMachineName`, `requestId`, `sessionId`) nor of the function is `Unknown parameter '<name>' for <Function>`;
 * then the values. `Connect`: `force` as the tool's `Initialize` takes it. `AlignLoadedWafer`: `wpProjectId` a JSON integer from 1
 * to 2147483647. `MoveToDie`: `col` and `row` (both integers), or `label` (a text that is not empty), never both.
 */
export function svtWpAgentNextFunctionParamsOf(
    rule: Pick<EpicWpAgentFunctionRule, 'name' | 'params'>,
    data: Readonly<Record<string, unknown>>,
): SvtWpAgentNextFunctionParams {
    const TEXT = SVT_WP_AGENT_NEXT_FUNCTION_TEXT
    for (const key of Object.keys(data)) {
        if (!FRAME_KEYS.includes(key) && !rule.params.includes(key)) {
            return { ok: false, message: TEXT.unknownParam(key, rule.name) }
        }
    }
    switch (rule.name) {
        case EpicWpAgentFunction.Connect: {
            const force = svtWpAgentNextForceOf(data['force'])
            return force === undefined ? { ok: false, message: TEXT.wrongType('force', 'boolean') } : { ok: true, params: { force } }
        }
        case EpicWpAgentFunction.AlignLoadedWafer: {
            const id = data['wpProjectId']
            return typeof id === 'number' && Number.isInteger(id) && id >= 1 && id <= MAX_ID
                ? { ok: true, params: { wpProjectId: id } }
                : { ok: false, message: TEXT.badProjectId }
        }
        case EpicWpAgentFunction.MoveToDie:
            return dieOf(data)
        default:
            return { ok: true, params: {} }
    }
}

function dieOf(data: Readonly<Record<string, unknown>>): SvtWpAgentNextFunctionParams {
    const has = (key: string) => data[key] !== undefined
    const { col, row, label } = data
    if (!has('label') && Number.isInteger(col) && Number.isInteger(row)) {
        return { ok: true, params: { col, row } }
    }
    if (!has('col') && !has('row') && typeof label === 'string' && label.trim() !== '') {
        return { ok: true, params: { label } }
    }
    return { ok: false, message: SVT_WP_AGENT_NEXT_FUNCTION_TEXT.badDie }
}

/** A refusal of a function by a rule of this file: the code of its status, and its text. */
export type SvtWpAgentNextFunctionRefusal = { code: 404 | 409 | 503; message: string }

function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * The open project (#462): what the `data` of the reply of `ShowStatus` (a read of the machine at that moment) says,
 * against what the function needs. `aligned` is the project of the recorded alignment for a function that needs it, or
 * `null` when any project will do. `null` when the move may be sent, else the refusal:
 *
 * - the project could not be read (`facts.projectName` is not a text; the error of its query, or of an earlier one, is in
 *   `facts.errors`): 503 `The open project could not be read from the machine: <reason>. Nothing was moved`;
 * - no project is open (`projectName` empty): 409 `No project is open on the machine, ...`;
 * - `aligned` given, and another project is open (by {@link svtWpAgentNextSameProject}): 409 `The machine has the project
 *   <open> open, not <aligned>, ...`.
 *
 * A reply that failed is the caller's: it is 503 with the text of `projectNotRead` and its reason too.
 */
export function svtWpAgentNextOpenProjectRefusal(data: unknown, aligned: string | null): SvtWpAgentNextFunctionRefusal | null {
    const TEXT = SVT_WP_AGENT_NEXT_FUNCTION_TEXT
    const facts = isObject(data) ? data['facts'] : undefined
    if (!isObject(facts)) {
        return { code: 503, message: TEXT.projectNotRead(TEXT.noFacts) }
    }
    const open = facts['projectName']
    if (typeof open !== 'string') {
        const errors = Array.isArray(facts['errors']) ? facts['errors'].filter((error): error is string => typeof error === 'string') : []
        const reason = errors.find((error) => error.startsWith('get_project')) ?? errors[0] ?? TEXT.projectNotReported
        return { code: 503, message: TEXT.projectNotRead(reason) }
    }
    if (open.trim() === '') {
        return { code: 409, message: TEXT.noProjectOpen }
    }
    if (aligned !== null && !svtWpAgentNextSameProject(open, aligned)) {
        return { code: 409, message: TEXT.otherProjectOpen(open, aligned) }
    }
    return null
}

/** What the fit of a project for `AlignLoadedWafer` needs of the wafer that the DB has. */
export type SvtWpAgentNextFitWafer = { id: number; waferTypeId: number }

/** What the fit needs of a WP project of the DB. */
export type SvtWpAgentNextFitProject =
    Pick<EpicWpProject, 'id' | 'wpMachineId' | 'waferTypeId' | 'name' | 'alignmentDie' | 'alignmentProjectName'>
    & { orientation: string | null }

/** What the fit needs to know: the two reads of the DB, and the machine and the loaded wafer of the state. */
export type SvtWpAgentNextFitInput = {
    wpProjectId: number
    /** The project of the DB, or `null` when the DB has none with that id. */
    project: SvtWpAgentNextFitProject | null
    /** The loaded wafer as the DB has it, or `null` when the DB has none with its id. */
    wafer: SvtWpAgentNextFitWafer | null
    /** The machine of the state: its record's id and its name. */
    machine: { id: number; name: string }
    /** The loaded wafer of the setup of the state. */
    loaded: { id: number; orientation: string | null }
}

/** The parameters of `InitProbing` that the fit gives (the agent adds the orientations of the setup, A13). */
export type SvtWpAgentNextInitProbingParams = {
    projectName: string
    alignmentProject: string
    align_die_col: number
    align_die_row: number
}

/**
 * Whether a WP project fits the loaded wafer for `AlignLoadedWafer` (#462, decision 3), the first of these that applies:
 * no such project (404); a project of another machine; the loaded wafer is not in the DB; another wafer type; another
 * orientation (a project or a wafer with none never fits); an alignment die that is not a die (`parseEpicWpDie`, #461);
 * no alignment project (each 409). Else the parameters of `InitProbing`.
 */
export function svtWpAgentNextAlignmentFit(
    input: SvtWpAgentNextFitInput,
): { ok: true; params: SvtWpAgentNextInitProbingParams } | ({ ok: false } & SvtWpAgentNextFunctionRefusal) {
    const TEXT = SVT_WP_AGENT_NEXT_FUNCTION_TEXT
    const { project, wafer, machine, loaded } = input
    if (project === null) {
        return { ok: false, code: 404, message: TEXT.noProject(input.wpProjectId) }
    }
    const name = project.name
    if (project.wpMachineId !== machine.id) {
        return { ok: false, code: 409, message: TEXT.otherMachine(name, machine.name) }
    }
    if (wafer === null) {
        return { ok: false, code: 409, message: TEXT.waferNotInDb(loaded.id) }
    }
    if (project.waferTypeId !== wafer.waferTypeId) {
        return { ok: false, code: 409, message: TEXT.otherWaferType(name) }
    }
    const projectOrientation = project.orientation?.trim() || null
    const waferOrientation = loaded.orientation?.trim() || null
    if (projectOrientation === null || projectOrientation !== waferOrientation) {
        return {
            ok: false,
            code: 409,
            message: TEXT.otherOrientation(name, projectOrientation ?? TEXT.noOrientation, waferOrientation ?? TEXT.noOrientation),
        }
    }
    const die = parseEpicWpDie(project.alignmentDie)
    if (die === null) {
        return { ok: false, code: 409, message: TEXT.badAlignmentDie(name, project.alignmentDie ?? '') }
    }
    const alignmentProject = project.alignmentProjectName?.trim() ?? ''
    if (alignmentProject === '') {
        return { ok: false, code: 409, message: TEXT.noAlignmentProject(name) }
    }
    return {
        ok: true,
        params: { projectName: name, alignmentProject, align_die_col: die.col, align_die_row: die.row },
    }
}
