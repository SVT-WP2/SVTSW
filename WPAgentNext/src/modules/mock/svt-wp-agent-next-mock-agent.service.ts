import { randomUUID } from 'node:crypto'

import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import {
    EPIC_WP_AGENT_REPLY_CODE,
    SvtUserRole,
    EpicWpAgentCommand,
    EpicWpAgentFunction,
    EpicWpAgentFunctionProject,
    epicWpAgentFunctionRule,
    EpicWpAgentReplyStatus,
    EpicWpAgentRequirement,
    EpicWpAgentState,
    EpicWpAgentStateAlignment,
    EpicWpAgentStateFacts,
    EpicWpAgentStateOperationProgress,
    EpicWpAgentStateSession,
    isSvtUserRoleAtLeast,
} from 'svt-ts-types'
import { SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import {
    buildSvtWpAgentNextCommandList,
    readSvtWpAgentNextToolDescribe,
    SVT_WP_AGENT_NEXT_FUNCTION_TEXT as FUNCTION_TEXT,
    SVT_WP_AGENT_NEXT_FUNCTION_TOOL_COMMANDS,
    SVT_WP_AGENT_NEXT_MESSAGE_LEVELS,
    SVT_WP_AGENT_NEXT_PARAMS_FROM_SETUP,
    SVT_WP_AGENT_NEXT_PROJECT_CHECKED_BY_TOOL,
    SvtWpAgentNextAgentCommand,
    svtWpAgentNextAlignmentFit,
    SvtWpAgentNextCommandList,
    svtWpAgentNextCheckSession,
    svtWpAgentNextFunctionParamsOf,
    svtWpAgentNextOpenProjectRefusal,
    svtWpAgentNextOpenOutcome,
    svtWpAgentNextSessionIdOf,
    svtWpAgentNextTakeOverLevel,
} from '../commands'
import { SvtWpAgentNextRequestContext, SvtWpAgentNextRequestError, svtWpAgentNextUserIdOf } from '../dispatch'
import { SvtWpAgentNextInstanceService } from '../kafka'
import { SvtWpAgentNextStateChange, SvtWpAgentNextStatePublisher, SvtWpAgentNextStateService } from '../state'

import describeDocument from './data/wptool-describe.json'
import {
    SVT_WP_AGENT_NEXT_MOCK_COMMAND,
    SvtWpAgentNextMockAction,
    svtWpAgentNextMockCommandEntry,
} from './svt-wp-agent-next-mock-command'
import { SvtWpAgentNextMockConfig } from './svt-wp-agent-next-mock-config'
import { SvtWpAgentNextMockDb, SvtWpAgentNextMockDbError, SvtWpAgentNextMockSession } from './svt-wp-agent-next-mock-db'
import { SvtWpAgentNextMockMachine, SvtWpAgentNextMockToolEnded } from './svt-wp-agent-next-mock-machine'
import { checkSvtWpAgentNextMockParams, SvtWpAgentNextMockToolCode, SvtWpAgentNextMockToolError } from './svt-wp-agent-next-mock-params'
import { SvtWpAgentNextMockUser, SvtWpAgentNextMockUsers } from './svt-wp-agent-next-mock-users'


import Kafka = SvtWpAgentNextKafka

/** The texts of the agent's tickets (#429 to #433, #459), word for word, so that the page shows what it will show with the agent. */
const TEXT = {
    needsUser: (type: string) => `${type} needs a user: send the header svt_userId`,
    badHeader: 'The header svt_userId must be a positive integer',
    unknownUser: (id: number) => `Unknown user: ${id}`,
    userNotChecked: (id: number) => `The DB agent does not answer: the user ${id} cannot be checked`,
    switchedOff: (id: number) => `User ${id} is switched off`,
    needsRole: (what: string, level: string, id: number, role: string) =>
        `${what} needs the role ${level}; user ${id} has the role ${role}`,
    needsSession: (what: string) => `${what} needs a session: take control first (OpenSession)`,
    heldBy: (name: string, process: string, since: string) => `The machine is held by ${name} (${process}) since ${since}`,
    badSessionId: 'sessionId must be a positive integer: the id of the session that OpenSession gave',
    notOpenSession: (id: number, name: string, process: string, since: string) =>
        `Session ${id} is not the open session: the machine is held by ${name} (${process}) since ${since}`,
    needsSessionId: (name: string, process: string, since: string) =>
        `The machine is held by ${name} (${process}) since ${since}: a request for that session carries its sessionId. To work by hand, `
        + 'take it over (TakeOverSession)',
    ownSessionHeld: (name: string, process: string, since: string) =>
        `The machine is held by ${name} (${process}) since ${since}: wait until that session is closed, or take it over `
        + '(TakeOverSession)',
    toolNotRunning: 'The tool is not running',
    running: (what: string, since: string) => `${what} is running since ${since}: wait for it to end`,
    dbDoesNotAnswer: (reason: string) => `The DB agent does not answer: ${reason}`,
    noRecord: (name: string) => `The DB has no WP machine named ${name}`,
    noAddress: (name: string) => `The record of ${name} has no address`,
    oldAgent: (name: string, seconds: number) => `An old WPAgent listener runs for ${name} (heartbeat ${seconds} s ago): stop it first`,
    notConnected: 'Not connected to the machine: run Initialize first',
    noWafer: (name: string) => `No wafer is recorded as loaded on ${name}: record it first (SetLoadedWafer)`,
    noLoadRecord: (name: string) => `The loaded wafer of ${name} has no load record: record it again (SetLoadedWafer)`,
    setupUnknown: (name: string) => `The setup of ${name} is not known: the DB agent does not answer`,
    notAligned: 'The loaded wafer is not aligned: run InitProbing first',
    unknownCommand: (name: string) => `Unknown command: ${name}`,
    takenBefore: (id: string) => `The request ${id} was taken before`,
    fromRecord: (parameter: string) => `${parameter} comes from the machine record: do not send it`,
    toolEnded: (command: string) =>
        `The tool ended during ${command}: the machine may have carried it out. Read the state (ShowStatus) before you send it again.`,
    toolRestarted: (command: string) =>
        `The tool was restarted during ${command}: the machine may have carried it out. Read the state (ShowStatus) before you send it `
        + 'again.',
    endedWhileConnected: (exit: string) =>
        `The tool ended while connected (${exit}): SENTIO may be left in remote mode. Connect again, or give it back on its own screen.`,
    ended: (exit: string) => `The tool ended (${exit})`,
    remoteMode: 'SENTIO may be left in remote mode: connect again, or give it back on its own screen.',
    connectionLost: 'The connection to the machine was lost',
    noSessionOpen: 'No session is open',
    notChecked: (reason: string) => `The orientation was not checked: ${reason}`,
    notRecorded: (reason: string) => `The alignment was not recorded: ${reason}.`,
    notAlignedAfterAll: 'The wafer counts as not aligned: run the alignment again.',
    noProjectReported: 'The alignment was not recorded: SENTIO did not report the open project. Run InitProbing.',
    restarted: 'The tool was restarted',
} as const

/** The status of a code of the tool; a code that is not in the table is 500. */
const STATUS_OF_CODE: Readonly<Record<number, EpicWpAgentReplyStatus>> = {
    400: EpicWpAgentReplyStatus.BadRequest,
    404: EpicWpAgentReplyStatus.NotFound,
    409: EpicWpAgentReplyStatus.Conflict,
    500: EpicWpAgentReplyStatus.UnexpectedError,
    503: EpicWpAgentReplyStatus.Unavailable,
}

/** The levels of the messages that are not commands: the one table of the agent (#432). */
const MESSAGE_LEVELS: Readonly<Record<string, SvtUserRole>> = SVT_WP_AGENT_NEXT_MESSAGE_LEVELS

/** `TEXT.endedWhileConnected`: it stays in `connection.lastError` until a new connection. */
const REMOTE_MODE_WARNING = /^The tool ended while connected \(.*\): SENTIO may be left in remote mode\./

/** The connection after a disconnect, a lost machine or the end of the tool (`lastError` aside). */
const NOT_CONNECTED = { connected: false, address: null, port: null, since: null, addressChanged: false, lastError: null } as const

/** How long the requestIds of `ExecuteCommand` are kept (#430). */
const REQUEST_IDS_MS = 10 * 60_000
/** A `requestId` of `ExecuteCommand` (#430, the contract): 1 to 64 characters of `A-Z a-z 0-9 . _ -`. */
const REQUEST_ID = /^[A-Za-z0-9._-]{1,64}$/
/** How long the tool takes to start again after `_Mock toolCrash`, and after `RestartTool`, before the speed. */
const TOOL_RESTART_AFTER_CRASH_S = 3
const TOOL_RESTART_S = 0.5
/** How often the old WPAgent sends its heartbeat while `_Mock oldAgent` is on. */
const OLD_AGENT_HEARTBEAT_MS = 2000
/** A read of the agent's own (the read after a failed command): the time of `ShowStatus`, before the speed. */
const OWN_READ_S = 0.3

function refusal(code: number, message: string): SvtWpAgentNextRequestError {
    return new SvtWpAgentNextRequestError(STATUS_OF_CODE[code] ?? EpicWpAgentReplyStatus.UnexpectedError, message)
}

function badRequest(message: string): SvtWpAgentNextRequestError {
    return SvtWpAgentNextRequestError.badRequest(message)
}

function locked(message: string): SvtWpAgentNextRequestError {
    return new SvtWpAgentNextRequestError(EpicWpAgentReplyStatus.Locked, message)
}

function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** One run of a command or of a function (#462): what it is called, and what goes to the machine. */
type MockRun = {
    /** The message type: `ExecuteCommand`, or the function. */
    type: string
    /** `command` of `operation` and `lastResult`, and the name in the texts. */
    what: string
    /** The tool command that the machine runs. */
    command: string
    /** Its parameters, after the checks (a 400 of the tool's parameter check frees the slot; nothing else was set). */
    params: () => Record<string, unknown>
    /** With `operation` set: the parameters from the "DB" (`AlignLoadedWafer`); a refusal ends the operation. */
    prepare?: () => Record<string, unknown>
    /** The project that SENTIO must have open (read before the move), or `null` for no read. */
    openProject: EpicWpAgentFunctionProject | null
    needsConnection: boolean
    connection: 'connect' | 'disconnect' | null
}

/**
 * The mock agent (A22, #441): it answers the whole contract with a simulated machine
 * ({@link SvtWpAgentNextMockMachine}), and sessions, setup, alignment and users in memory
 * ({@link SvtWpAgentNextMockDb}, {@link SvtWpAgentNextMockUsers}). It uses the Kafka layer, the dispatcher and the state
 * service of #428 as they are; it plays the parts of the real agent that later tickets build (#429 the tool and the
 * command list, #430 the commands and the operation slot, #431 the old agent, #432 the users and the sessions, #433 the
 * setup and the alignment), with their texts word for word. It decides nothing about a real machine.
 */
@Injectable()
export class SvtWpAgentNextMockAgent implements OnModuleInit, OnApplicationShutdown {

    readonly machine: SvtWpAgentNextMockMachine
    readonly db: SvtWpAgentNextMockDb
    readonly commandList: SvtWpAgentNextCommandList
    private readonly logger = new Logger(SvtWpAgentNextMockAgent.name)
    private readonly config: Pick<SvtWpAgentNextMockConfig, 'machineName' | 'stateIntervalMs' | 'dbTimeoutMs' | 'mock'>
    private users: SvtWpAgentNextMockUsers
    /** The operation slot: one command, or one session or setup message that writes, at a time. */
    private slot: { what: string; since: string } | null = null
    private readonly requestIds = new Map<string, number>()
    /** The users that the "DB" answered for: kept, and used while it does not answer (#432). */
    private readonly knownUsers = new Set<number>()
    private dbDown = false
    private toolRunning = false
    private toolStarts = 0
    private toolTimer?: NodeJS.Timeout
    private restarting?: Promise<void>
    /** Why the command in flight was cut short: the tool crashed, or `RestartTool`. */
    private endReason: 'crash' | 'restart' = 'crash'
    private oldAgentTimer?: NodeJS.Timeout
    private ownReadTimer?: NodeJS.Timeout
    /** A successful `AlignWafer` of this run, for the alignment that a `FindHome` records (#433). */
    private alignWafer: { loadId: number; die: { col: number; row: number }; projectName: string | null } | null = null

    constructor(
        configService: ConfigService<SvtWpAgentNextMockConfig, true>,
        private readonly state: SvtWpAgentNextStateService,
        private readonly publisher: SvtWpAgentNextStatePublisher,
        private readonly instance: SvtWpAgentNextInstanceService,
    ) {
        this.config = {
            machineName: configService.get('machineName', { infer: true }),
            stateIntervalMs: configService.get('stateIntervalMs', { infer: true }),
            dbTimeoutMs: configService.get('dbTimeoutMs', { infer: true }),
            mock: configService.get('mock', { infer: true }),
        }
        const describe = readSvtWpAgentNextToolDescribe(describeDocument)
        this.machine = new SvtWpAgentNextMockMachine(describe, this.config.mock.speed)
        this.db = new SvtWpAgentNextMockDb(this.config.mock.machineId)
        this.commandList = buildSvtWpAgentNextCommandList(describe, [svtWpAgentNextMockCommandEntry()])
        this.users = SvtWpAgentNextMockUsers.byDefaultRule()
    }

    private get machineName(): string {
        return this.config.machineName
    }

    /** The text of "the DB agent does not answer" while `_Mock dbDown` is on: the text of the real client's timeout. */
    private get dbDownReason(): string {
        return `The DB agent did not answer within ${this.config.dbTimeoutMs} ms`
    }

    private get current(): EpicWpAgentState {
        return this.state.snapshot()
    }

    /** Reads the users file (a wrong file ends the start), starts the tool, and hooks the reads to the timer and the activation. */
    onModuleInit(): void {
        this.users = SvtWpAgentNextMockUsers.load(this.config.mock.usersFile)
        this.logger.log(`Users: ${this.users.description}; machine record ${this.db.machine.id}; speed ${this.config.mock.speed}`)
        this.startTool()
        this.publisher.onTick(() => this.onTick())
        this.instance.onActive(() => this.readDb())
    }

    onApplicationShutdown(): void {
        clearTimeout(this.toolTimer)
        clearInterval(this.oldAgentTimer)
        clearTimeout(this.ownReadTimer)
        this.machine.endTool()
    }

    // THE MESSAGES

    getCommands(): Kafka.GetCommandsReplyMessageData {
        return structuredClone(this.commandList)
    }

    async executeCommand(
        data: Record<string, unknown>,
        context: SvtWpAgentNextRequestContext,
    ): Promise<Kafka.ExecuteCommandReplyMessageData> {
        const type = Kafka.MessageType.ExecuteCommand
        const command = data['command']
        if (typeof command !== 'string' || !command.trim()) {
            throw badRequest('command must be the name of a command: a text that is not empty')
        }
        const params = data['params'] ?? {}
        if (!isObject(params)) {
            throw badRequest('params must be an object')
        }
        // #459: before the requestId is taken, as in the agent.
        const sessionId = sessionIdOf(data)
        const requestId = this.takeRequestId(data['requestId'])
        const entry = this.commandList.commands.find((each) => each.name === command)
        if (!entry) {
            throw refusal(404, TEXT.unknownCommand(command))
        }
        for (const parameter of SVT_WP_AGENT_NEXT_PARAMS_FROM_SETUP[entry.name] ?? []) {
            if (parameter in params) {
                throw badRequest(TEXT.fromRecord(parameter))
            }
        }
        const user = this.check(type, entry.name, entry.level, context.userId, entry.requires, sessionId)
        if (entry.name === SVT_WP_AGENT_NEXT_MOCK_COMMAND) {
            const result = this.mockAction(entry, params)
            return { requestId, command: entry.name, result, warnings: [] }
        }
        if (entry.origin === 'agent' && entry.name === SvtWpAgentNextAgentCommand.RestartTool) {
            agentParams(entry, params)
            return this.restartTool(requestId, user)
        }
        const run: MockRun = {
            type,
            what: entry.name,
            command: entry.name,
            params: () => this.toolParamsOf(entry, params),
            openProject: null,
            needsConnection: entry.needsConnection,
            connection: entry.origin !== 'agent' ? null : entry.name === SvtWpAgentNextAgentCommand.Initialize ? 'connect' : 'disconnect',
        }
        const { result, warnings } = await this.runOperation(run, user, requestId)
        return { requestId, command: entry.name, result, warnings }
    }

    /**
     * A function (#462), by the table of `svt-ts-types` and the rules of `commands/` that the agent uses: its keys (400),
     * `sessionId`, the `requestId`, the checks of its `requires`, then the run: `Connect` and `Disconnect` as `Initialize`
     * and `Disconnect`; `AlignLoadedWafer` reads the project and the wafer from the "DB" with the slot held; a function that
     * needs an open project reads the machine before the move (not `MoveToDie`: the machine checks `projectName`).
     */
    async runFunction(
        name: EpicWpAgentFunction,
        data: Record<string, unknown>,
        context: SvtWpAgentNextRequestContext,
    ): Promise<Kafka.FunctionReplyMessageData> {
        const rule = epicWpAgentFunctionRule(name)
        if (!rule) {
            throw new Error(`${name} is not a function of the table`)
        }
        const keys = svtWpAgentNextFunctionParamsOf(rule, data)
        if (!keys.ok) {
            throw badRequest(keys.message)
        }
        const sessionId = sessionIdOf(data)
        const requestId = this.takeRequestId(data['requestId'])
        const user = this.check(name, name, rule.level, context.userId, rule.requires, sessionId)
        const params = keys.params
        const command = SVT_WP_AGENT_NEXT_FUNCTION_TOOL_COMMANDS[name]
        const run: MockRun = {
            type: name,
            what: name,
            command,
            params: () => this.functionParamsOf(name, params),
            openProject: SVT_WP_AGENT_NEXT_PROJECT_CHECKED_BY_TOOL.includes(name) ? null : rule.openProject,
            needsConnection: rule.requires.includes(EpicWpAgentRequirement.Connected),
            connection: name === EpicWpAgentFunction.Connect ? 'connect' : name === EpicWpAgentFunction.Disconnect ? 'disconnect' : null,
        }
        if (name === EpicWpAgentFunction.AlignLoadedWafer) {
            run.prepare = () => this.withOrientations(command, this.alignmentParams(params['wpProjectId'] as number))
        }
        const { result, warnings } = await this.runOperation(run, user, requestId)
        return { requestId, result, warnings }
    }

    openSession(data: Record<string, unknown>, context: SvtWpAgentNextRequestContext): Kafka.OpenSessionReplyMessageData {
        const type = Kafka.MessageType.OpenSession
        const process = processOf(data)
        const user = this.check(type, type, MESSAGE_LEVELS[type], context.userId, userRequires(), null)
        return { session: this.openFor(user, process, false) }
    }

    closeSession(data: Record<string, unknown>, context: SvtWpAgentNextRequestContext): Kafka.CloseSessionReplyMessageData {
        const type = Kafka.MessageType.CloseSession
        const sessionId = sessionIdOf(data)
        const user = this.check(type, type, MESSAGE_LEVELS[type], context.userId, userRequires(), sessionId)
        this.requireSessionDb()
        const session = this.db.session
        if (!session) {
            throw refusal(409, TEXT.noSessionOpen)
        }
        this.checkSession(type, user, sessionId)
        this.takeSlot(type)
        try {
            const closed = this.db.closeSession(session.id)
            this.readDb()
            return { session: this.stateSession(closed) }
        }
        finally {
            this.freeSlot()
        }
    }

    takeOverSession(data: Record<string, unknown>, context: SvtWpAgentNextRequestContext): Kafka.TakeOverSessionReplyMessageData {
        const type = Kafka.MessageType.TakeOverSession
        const process = processOf(data)
        const requires = [EpicWpAgentRequirement.User, EpicWpAgentRequirement.Role, EpicWpAgentRequirement.Idle]
        // #459, decision 6: `Expert` for the session of another user, else `User`.
        const level = (sender: SvtWpAgentNextMockUser) => svtWpAgentNextTakeOverLevel(this.db.session, sender.id)
        const user = this.check(type, type, level, context.userId, requires, null)
        try {
            return { session: this.openFor(user, process, true) }
        }
        finally {
            this.freeSlot()
        }
    }

    setLoadedWafer(data: Record<string, unknown>, context: SvtWpAgentNextRequestContext): Kafka.SetLoadedWaferReplyMessageData {
        const type = Kafka.MessageType.SetLoadedWafer
        const waferId = idOf(data, 'waferId')
        const orientation = orientationOf(data)
        if (waferId !== null && orientation === null) {
            throw badRequest('orientation is required with a wafer: North, East, South or West')
        }
        const sessionId = sessionIdOf(data)
        const user = this.check(type, type, MESSAGE_LEVELS[type], context.userId, setupRequires(), sessionId)
        try {
            this.requireMachineRead()
            this.requireDb()
            this.writeDb(() => this.db.setLoadedWafer(waferId, waferId === null ? null : orientation))
            this.alignWafer = null
            this.readDb()
            this.logger.debug(`SetLoadedWafer of user ${user.id}: wafer ${waferId ?? 'none'}`)
            return { setup: this.db.setup, alignment: this.db.alignment }
        }
        finally {
            this.freeSlot()
        }
    }

    setInstalledProbeCard(
        data: Record<string, unknown>,
        context: SvtWpAgentNextRequestContext,
    ): Kafka.SetInstalledProbeCardReplyMessageData {
        const type = Kafka.MessageType.SetInstalledProbeCard
        const probeCardId = idOf(data, 'probeCardId')
        const orientation = orientationOf(data)
        const sessionId = sessionIdOf(data)
        const user = this.check(type, type, MESSAGE_LEVELS[type], context.userId, setupRequires(), sessionId)
        try {
            this.requireMachineRead()
            this.requireDb()
            this.writeDb(() => this.db.setInstalledProbeCard(probeCardId, probeCardId === null ? null : orientation))
            this.readDb()
            this.logger.debug(`SetInstalledProbeCard of user ${user.id}: probe card ${probeCardId ?? 'none'}`)
            return { setup: this.db.setup }
        }
        finally {
            this.freeSlot()
        }
    }

    // THE REQUIREMENTS (the plan, "Requirements"; #430 to #433)

    /**
     * The checks of `requires` in their order; the first that is not met is the refusal. `idle` takes the slot, and a
     * check after it that fails frees it again. Returns the user of the request. `level` is the role of `role`, or the
     * role by the session of that moment (`TakeOverSession`, #459); `sessionId` is the one of the request (#459).
     */
    private check(
        type: string,
        what: string,
        level: SvtUserRole | ((user: SvtWpAgentNextMockUser) => SvtUserRole),
        header: string | null | undefined,
        requires: readonly EpicWpAgentRequirement[],
        sessionId: number | null,
    ): SvtWpAgentNextMockUser {
        let user: SvtWpAgentNextMockUser | null = null
        let tookSlot = false
        const sender = (): SvtWpAgentNextMockUser => {
            if (!user) {
                throw new Error(`The requirements of ${what} do not start with user`)
            }
            return user
        }
        try {
            for (const key of requires) {
                switch (key) {
                    case EpicWpAgentRequirement.User:
                        user = this.userOf(type, header)
                        break
                    case EpicWpAgentRequirement.Role:
                        this.checkRole(what, sender(), typeof level === 'function' ? level(sender()) : level)
                        break
                    case EpicWpAgentRequirement.Session:
                        this.checkSession(what, sender(), sessionId)
                        break
                    case EpicWpAgentRequirement.ToolRunning:
                        this.checkToolRunning()
                        break
                    case EpicWpAgentRequirement.Idle:
                        this.takeSlot(what)
                        tookSlot = true
                        break
                    case EpicWpAgentRequirement.MachineRecord:
                        this.checkMachineRecord()
                        break
                    case EpicWpAgentRequirement.NoOldAgent:
                        this.checkNoOldAgent()
                        break
                    case EpicWpAgentRequirement.Connected:
                        if (!this.current.connection.connected) {
                            throw refusal(503, TEXT.notConnected)
                        }
                        break
                    case EpicWpAgentRequirement.WaferLoaded:
                        this.checkWaferLoaded()
                        break
                    case EpicWpAgentRequirement.Aligned:
                        if (this.current.alignment === null) {
                            throw refusal(409, TEXT.notAligned)
                        }
                        break
                }
            }
        }
        catch (error) {
            if (tookSlot) {
                this.freeSlot()
            }
            throw error
        }
        return sender()
    }

    private userOf(type: string, header: string | null | undefined): SvtWpAgentNextMockUser {
        if (header === undefined) {
            throw new SvtWpAgentNextRequestError(EpicWpAgentReplyStatus.Unauthorized, TEXT.needsUser(type))
        }
        const id = header === null ? null : svtWpAgentNextUserIdOf(header)
        if (id === null) {
            throw new SvtWpAgentNextRequestError(EpicWpAgentReplyStatus.Unauthorized, TEXT.badHeader)
        }
        if (this.dbDown && !this.knownUsers.has(id)) {
            throw SvtWpAgentNextRequestError.unavailable(TEXT.userNotChecked(id))
        }
        const user = this.users.find(id)
        if (!user) {
            throw new SvtWpAgentNextRequestError(EpicWpAgentReplyStatus.Unauthorized, TEXT.unknownUser(id))
        }
        this.knownUsers.add(id)
        return user
    }

    private checkRole(what: string, user: SvtWpAgentNextMockUser, level: SvtUserRole): void {
        if (!user.isActive) {
            throw new SvtWpAgentNextRequestError(EpicWpAgentReplyStatus.Forbidden, TEXT.switchedOff(user.id))
        }
        if (!isSvtUserRoleAtLeast(user.role, level)) {
            throw new SvtWpAgentNextRequestError(EpicWpAgentReplyStatus.Forbidden, TEXT.needsRole(what, level, user.id, user.role))
        }
    }

    /** The table of the check `session` (#459): the sender owns the open session, and the request is for it. */
    private checkSession(what: string, user: SvtWpAgentNextMockUser, sessionId: number | null): void {
        const session = this.db.session
        const outcome = svtWpAgentNextCheckSession(session, user.id, sessionId)
        if (outcome === 'passes') {
            return
        }
        if (!session) {
            throw locked(TEXT.needsSession(what))
        }
        const name = this.ownerName(session)
        switch (outcome) {
            case 'otherId':
                throw locked(TEXT.notOpenSession(sessionId ?? 0, name, session.process, session.openedAt))
            case 'needsId':
                throw locked(TEXT.needsSessionId(name, session.process, session.openedAt))
            default:
                throw locked(this.heldBy(session))
        }
    }

    private checkToolRunning(): void {
        if (this.toolRunning) {
            return
        }
        const exit = this.current.tool.lastExit
        throw refusal(503, exit
            ? `${TEXT.toolNotRunning} (it ended: ${exitText(exit)} at ${exit.at}): wait until it runs again`
            : TEXT.toolNotRunning)
    }

    /** `machineRecord` reads the record now, not the copy of the state (#430). */
    private checkMachineRecord(): void {
        if (this.dbDown) {
            throw refusal(503, TEXT.dbDoesNotAnswer(this.dbDownReason))
        }
        const { address, port } = this.db.machine
        if (!address.trim() || !Number.isInteger(port) || port < 1 || port > 65535) {
            throw refusal(409, TEXT.noAddress(this.machineName))
        }
    }

    private checkNoOldAgent(): void {
        const { active, seenAt } = this.current.oldAgent
        if (active && seenAt) {
            throw refusal(409, TEXT.oldAgent(this.machineName, Math.max(0, Math.round((Date.now() - Date.parse(seenAt)) / 1000))))
        }
    }

    private checkWaferLoaded(): void {
        const setup = this.current.setup
        if (setup === null) {
            throw refusal(503, TEXT.setupUnknown(this.machineName))
        }
        if (setup.wafer === null) {
            throw refusal(409, TEXT.noWafer(this.machineName))
        }
        if (setup.wafer.loadId === null) {
            throw refusal(409, TEXT.noLoadRecord(this.machineName))
        }
    }

    private takeSlot(what: string): void {
        if (this.slot) {
            throw refusal(409, TEXT.running(this.slot.what, this.slot.since))
        }
        this.slot = { what, since: new Date().toISOString() }
    }

    private freeSlot(): void {
        this.slot = null
    }

    /** The DB was read since the start (#432: else 503), and it has the record (else 404). */
    private requireMachineRead(): void {
        if (!this.state.dbEverRead) {
            throw refusal(503, TEXT.dbDoesNotAnswer(this.current.db.lastError ?? 'the machine was not read from the DB yet'))
        }
        if (this.current.machine === null) {
            throw refusal(404, TEXT.noRecord(this.machineName))
        }
    }

    /**
     * The session messages (#432), after `user` and `role`: 503 when the machine was never read from the DB, or while the
     * "DB agent" does not answer (`_Mock dbDown`): the session of the state may be old, so nothing is decided on it.
     */
    private requireSessionDb(): void {
        if (!this.state.dbEverRead) {
            throw refusal(503, TEXT.dbDoesNotAnswer(this.current.db.lastError ?? 'the machine was not read from the DB yet'))
        }
        this.requireDb()
    }

    /** A write needs the "DB agent": 503 while `_Mock dbDown` is on. */
    private requireDb(): void {
        if (this.dbDown) {
            throw refusal(503, TEXT.dbDoesNotAnswer(this.dbDownReason))
        }
    }

    /** A write of the setup: a refusal of the DB agent is 400 with its text. */
    private writeDb(write: () => void): void {
        try {
            write()
        }
        catch (error) {
            if (error instanceof SvtWpAgentNextMockDbError) {
                throw badRequest(error.message)
            }
            throw error
        }
    }

    private takeRequestId(value: unknown): string {
        const now = Date.now()
        for (const [id, at] of this.requestIds) {
            if (now - at > REQUEST_IDS_MS) {
                this.requestIds.delete(id)
            }
        }
        if (value === undefined || value === null) {
            const id = randomUUID()
            this.requestIds.set(id, now)
            return id
        }
        if (typeof value !== 'string' || !REQUEST_ID.test(value)) {
            throw badRequest('requestId must be 1 to 64 characters, each one of A-Z, a-z, 0-9, ".", "_" or "-" (a UUID fits)')
        }
        if (this.requestIds.has(value)) {
            throw refusal(409, TEXT.takenBefore(value))
        }
        this.requestIds.set(value, now)
        return value
    }

    // SESSIONS

    /**
     * The table of `OpenSession` (`mayTakeOver` false) and `TakeOverSession` (true), #459: with no session, a new one; the
     * sender's manual session for a `Manual` request, as it is; the sender's session in any other case is 423
     * (`OpenSession`) or taken over; another user's is 423, or taken over (`role` checked `Expert` for it).
     */
    private openFor(user: SvtWpAgentNextMockUser, process: string, mayTakeOver: boolean): EpicWpAgentStateSession {
        this.requireSessionDb()
        this.requireMachineRead()
        const session = this.db.session
        const outcome = svtWpAgentNextOpenOutcome(session, user.id, process)
        if (session && outcome === 'return') {
            return this.stateSession(session)
        }
        if (session && !mayTakeOver) {
            throw locked(outcome === 'own'
                ? TEXT.ownSessionHeld(this.ownerName(session), session.process, session.openedAt)
                : this.heldBy(session))
        }
        const opened = this.db.openSession(user.id, process, session !== null)
        this.readDb()
        // The copy of the facts is true from the first moment of the session (#432).
        this.readFactsNow()
        return this.stateSession(opened)
    }

    private stateSession(session: SvtWpAgentNextMockSession): EpicWpAgentStateSession {
        return {
            id: session.id,
            userId: session.userId,
            userName: this.users.find(session.userId)?.name ?? null,
            process: session.process,
            openedAt: session.openedAt,
        }
    }

    private ownerName(session: SvtWpAgentNextMockSession): string {
        return this.users.find(session.userId)?.name ?? `user ${session.userId}`
    }

    private heldBy(session: SvtWpAgentNextMockSession): string {
        return TEXT.heldBy(this.ownerName(session), session.process, session.openedAt)
    }

    // COMMANDS (#430, #433)

    /**
     * One command or function that holds the operation slot (taken by `idle`): `operation` with its progress, the "DB"
     * step of `AlignLoadedWafer`, the read of the open project, the tool's reply, the facts, the alignment record, then
     * `lastResult` and the reply. The slot is freed before the reply.
     */
    private async runOperation(
        run: MockRun,
        user: SvtWpAgentNextMockUser,
        requestId: string,
    ): Promise<{ result: Record<string, unknown>; warnings: string[] }> {
        let toolParams: Record<string, unknown>
        try {
            toolParams = run.params()
        }
        catch (error) {
            this.freeSlot()
            throw error instanceof SvtWpAgentNextMockToolError ? refusal(error.code, error.message) : error
        }
        const { what, command } = run
        const operation = { requestId, command: what, userId: user.id }
        this.update({ operation: { ...operation, startedAt: new Date().toISOString(), progress: null } })
        if (run.prepare) {
            try {
                toolParams = run.prepare()
            }
            catch (error) {
                const refused = error instanceof SvtWpAgentNextMockToolError ? refusal(error.code, error.message) : error
                if (refused instanceof SvtWpAgentNextRequestError) {
                    this.finish(operation, EPIC_WP_AGENT_REPLY_CODE[refused.status], refused.message, [], {})
                    throw refused
                }
                const message = `Unexpected error while processing ${run.type}`
                this.finish(operation, 500, message, [], {})
                this.logger.error(`${what} failed in the mock`, error instanceof Error ? error.stack : String(error))
                throw refusal(500, message)
            }
        }
        if (run.openProject !== null) {
            const refused = await this.openProjectRefusal(run.openProject)
            if (refused) {
                this.finish(operation, refused.code, refused.message, [], {})
                throw refusal(refused.code, refused.message)
            }
        }
        let reply: Awaited<ReturnType<SvtWpAgentNextMockMachine['run']>>
        try {
            reply = await this.machine.run(command, toolParams, { onProgress: (progress) => this.progress(requestId, progress) })
        }
        catch (error) {
            // An AlignWafer that the end of the tool cut short failed too (#433): no FindHome completes it.
            this.alignmentAfterFailure(command)
            const message = error instanceof SvtWpAgentNextMockToolEnded
                ? (this.endReason === 'restart' ? TEXT.toolRestarted(what) : TEXT.toolEnded(what))
                : `Unexpected error while processing ${run.type}`
            const code = error instanceof SvtWpAgentNextMockToolEnded ? 503 : 500
            this.finish(operation, code, message, [], {})
            if (!(error instanceof SvtWpAgentNextMockToolEnded)) {
                this.logger.error(`${what} failed in the mock`, error instanceof Error ? error.stack : String(error))
            }
            throw refusal(code, message)
        }
        if (reply.status === 'Error') {
            this.alignmentAfterFailure(command)
            const change: SvtWpAgentNextStateChange = {}
            const connection = this.current.connection
            if (run.connection === 'connect' && !connection.connected) {
                // A warning that SENTIO may be left in remote mode stays until a new connection (#430, the owner's rule).
                const lastError = connection.lastError !== null && REMOTE_MODE_WARNING.test(connection.lastError)
                    ? connection.lastError
                    : reply.error.message
                change.connection = { ...connection, lastError }
            }
            this.finish(operation, reply.error.code, reply.error.message, [], change)
            if ([409, 500, 503].includes(reply.error.code) && run.needsConnection && this.current.connection.connected) {
                this.ownReadSoon()
            }
            throw refusal(reply.error.code, reply.error.message)
        }
        const data = reply.data
        const warnings: string[] = []
        const change: SvtWpAgentNextStateChange = {}
        if (isObject(data['facts'])) {
            change.facts = this.factsOf(what, data['facts'] as EpicWpAgentStateFacts)
        }
        if (run.connection === 'connect') {
            const connection = this.current.connection
            const target = toolParams as { address: string; port: number }
            const reconnected = !connection.connected || connection.address !== target.address || connection.port !== target.port
                || toolParams['force'] === true
            change.connection = {
                connected: true,
                address: target.address,
                port: target.port,
                since: reconnected || !connection.since ? new Date().toISOString() : connection.since,
                addressChanged: false,
                lastError: null,
            }
        }
        if (run.connection === 'disconnect') {
            // `lastError` stays (as in the agent): it is `null` from a new connection on, and a warning about remote mode
            // stays until a new connection.
            change.connection = { ...NOT_CONNECTED, lastError: this.current.connection.lastError }
        }
        warnings.push(...this.orientationWarnings(command, data))
        warnings.push(...this.recordAlignment(command, data, toolParams, user))
        const message = typeof data['message'] === 'string' ? data['message'] : ''
        this.finish(operation, 0, message, warnings, change)
        return { result: data, warnings }
    }

    /**
     * The open project (#462, decision 4): a read of the machine at that moment (`ShowStatus`, which `_Mock failNext` can
     * fail), whose facts go into the state; then the rule of `commands/` (`svtWpAgentNextOpenProjectRefusal`).
     */
    private async openProjectRefusal(kind: EpicWpAgentFunctionProject): Promise<{ code: number; message: string } | null> {
        let aligned: string | null = null
        if (kind === EpicWpAgentFunctionProject.Alignment) {
            const alignment = this.current.alignment
            if (alignment === null) {
                return { code: 409, message: TEXT.notAligned }
            }
            aligned = alignment.projectName
        }
        let reply: Awaited<ReturnType<SvtWpAgentNextMockMachine['run']>>
        try {
            reply = await this.machine.run('ShowStatus', {})
        }
        catch (error) {
            return { code: 503, message: FUNCTION_TEXT.projectNotRead(error instanceof Error ? error.message : String(error)) }
        }
        if (reply.status === 'Error') {
            return { code: 503, message: FUNCTION_TEXT.projectNotRead(reply.error.message) }
        }
        if (isObject(reply.data['facts'])) {
            this.update({ facts: this.factsOf('ShowStatus', reply.data['facts'] as EpicWpAgentStateFacts) })
        }
        return svtWpAgentNextOpenProjectRefusal(reply.data, aligned)
    }

    /** The tool parameters of a function: `Connect` the address of the record, `MoveToDie` the project of the alignment. */
    private functionParamsOf(name: EpicWpAgentFunction, params: Record<string, unknown>): Record<string, unknown> {
        switch (name) {
            case EpicWpAgentFunction.Connect:
                return this.connectParams(params['force'] === true)
            case EpicWpAgentFunction.MoveToDie: {
                const alignment = this.current.alignment
                if (alignment === null) {
                    throw new SvtWpAgentNextMockToolError(409, TEXT.notAligned)
                }
                return { ...params, projectName: alignment.projectName }
            }
            default:
                return {}
        }
    }

    /**
     * `AlignLoadedWafer` (#462): the project and the loaded wafer from the "DB" (503 while `_Mock dbDown` is on), the rule
     * of the fit of `commands/`, and the parameters of `InitProbing`.
     */
    private alignmentParams(wpProjectId: number): Record<string, unknown> {
        const loaded = this.current.setup?.wafer ?? null
        if (loaded === null) {
            throw refusal(409, TEXT.noWafer(this.machineName))
        }
        this.requireDb()
        const fit = svtWpAgentNextAlignmentFit({
            wpProjectId,
            project: this.db.project(wpProjectId),
            wafer: this.db.waferOf(loaded.id),
            machine: { id: this.db.machine.id, name: this.machineName },
            loaded: { id: loaded.id, orientation: loaded.orientation },
        })
        if (!fit.ok) {
            throw refusal(fit.code, fit.message)
        }
        return { ...fit.params }
    }

    /** What goes to the tool: the address of the record for `Initialize`, the orientations of the setup for two commands (A13). */
    private toolParamsOf(entry: EpicWpAgentCommand, params: Record<string, unknown>): Record<string, unknown> {
        if (entry.origin === 'agent') {
            const checked = checkSvtWpAgentNextMockParams(entry.name, entry.params, params)
            if (entry.name !== SvtWpAgentNextAgentCommand.Initialize) {
                return {}
            }
            return this.connectParams(checked['force'] === true)
        }
        return this.withOrientations(entry.name, params)
    }

    /** `Initialize` of the tool: the address and the port of the record, read now (A3). */
    private connectParams(force: boolean): Record<string, unknown> {
        const record = this.db.machine
        return { address: record.address.trim(), port: record.port, force }
    }

    /** `OpenProject` and `InitProbing` with the orientations of the setup (A13); other commands as they are. */
    private withOrientations(command: string, params: Record<string, unknown>): Record<string, unknown> {
        if (!SVT_WP_AGENT_NEXT_PARAMS_FROM_SETUP[command]) {
            return params
        }
        const setup = this.current.setup
        if (setup === null) {
            throw new SvtWpAgentNextMockToolError(503, TEXT.setupUnknown(this.machineName))
        }
        const out = { ...params }
        if (setup.wafer?.orientation) {
            out['waferOrientation'] = setup.wafer.orientation
        }
        if (setup.probeCard?.orientation) {
            out['probeCardOrientation'] = setup.probeCard.orientation
        }
        return out
    }

    private progress(requestId: string, progress: EpicWpAgentStateOperationProgress): void {
        const operation = this.current.operation
        if (operation?.requestId === requestId) {
            this.update({ operation: { ...operation, progress } })
        }
    }

    /** The end of an operation: the slot is free, `operation` null, `lastResult` set; with the rest of the change, one event. */
    private finish(
        operation: { requestId: string; command: string; userId: number },
        code: number,
        message: string,
        warnings: string[],
        change: SvtWpAgentNextStateChange,
    ): void {
        const status = code === 0 ? EpicWpAgentReplyStatus.Success : STATUS_OF_CODE[code] ?? EpicWpAgentReplyStatus.UnexpectedError
        this.freeSlot()
        this.update({
            ...change,
            operation: null,
            lastResult: {
                requestId: operation.requestId,
                command: operation.command,
                userId: operation.userId,
                status,
                code: EPIC_WP_AGENT_REPLY_CODE[status],
                message,
                warnings,
                finishedAt: new Date().toISOString(),
            },
        })
    }

    private factsOf(after: string, facts: Omit<EpicWpAgentStateFacts, 'readAt' | 'after'>): EpicWpAgentStateFacts {
        return { readAt: new Date().toISOString(), after, ...structuredClone(facts) }
    }

    /** `The orientation was not checked: <reason>` when the tool did not compare them (#433). */
    private orientationWarnings(command: string, data: Record<string, unknown>): string[] {
        if (!SVT_WP_AGENT_NEXT_PARAMS_FROM_SETUP[command] || data['orientationChecked'] !== false) {
            return []
        }
        const setup = this.current.setup
        if (!setup?.wafer?.orientation) {
            return [TEXT.notChecked('the wafer orientation is not recorded')]
        }
        if (!setup.probeCard?.orientation) {
            return [TEXT.notChecked('the probe card orientation is not recorded')]
        }
        return [TEXT.notChecked('the project name names no orientation')]
    }

    /**
     * The alignment record after a successful `InitProbing`, or a `FindHome` that follows a successful `AlignWafer` of
     * the same load (#433). Returns the warnings.
     */
    private recordAlignment(
        command: string,
        data: Record<string, unknown>,
        params: Record<string, unknown>,
        user: SvtWpAgentNextMockUser,
    ): string[] {
        const facts = isObject(data['facts']) ? data['facts'] as Partial<EpicWpAgentStateFacts> : {}
        const loadId = this.db.wafer?.loadId ?? null
        if (command === 'InitProbing') {
            // InitProbing aligned on its own die and project: an AlignWafer before it is not what SENTIO has now.
            this.alignWafer = null
            const die = data['alignDie'] as { col: number; row: number }
            return this.writeAlignment({
                projectName: String(data['projectName']),
                alignmentProject: String(data['alignmentProject']),
                die: { col: die.col, row: die.row },
                userId: user.id,
            })
        }
        if (command === 'AlignWafer') {
            this.alignWafer = loadId === null ? null : {
                loadId,
                die: { col: Number(params['align_die_col']), row: Number(params['align_die_row']) },
                projectName: facts.projectName ?? null,
            }
            return []
        }
        const remembered = this.alignWafer
        if (command === 'FindHome' && remembered?.loadId === loadId) {
            const alignmentProject = remembered.projectName
            const projectName = facts.projectName ?? null
            if (!alignmentProject || !projectName) {
                return [TEXT.noProjectReported]
            }
            return this.writeAlignment({ projectName, alignmentProject, die: { ...remembered.die }, userId: user.id })
        }
        return []
    }

    /** An AlignWafer or an InitProbing that failed may have left SENTIO with another alignment (#433). */
    private alignmentAfterFailure(command: string): void {
        if (command === 'AlignWafer' || command === 'InitProbing') {
            this.alignWafer = null
        }
    }

    private writeAlignment(row: Omit<EpicWpAgentStateAlignment, 'loadId' | 'alignedAt'>): string[] {
        let reason: string
        try {
            this.requireDb()
            this.db.addAlignment(row)
            this.readDb()
            return []
        }
        catch (error) {
            reason = error instanceof Error ? error.message : String(error)
            if (error instanceof SvtWpAgentNextRequestError) {
                reason = this.dbDownReason
            }
        }
        const loadId = this.db.wafer?.loadId
        const alignment = this.current.alignment
        const warnings: string[] = [TEXT.notRecorded(reason)]
        if (!alignment || alignment.loadId !== loadId) {
            warnings.push(TEXT.notAlignedAfterAll)
        }
        return warnings
    }

    // THE AGENT COMMANDS

    /** `RestartTool`: ends the tool (a command in flight gets 503) and starts it again; it needs neither the tool nor the slot. */
    private async restartTool(requestId: string, user: SvtWpAgentNextMockUser): Promise<Kafka.ExecuteCommandReplyMessageData> {
        const command = SvtWpAgentNextAgentCommand.RestartTool
        const wasConnected = this.current.connection.connected
        if (!this.restarting) {
            // Also a start that a crash planned: the tool starts now.
            clearTimeout(this.toolTimer)
            if (this.toolRunning) {
                this.endTool('SIGTERM', 'restart')
            }
            this.restarting = new Promise<void>((resolve) => {
                this.toolTimer = setTimeout(() => {
                    this.restarting = undefined
                    this.startTool()
                    resolve()
                }, this.ms(TOOL_RESTART_S))
            })
        }
        await this.restarting
        const warnings = wasConnected ? [TEXT.remoteMode] : []
        const result = { message: TEXT.restarted, toolVersion: this.machine.toolVersion }
        this.update({
            lastResult: {
                requestId,
                command,
                userId: user.id,
                status: EpicWpAgentReplyStatus.Success,
                code: 0,
                message: TEXT.restarted,
                warnings,
                finishedAt: new Date().toISOString(),
            },
        })
        return { requestId, command, result, warnings }
    }

    private startTool(): void {
        this.toolStarts += 1
        this.toolRunning = true
        this.update({
            tool: {
                ...this.current.tool,
                running: true,
                version: this.machine.toolVersion,
                startedAt: new Date().toISOString(),
                restarts: this.toolStarts - 1,
            },
        })
    }

    /**
     * The tool process ends: a command in flight gets the 503 of #430, the connection is gone (#429). A warning that SENTIO
     * may be left in remote mode stays in `lastError` until a new connection (the owner, 2026-11-30): a later end does not
     * replace it.
     */
    private endTool(signal: 'SIGKILL' | 'SIGTERM', reason: 'crash' | 'restart'): void {
        const { connected: wasConnected, lastError: previous } = this.current.connection
        const exit = { code: null, signal, at: new Date().toISOString() }
        this.endReason = reason
        this.toolRunning = false
        this.machine.endTool()
        const lastError = wasConnected
            ? TEXT.endedWhileConnected(exitText(exit))
            : previous !== null && REMOTE_MODE_WARNING.test(previous) ? previous : TEXT.ended(exitText(exit))
        this.update({
            tool: { ...this.current.tool, running: false, lastExit: exit },
            connection: { ...NOT_CONNECTED, lastError },
        })
    }

    // _Mock

    private mockAction(entry: EpicWpAgentCommand, params: Record<string, unknown>): Record<string, unknown> {
        const checked = agentParams(entry, params)
        const action = checked['action'] as SvtWpAgentNextMockAction
        const on = checked['on'] !== false
        const switched = [SvtWpAgentNextMockAction.OldAgent, SvtWpAgentNextMockAction.DbDown].includes(action)
        this.logger.warn(`_Mock ${action}${switched ? ` ${on ? 'on' : 'off'}` : ''}`)
        switch (action) {
            case SvtWpAgentNextMockAction.DropConnection: {
                const wasConnected = this.current.connection.connected
                this.machine.dropConnection()
                if (wasConnected) {
                    this.update({
                        connection: { ...NOT_CONNECTED, lastError: TEXT.connectionLost },
                    })
                }
                return { message: `The machine is lost: Initialize answers 503 until _Mock ${SvtWpAgentNextMockAction.Restore}` }
            }
            case SvtWpAgentNextMockAction.ToolCrash:
                if (!this.toolRunning) {
                    throw refusal(409, 'The tool is not running: it starts again by itself')
                }
                this.endTool('SIGKILL', 'crash')
                clearTimeout(this.toolTimer)
                this.toolTimer = setTimeout(() => this.startTool(), this.ms(TOOL_RESTART_AFTER_CRASH_S))
                return {
                    message: `The tool ended (signal SIGKILL): it runs again in ${TOOL_RESTART_AFTER_CRASH_S * this.config.mock.speed} s, `
                        + 'not connected',
                }
            case SvtWpAgentNextMockAction.FailNext:
                this.machine.failNext(checked['code'] as SvtWpAgentNextMockToolCode, String(checked['message']))
                return { message: `The next tool command fails with ${String(checked['code'])}` }
            case SvtWpAgentNextMockAction.HangNext:
                this.machine.hangNext(checked['seconds'] as number)
                return { message: `The next tool command waits ${String(checked['seconds'])} s before it runs` }
            case SvtWpAgentNextMockAction.OldAgent:
                this.setOldAgent(on)
                return { message: on ? 'An old WPAgent listener runs for this machine' : 'No old WPAgent listener runs for this machine' }
            case SvtWpAgentNextMockAction.DbDown:
                this.setDbDown(on)
                return { message: on ? 'The DB agent does not answer' : 'The DB agent answers' }
            case SvtWpAgentNextMockAction.SetAddress: {
                const address = checked['address'] as string | null
                const port = checked['port'] as number | null
                if (address === null && port === null) {
                    throw badRequest('setAddress needs address or port')
                }
                this.db.setAddress(address, port)
                this.readDb()
                return { message: `The machine record says ${this.db.machine.address}:${this.db.machine.port}` }
            }
            case SvtWpAgentNextMockAction.CloseProject:
                this.machine.closeProject()
                return {
                    message: 'SENTIO has no project open: a function that moves the chuck is refused until AlignLoadedWafer (or the raw '
                        + 'OpenProject) opens one',
                }
            case SvtWpAgentNextMockAction.Restore:
                this.machine.restore()
                this.setOldAgent(false)
                this.setDbDown(false)
                return { message: 'The machine is reachable, no old WPAgent runs, the DB agent answers, and nothing is pending' }
        }
    }

    private setOldAgent(on: boolean): void {
        clearInterval(this.oldAgentTimer)
        this.oldAgentTimer = undefined
        if (!on) {
            const { seenAt } = this.current.oldAgent
            this.update({ oldAgent: { active: false, seenAt } })
            return
        }
        const beat = () => this.update({ oldAgent: { active: true, seenAt: new Date().toISOString() } })
        beat()
        this.oldAgentTimer = setInterval(beat, OLD_AGENT_HEARTBEAT_MS)
    }

    private setDbDown(on: boolean): void {
        const was = this.dbDown
        this.dbDown = on
        if (on && !was) {
            this.update({ db: { ok: false, lastError: this.dbDownReason, checkedAt: new Date().toISOString() } })
        }
        if (!on && was) {
            this.readDb()
        }
    }

    // THE READS

    private onTick(): void {
        if (!this.instance.isActive) {
            return
        }
        this.readDb()
        this.readDuringSession()
    }

    /**
     * The read of the machine's data from the "DB" (#428: every period while active, and on activation): the record,
     * the setup, the alignment and the session; `connection.addressChanged` with it (#430). While `_Mock dbDown` is on,
     * `db.ok` is false and the rest stays as it was.
     */
    private readDb(): void {
        const checkedAt = new Date().toISOString()
        if (this.dbDown) {
            this.update({ db: { ok: false, lastError: this.dbDownReason, checkedAt } })
            return
        }
        this.state.markDbRead()
        const connection = this.current.connection
        const machine = this.db.machine
        const addressChanged = connection.connected && (machine.address.trim() !== connection.address || machine.port !== connection.port)
        this.update({
            db: { ok: true, lastError: null, checkedAt },
            machine: { ...machine },
            setup: this.db.setup,
            alignment: this.db.alignment,
            session: this.db.session ? this.stateSession(this.db.session) : null,
            connection: { ...connection, addressChanged },
        })
    }

    /** The read during a session (#432): a session is open, the tool connected, nothing runs, and the copy is one period old. */
    private readDuringSession(): void {
        const state = this.current
        if (!this.db.session || !state.connection.connected || this.slot || !this.toolRunning) {
            return
        }
        const age = state.facts ? Date.now() - Date.parse(state.facts.readAt) : Infinity
        if (age >= this.config.stateIntervalMs - 500) {
            this.readFactsNow()
        }
    }

    /** A read of the agent's own (`ShowStatus`): the facts of the machine, when connected. */
    private readFactsNow(): void {
        if (this.machine.connected && this.current.connection.connected) {
            this.update({ facts: this.factsOf('ShowStatus', this.machine.facts()) })
        }
    }

    /** The read after a failed command (#430): it does not hold the slot, and the reply does not wait for it. */
    private ownReadSoon(): void {
        clearTimeout(this.ownReadTimer)
        this.ownReadTimer = setTimeout(() => {
            if (!this.slot) {
                this.readFactsNow()
            }
        }, this.ms(OWN_READ_S))
    }

    /**
     * Every change of the state goes through here. `hints` follow the facts and the connection, and
     * `connection.addressChanged` the record and the connection: the state service derives them (#430).
     */
    private update(change: SvtWpAgentNextStateChange): void {
        this.state.update(change)
    }

    private ms(seconds: number): number {
        return seconds * 1000 * this.config.mock.speed
    }

}

/**
 * The parameters of a command of the agent (`RestartTool`) or of the mock (`_Mock`) against its schema: a wrong one is a
 * refusal with the code and the text of the parameter check (400), never an unexpected error.
 */
function agentParams(entry: EpicWpAgentCommand, params: Record<string, unknown>): Record<string, unknown> {
    try {
        return checkSvtWpAgentNextMockParams(entry.name, entry.params, params)
    }
    catch (error) {
        throw error instanceof SvtWpAgentNextMockToolError ? refusal(error.code, error.message) : error
    }
}

function userRequires(): EpicWpAgentRequirement[] {
    return [EpicWpAgentRequirement.User, EpicWpAgentRequirement.Role]
}

function setupRequires(): EpicWpAgentRequirement[] {
    return [EpicWpAgentRequirement.User, EpicWpAgentRequirement.Role, EpicWpAgentRequirement.Session, EpicWpAgentRequirement.Idle]
}

/** `sessionId` of a request (#459): an id, or `null` (a manual request); 400 for anything else. */
function sessionIdOf(data: Record<string, unknown>): number | null {
    const form = svtWpAgentNextSessionIdOf(data)
    if (!form.ok) {
        throw badRequest(TEXT.badSessionId)
    }
    return form.sessionId
}

/** `process` of a session message: 1 to 50 characters after trimming; `Manual` when absent. */
function processOf(data: Record<string, unknown>): string {
    const value = data['process']
    if (value === undefined || value === null) {
        return Kafka.DEFAULT_SESSION_PROCESS
    }
    const text = typeof value === 'string' ? value.trim() : ''
    if (text.length < 1 || text.length > 50) {
        throw badRequest('process must be a text of 1 to 50 characters')
    }
    return text
}

/** `waferId` or `probeCardId`: an integer, or `null`. */
function idOf(data: Record<string, unknown>, key: string): number | null {
    const value = data[key]
    if (value === null) {
        return null
    }
    if (!Number.isInteger(value)) {
        throw badRequest(`${key} must be an integer, or null`)
    }
    return value as number
}

/** `orientation`: a text, or `null`; the key is required, as in the contract (a missing one is 400). */
function orientationOf(data: Record<string, unknown>): string | null {
    const value = data['orientation']
    if (value === null) {
        return null
    }
    if (typeof value !== 'string') {
        throw badRequest('orientation must be a text (North, East, South or West), or null')
    }
    return value.trim() || null
}

function exitText(exit: { code: number | null; signal: string | null }): string {
    return exit.signal ? `signal ${exit.signal}` : `exit code ${exit.code ?? 'unknown'}`
}
