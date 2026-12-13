/**
 * What the WP agent checks before a request runs, in this order (`requires` of a command entry). The first one that is
 * not met is the reply: its status is in the comment of each key.
 */
export enum EpicWpAgentRequirement {
    /** `svt_userId` is the id of a user. Else `Unauthorized`. */
    User = 'user',
    /** The user is switched on, and its role is at least the level of the command. Else `Forbidden`. */
    Role = 'role',
    /** The sender owns the open session of the machine. Else `Locked`. */
    Session = 'session',
    /** The tool process runs and has sent `ready`. Else `Unavailable`. */
    ToolRunning = 'toolRunning',
    /** The operation slot is free; this check takes it. Else `Conflict`. */
    Idle = 'idle',
    /** The DB has the record of the machine. Else `NotFound`, or `Unavailable` when the DB agent does not answer. */
    MachineRecord = 'machineRecord',
    /** No heartbeat of the old WPAgent for this machine. Else `Conflict`, or `Unavailable` while the agent cannot tell yet. */
    NoOldAgent = 'noOldAgent',
    /** The tool is connected to the machine. Else `Unavailable`. */
    Connected = 'connected',
    /** The machine record has a loaded wafer with a load record. Else `Conflict`. */
    WaferLoaded = 'waferLoaded',
    /** The loaded wafer has an alignment for its current load. Else `Conflict`. */
    Aligned = 'aligned',
}

/**
 * The requirements that do not depend on the sender: `unmet` of the state lists those that are not met for anybody now.
 */
export type EpicWpAgentStateRequirement =
    | EpicWpAgentRequirement.ToolRunning
    | EpicWpAgentRequirement.Connected
    | EpicWpAgentRequirement.Idle
    | EpicWpAgentRequirement.WaferLoaded
    | EpicWpAgentRequirement.Aligned

/** The keys of `unmet`, in the order in which the state lists them. */
export const EPIC_WP_AGENT_STATE_REQUIREMENTS: readonly EpicWpAgentStateRequirement[] = [
    EpicWpAgentRequirement.ToolRunning,
    EpicWpAgentRequirement.Connected,
    EpicWpAgentRequirement.Idle,
    EpicWpAgentRequirement.WaferLoaded,
    EpicWpAgentRequirement.Aligned,
]

/**
 * What the tool checks at the machine and the agent only shows (`hints` of a command entry and of the state). A hint is
 * never a refusal of the agent.
 */
export enum EpicWpAgentHint {
    /** The command moves the chuck: the tool refuses unless the chuck is in separation. */
    Separation = 'separation',
    /** The command goes to contact: the tool refuses outside the probing area. */
    ProbingArea = 'probingArea',
    /**
     * The function moves the chuck with the heights of the open project (#462): the agent reads the machine before the
     * move and refuses it while no project is open. In the state: the copy of the facts says that no project is open.
     */
    OpenProject = 'openProject',
}
