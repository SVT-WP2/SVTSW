import { SvtUserRole } from '../../users'
import { EpicWpAgentHint, EpicWpAgentRequirement } from '../enums'


/**
 * The functions of the WP agent (#462): requests in the terms of the work, each its own Kafka message type with the
 * reply `<Function>Reply`. The caller gives only what a person must decide; the agent takes the rest from the DB and
 * from its state, checks it, and sends the tool the right command. The names are not names of raw commands of the tool.
 */
export enum EpicWpAgentFunction {
    Connect = 'Connect',
    Disconnect = 'Disconnect',
    MoveChuckToSeparation = 'MoveChuckToSeparation',
    MoveChuckToOffAxis = 'MoveChuckToOffAxis',
    MoveChuckToSafePosition = 'MoveChuckToSafePosition',
    AlignLoadedWafer = 'AlignLoadedWafer',
    MoveChuckToProbingArea = 'MoveChuckToProbingArea',
    MoveToDie = 'MoveToDie',
    Contact = 'Contact',
}

/**
 * Which project SENTIO must have open before a function moves the chuck (#462): the project holds the heights of the
 * chuck (what "separation" is, and the contact height).
 */
export enum EpicWpAgentFunctionProject {
    /** Any project. */
    Any = 'any',
    /** The project of the recorded alignment (`alignment.projectName` of the state). */
    Alignment = 'alignment',
}

/** One row of the table of the functions. */
export type EpicWpAgentFunctionRule = {
    name: EpicWpAgentFunction
    /** The lowest role that may send it. */
    level: SvtUserRole.User | SvtUserRole.Expert
    /** The keys of `data` that the function takes besides `wpMachineName`, `requestId` and `sessionId`. */
    params: readonly string[]
    /** What the agent checks before it runs, in this order (as `requires` of a command). */
    requires: readonly EpicWpAgentRequirement[]
    /** What the tool or the agent checks at the machine; the page shows them, the agent never refuses on its copy. */
    hints: readonly EpicWpAgentHint[]
    /** The project that SENTIO must have open before the move, or `null` for none. */
    openProject: EpicWpAgentFunctionProject | null
    /** It moves the chuck. */
    movesChuck: boolean
    /** It takes long (minutes on a prober). */
    long: boolean
    /** One line for a person. */
    summary: string
}

const R = EpicWpAgentRequirement

/** `user`, `role`, `session`, `toolRunning`, `idle`, `noOldAgent`, `connected`: every function that moves the chuck. */
const ON_THE_MACHINE: readonly EpicWpAgentRequirement[] = [
    R.User, R.Role, R.Session, R.ToolRunning, R.Idle, R.NoOldAgent, R.Connected,
]

/** The functions that move the chuck on the aligned wafer also need the recorded wafer and its alignment. */
const ON_THE_ALIGNED_WAFER: readonly EpicWpAgentRequirement[] = [...ON_THE_MACHINE, R.WaferLoaded, R.Aligned]

/**
 * The table of the functions (#462): the one place for the agent, the mock agent and the page. The owner's role model
 * of 2026-12-11: a `User` connects and disconnects and moves the chuck away to load or unload by hand; an `Expert` also
 * aligns the wafer and moves the chuck on it.
 */
export const EPIC_WP_AGENT_FUNCTIONS: readonly EpicWpAgentFunctionRule[] = [
    {
        name: EpicWpAgentFunction.Connect,
        level: SvtUserRole.User,
        params: ['force'],
        requires: [R.User, R.Role, R.Session, R.ToolRunning, R.Idle, R.MachineRecord, R.NoOldAgent],
        hints: [],
        openProject: null,
        movesChuck: false,
        long: false,
        summary: 'Connect to the machine at the address of its record in the DB, read at this moment',
    },
    {
        name: EpicWpAgentFunction.Disconnect,
        level: SvtUserRole.User,
        params: [],
        // `noOldAgent` (A16: it changes the machine), as the agent command `Disconnect` had it until #464 took it out.
        requires: [R.User, R.Role, R.Session, R.ToolRunning, R.Idle, R.NoOldAgent],
        hints: [],
        openProject: null,
        movesChuck: false,
        long: false,
        summary: 'Give the machine back and close the connection',
    },
    {
        name: EpicWpAgentFunction.MoveChuckToSeparation,
        level: SvtUserRole.User,
        params: [],
        requires: ON_THE_MACHINE,
        hints: [EpicWpAgentHint.OpenProject],
        openProject: EpicWpAgentFunctionProject.Any,
        movesChuck: true,
        long: false,
        summary: 'Move the chuck down to separation, away from the probes',
    },
    {
        name: EpicWpAgentFunction.MoveChuckToOffAxis,
        level: SvtUserRole.User,
        params: [],
        requires: ON_THE_MACHINE,
        hints: [EpicWpAgentHint.Separation, EpicWpAgentHint.OpenProject],
        openProject: EpicWpAgentFunctionProject.Any,
        movesChuck: true,
        long: false,
        summary: 'Move the chuck to the off-axis camera, away from the probes',
    },
    {
        name: EpicWpAgentFunction.MoveChuckToSafePosition,
        level: SvtUserRole.User,
        params: [],
        requires: ON_THE_MACHINE,
        hints: [EpicWpAgentHint.Separation, EpicWpAgentHint.OpenProject],
        openProject: EpicWpAgentFunctionProject.Any,
        movesChuck: true,
        long: false,
        summary: 'Move the chuck to the safe position, to load or unload a wafer by hand',
    },
    {
        name: EpicWpAgentFunction.AlignLoadedWafer,
        level: SvtUserRole.Expert,
        params: ['wpProjectId'],
        requires: [...ON_THE_MACHINE, R.WaferLoaded],
        hints: [],
        openProject: null,
        movesChuck: true,
        long: true,
        summary: 'Align the loaded wafer with a WP project of the DB: it opens the project, aligns and finds home',
    },
    {
        name: EpicWpAgentFunction.MoveChuckToProbingArea,
        level: SvtUserRole.Expert,
        params: [],
        requires: ON_THE_ALIGNED_WAFER,
        hints: [EpicWpAgentHint.Separation, EpicWpAgentHint.OpenProject],
        openProject: EpicWpAgentFunctionProject.Alignment,
        movesChuck: true,
        long: false,
        summary: 'Move the chuck under the probes (the probing area)',
    },
    {
        name: EpicWpAgentFunction.MoveToDie,
        level: SvtUserRole.Expert,
        params: ['col', 'row', 'label'],
        requires: ON_THE_ALIGNED_WAFER,
        hints: [EpicWpAgentHint.Separation, EpicWpAgentHint.OpenProject],
        openProject: EpicWpAgentFunctionProject.Alignment,
        movesChuck: true,
        long: false,
        summary: 'Move to a die of the aligned wafer, by col and row or by its label',
    },
    {
        name: EpicWpAgentFunction.Contact,
        level: SvtUserRole.Expert,
        params: [],
        requires: ON_THE_ALIGNED_WAFER,
        hints: [EpicWpAgentHint.ProbingArea, EpicWpAgentHint.OpenProject],
        openProject: EpicWpAgentFunctionProject.Alignment,
        movesChuck: true,
        long: false,
        summary: 'Move the chuck up to contact with the probes, at the contact height of the open project',
    },
]

/** The row of a function, or `undefined` for a name that is not a function. */
export function epicWpAgentFunctionRule(name: string): EpicWpAgentFunctionRule | undefined {
    return EPIC_WP_AGENT_FUNCTIONS.find((rule) => rule.name === name)
}

/**
 * The route of each function in the BFF (#463): `POST /api/wp-agent/machines/:wpMachineName/functions/<route>`, which
 * sends the function as its own message. The body of each is `EpicWpAgentFunctionRequestOf<function>`.
 */
export const EPIC_WP_AGENT_FUNCTION_ROUTES: Readonly<Record<EpicWpAgentFunction, string>> = {
    [EpicWpAgentFunction.Connect]: 'connect',
    [EpicWpAgentFunction.Disconnect]: 'disconnect',
    [EpicWpAgentFunction.MoveChuckToSeparation]: 'move-chuck-to-separation',
    [EpicWpAgentFunction.MoveChuckToOffAxis]: 'move-chuck-to-off-axis',
    [EpicWpAgentFunction.MoveChuckToSafePosition]: 'move-chuck-to-safe-position',
    [EpicWpAgentFunction.AlignLoadedWafer]: 'align-loaded-wafer',
    [EpicWpAgentFunction.MoveChuckToProbingArea]: 'move-chuck-to-probing-area',
    [EpicWpAgentFunction.MoveToDie]: 'move-to-die',
    [EpicWpAgentFunction.Contact]: 'contact',
}
