import { randomUUID } from 'node:crypto'

import { Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import {
    EPIC_WP_AGENT_REPLY_CODE,
    SvtUserRole,
    EpicWpAgentCommand,
    EpicWpAgentFunctionProject,
    EpicWpAgentReplyStatus,
    EpicWpAgentRequirement,
    EpicWpAgentStateConnection,
    EpicWpAgentStateOperation,
} from 'svt-ts-types'
import { SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import {
    SVT_WP_AGENT_NEXT_FUNCTION_TEXT as FUNCTION_TEXT,
    SVT_WP_AGENT_NEXT_PARAMS_FROM_SETUP,
    SVT_WP_AGENT_NEXT_TOOL_COMMANDS_LEFT_OUT,
    SvtWpAgentNextAgentCommand,
    svtWpAgentNextForceOf,
    svtWpAgentNextOpenProjectRefusal,
    svtWpAgentNextSessionIdOf,
} from '..'
import { SvtWpAgentNextConfig } from '../../../config'
import { SvtWpAgentNextRequestContext, SvtWpAgentNextRequestError } from '../../dispatch'
import { errorText, SvtWpAgentNextInstanceService, SvtWpAgentNextSeenRequests } from '../../kafka'
import { SvtWpAgentNextStateChange, SvtWpAgentNextStateService } from '../../state'
import {
    svtWpAgentNextExitText,
    svtWpAgentNextIsRemoteModeWarning,
    SvtWpAgentNextToolCommands,
    SvtWpAgentNextToolEndedError,
    SvtWpAgentNextToolProcess,
    SvtWpAgentNextToolProgress,
    SvtWpAgentNextToolReady,
    SvtWpAgentNextToolReply,
} from '../../tool'

import { SvtWpAgentNextAlignments } from './svt-wp-agent-next-alignments.service'
import {
    SVT_WP_AGENT_NEXT_COMMAND_DEFAULT_SETTINGS,
    SVT_WP_AGENT_NEXT_COMMAND_SETTINGS,
    SvtWpAgentNextCommandSettings,
} from './svt-wp-agent-next-command-settings'
import { SVT_WP_AGENT_NEXT_COMMAND_TEXT as TEXT, svtWpAgentNextStatusOfToolCode } from './svt-wp-agent-next-command-texts'
import { svtWpAgentNextFactsOf } from './svt-wp-agent-next-facts'
import { SvtWpAgentNextOperationSlot, SvtWpAgentNextSlotHolder } from './svt-wp-agent-next-operation-slot.service'
import { SvtWpAgentNextOwnReads } from './svt-wp-agent-next-own-reads.service'
import { SvtWpAgentNextChecked, SvtWpAgentNextRequirements } from './svt-wp-agent-next-requirements.service'


import Kafka = SvtWpAgentNextKafka

/** What the pipeline uses of the tool process (a spec gives a fake with the same members). */
export type SvtWpAgentNextToolPort =
    Pick<SvtWpAgentNextToolProcess, 'running' | 'startCount' | 'stopping' | 'request' | 'terminate' | 'start' | 'onReady'>

/** What the pipeline uses of the command list of the tool. */
export type SvtWpAgentNextCommandSource = Pick<SvtWpAgentNextToolCommands, 'everWorked' | 'commands'>

/** A `requestId` of `ExecuteCommand`: 1 to 64 characters of `A-Z a-z 0-9 . _ -` (the contract). */
const REQUEST_ID = /^[A-Za-z0-9._-]{1,64}$/

/** The connection after `Disconnect` (`lastError` aside). */
const NOT_CONNECTED: EpicWpAgentStateConnection = {
    connected: false,
    address: null,
    port: null,
    since: null,
    addressChanged: false,
    lastError: null,
}

/** The codes of a failed command after which the agent reads the facts (step 8): the machine may have moved. */
const READ_AFTER_CODES: readonly number[] = [409, 500, 503]

/** Accepted and ignored in every request of the tool (D13 of the tool plan), so in the agent's commands too. */
const IGNORED_PARAMS: readonly string[] = ['user', 'waferAgentName']
/** The two orientations of `OpenProject` and `InitProbing` that come from the setup of the machine record (A13). */
const WAFER_ORIENTATION = 'waferOrientation'
const PROBE_CARD_ORIENTATION = 'probeCardOrientation'
/** The read of the machine that tells the open project (#462). */
const SHOW_STATUS = 'ShowStatus'

type Operation = Pick<EpicWpAgentStateOperation, 'requestId' | 'command' | 'userId'>

/** A tool command and its parameters, as the tool gets them. */
export type SvtWpAgentNextToolRequest = { command: string; params: Record<string, unknown> }

/**
 * What a run sends the tool. `connect` and `disconnect` are the one implementation of the agent commands `Initialize`
 * and `Disconnect` and of the functions `Connect` and `Disconnect` (#462): `connect` sends the tool `Initialize` with the
 * address and the port of the record that `machineRecord` read now (A3), and both change `connection` of the state.
 */
export type SvtWpAgentNextRunTool =
    | { kind: 'connect'; force: boolean }
    | { kind: 'disconnect' }
    | ({ kind: 'command' } & SvtWpAgentNextToolRequest)

/**
 * A run that a caller prepared: the second way into the pipeline (#462, the functions). Everything after the checks is
 * the run of a command of `ExecuteCommand`: the operation slot, `operation` and `lastResult` with {@link what} as
 * `command`, the wait for a read of the agent's own, the `progress` events, the facts of the reply, the read after a
 * failure, the record of an alignment, nothing while the instance is not active.
 */
export type SvtWpAgentNextPreparedRun = {
    /** The message type of the request: the texts of `user` and of an error that the agent did not expect name it. */
    type: string
    /** What it is called: `<what>` of the texts of the checks, `command` of `operation` and of `lastResult`. */
    what: string
    level: SvtUserRole
    requires: readonly EpicWpAgentRequirement[]
    /** After a 409, 500 or 503 of the tool, while connected: one read of the facts (the machine may have moved). */
    needsConnection: boolean
    /**
     * The project that SENTIO must have open: the agent reads the machine (`ShowStatus`) before it sends the command, and
     * refuses the move without it. `null`: no read.
     */
    openProject: EpicWpAgentFunctionProject | null
    /** What goes to the tool, after the checks. A refusal frees the slot; nothing else was set. */
    tool: (checked: SvtWpAgentNextChecked) => SvtWpAgentNextRunTool
    /**
     * A step after the checks, with the slot held and `operation` set, before the tool (the reads of the DB of
     * `AlignLoadedWafer`): it gives the tool command that is sent (with the orientations of the setup added). Its refusal
     * (a `SvtWpAgentNextRequestError`) ends the operation, with `lastResult`.
     */
    prepare?: (checked: SvtWpAgentNextChecked) => Promise<SvtWpAgentNextToolRequest>
}

/** The run of a command inside the pipeline, after the checks. */
type Run = Omit<SvtWpAgentNextPreparedRun, 'level' | 'requires'>

/** What the tool got, and how its reply changes the connection. */
type Sent = SvtWpAgentNextToolRequest & { connection: 'connect' | 'disconnect' | null; force: boolean }

/** What a run gives its caller: the reply data without its frame. */
type RunResult = { result: Record<string, unknown>; warnings: string[] }

function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function badRequest(message: string): SvtWpAgentNextRequestError {
    return SvtWpAgentNextRequestError.badRequest(message)
}

/**
 * `ExecuteCommand` (the plan, "How a command runs"; #430): the checks of the request, the requirement checks of the
 * command, the run, and what the state shows of it.
 *
 * 1. The data: `command` a text that is not empty, `params` an object, `requestId` of 1 to 64 characters of
 *    `A-Z a-z 0-9 . _ -` (400); a `requestId` taken in the last 10 minutes (409); a name that is not in the command list
 *    (404, never passed to the tool); a tool command while the list of the tool is not known (503); an orientation that
 *    comes from the machine record, sent by the caller (400; #433).
 * 2. The checks of `requires` ({@link SvtWpAgentNextRequirements}); `idle` takes the slot.
 * 3. The run of a command that holds the slot: `operation`, a wait for a read of the agent's own (at most until it is
 *    30 s old), the request to the tool with its `progress` (with the orientations of the setup for `OpenProject` and
 *    `InitProbing`, A13), the facts of the reply, the record of an alignment ({@link SvtWpAgentNextAlignments}, A12),
 *    the slot freed with `operation` null and `lastResult` (with the warnings) in one change, the reply, and after a
 *    failure (409, 500, 503) of a command that needs the connection, one read of the facts that the reply does not wait
 *    for.
 * 4. The agent's commands: `Initialize` connects to the address of the record that `machineRecord` read now; `Disconnect`;
 *    `RestartTool` ends the tool and starts it again, without the slot.
 *
 * The functions (#462) come in by a second way, {@link runPrepared}: a run that the module of the functions prepared (its
 * name, level and `requires`, the tool command, a step with the slot held, the open project to read before the move),
 * and from the checks on the same run. `Connect` and `Disconnect` are the code of `Initialize` and `Disconnect`.
 *
 * Nothing is retried. While the instance is not active, nothing runs: a command that passed its checks then is refused
 * (503) and never sent. When the instance gives the machine up while connected (standby, the stop, or not active again
 * within 30 s of losing the partition), it sends `Disconnect` (after the command in flight), so that the machine is
 * given back; a consumer of requests that is back within 30 s keeps the connection (the owner's decision of 2026-12-01).
 */
@Injectable()
export class SvtWpAgentNextCommandPipeline implements OnModuleInit {

    private readonly logger = new Logger(SvtWpAgentNextCommandPipeline.name)
    private readonly settings: SvtWpAgentNextCommandSettings
    private readonly requestIds = new SvtWpAgentNextSeenRequests()
    private readonly machineName: string
    /** The `RestartTool` that runs: a second one waits for it. */
    private restarting: Promise<SvtWpAgentNextToolReady | null> | null = null
    /** The starts of the tool whose run `RestartTool` ended: a command in flight there was cut by the restart. */
    private readonly restartedStarts = new Set<number>()
    /** The `Disconnect` of an instance that is not active any more is on its way. */
    private givingBack = false

    constructor(
        configService: ConfigService<SvtWpAgentNextConfig, true>,
        private readonly state: SvtWpAgentNextStateService,
        private readonly slot: SvtWpAgentNextOperationSlot,
        private readonly requirements: SvtWpAgentNextRequirements,
        private readonly ownReads: SvtWpAgentNextOwnReads,
        private readonly instance: SvtWpAgentNextInstanceService,
        private readonly alignments: SvtWpAgentNextAlignments,
        @Inject(SvtWpAgentNextToolProcess) private readonly tool: SvtWpAgentNextToolPort,
        @Inject(SvtWpAgentNextToolCommands) private readonly commands: SvtWpAgentNextCommandSource,
        @Optional() @Inject(SVT_WP_AGENT_NEXT_COMMAND_SETTINGS) settings?: SvtWpAgentNextCommandSettings,
    ) {
        this.settings = settings ?? SVT_WP_AGENT_NEXT_COMMAND_DEFAULT_SETTINGS
        this.machineName = configService.get('machineName', { infer: true })
    }

    onModuleInit(): void {
        this.instance.onRelease(() => this.giveBack())
    }

    /** `ExecuteCommand`: its reply data, or a `SvtWpAgentNextRequestError` with the refusal or the failure. */
    async execute(data: Record<string, unknown>, context: SvtWpAgentNextRequestContext): Promise<Kafka.ExecuteCommandReplyMessageData> {
        const name = data['command']
        if (typeof name !== 'string' || !name.trim()) {
            throw badRequest(TEXT.badCommand)
        }
        const params = data['params'] ?? {}
        if (!isObject(params)) {
            throw badRequest(TEXT.badParams)
        }
        // Before the requestId is taken: a request refused for its sessionId does not use its requestId up (#459).
        const sessionId = svtWpAgentNextSessionIdOf(data)
        if (!sessionId.ok) {
            throw badRequest(TEXT.badSessionId)
        }
        const requestId = this.takeRequestId(data['requestId'])
        const entry = this.find(name)
        if (entry.origin === 'tool') {
            for (const parameter of SVT_WP_AGENT_NEXT_PARAMS_FROM_SETUP[entry.name] ?? []) {
                if (parameter in params) {
                    throw badRequest(TEXT.fromRecord(parameter))
                }
            }
        }
        const checked = await this.requirements.check(
            {
                type: Kafka.MessageType.ExecuteCommand,
                what: entry.name,
                command: entry,
                level: entry.level,
                sessionId: sessionId.sessionId,
                context,
            },
            entry.requires,
        )
        if (!this.instance.isActive) {
            // The instance lost the partition while the checks ran (a read of the DB agent): it runs nothing now.
            this.slot.free(checked.slot)
            throw SvtWpAgentNextRequestError.unavailable(TEXT.notActive(this.machineName))
        }
        if (entry.origin === 'agent' && entry.name === SvtWpAgentNextAgentCommand.RestartTool) {
            try {
                agentParams(entry.name, params)
            }
            catch (error) {
                this.slot.free(checked.slot)
                throw error
            }
            return this.restartTool(requestId, checked)
        }
        const run: Run = {
            type: Kafka.MessageType.ExecuteCommand,
            what: entry.name,
            needsConnection: entry.needsConnection,
            openProject: null,
            tool: () => commandTool(entry, params),
        }
        const { result, warnings } = await this.run(run, requestId, checked)
        return { requestId, command: entry.name, result, warnings }
    }

    /**
     * The second way in (#462): a run that a caller prepared (a function), with the `data` of its request for `sessionId`
     * and `requestId`. The caller has checked the keys of its own before; then, as in `ExecuteCommand`, `sessionId` (400),
     * the `requestId` is taken (400, 409), the checks of `requires` in their order, and the run.
     */
    async runPrepared(
        data: Record<string, unknown>,
        prepared: SvtWpAgentNextPreparedRun,
        context: SvtWpAgentNextRequestContext,
    ): Promise<Kafka.FunctionReplyMessageData> {
        const sessionId = svtWpAgentNextSessionIdOf(data)
        if (!sessionId.ok) {
            throw badRequest(TEXT.badSessionId)
        }
        const requestId = this.takeRequestId(data['requestId'])
        const checked = await this.requirements.check(
            {
                type: prepared.type,
                what: prepared.what,
                command: null,
                level: prepared.level,
                sessionId: sessionId.sessionId,
                context,
            },
            prepared.requires,
        )
        if (!this.instance.isActive) {
            this.slot.free(checked.slot)
            throw SvtWpAgentNextRequestError.unavailable(TEXT.notActive(this.machineName))
        }
        const { result, warnings } = await this.run(prepared, requestId, checked)
        return { requestId, result, warnings }
    }

    // BEFORE THE CHECKS

    /** The `requestId` of the request, or a new UUID. One that was taken in the last 10 minutes is refused (409). */
    private takeRequestId(value: unknown): string {
        if (value === undefined || value === null) {
            return randomUUID()
        }
        if (typeof value !== 'string' || !REQUEST_ID.test(value)) {
            throw badRequest(TEXT.badRequestId)
        }
        if (!this.requestIds.take(value)) {
            throw new SvtWpAgentNextRequestError(EpicWpAgentReplyStatus.Conflict, TEXT.takenBefore(value))
        }
        return value
    }

    /**
     * The entry of the command list. A name that is not in it is unknown (404); while the list of the tool is not known
     * yet, only the agent's commands are known, and any other name may be a tool command (503). A name that the list
     * always leaves out (`Shutdown`) is unknown either way.
     */
    private find(name: string): EpicWpAgentCommand {
        const entry = this.commands.commands().commands.find((command) => command.name === name)
        if (entry) {
            return entry
        }
        const agentCommand = (Object.values(SvtWpAgentNextAgentCommand) as string[]).includes(name)
        if (!this.commands.everWorked && !agentCommand && !SVT_WP_AGENT_NEXT_TOOL_COMMANDS_LEFT_OUT.includes(name)) {
            throw SvtWpAgentNextRequestError.unavailable(TEXT.listNotKnown)
        }
        throw new SvtWpAgentNextRequestError(EpicWpAgentReplyStatus.NotFound, TEXT.unknownCommand(name))
    }

    // THE RUN OF A COMMAND

    private async run(run: Run, requestId: string, checked: SvtWpAgentNextChecked): Promise<RunResult> {
        const holder = checked.slot ?? this.slot.take(run.what)
        if (!holder) {
            // Every command but RestartTool, and every function, has `idle` in its requires; this is the guard of the one slot.
            const busy = this.slot.holder
            throw new SvtWpAgentNextRequestError(
                EpicWpAgentReplyStatus.Conflict,
                TEXT.running(busy?.what ?? 'A command', busy?.since ?? ''),
            )
        }
        let request: Sent
        try {
            request = this.sentOf(run.tool(checked), checked)
        }
        catch (error) {
            this.slot.free(holder)
            throw error
        }
        const operation: Operation = { requestId, command: run.what, userId: checked.userId }
        this.state.update({ operation: { ...operation, startedAt: new Date().toISOString(), progress: null } })

        if (run.prepare) {
            try {
                const prepared = await run.prepare(checked)
                request = { ...request, command: prepared.command, params: this.withOrientations(prepared.command, prepared.params) }
            }
            catch (error) {
                if (error instanceof SvtWpAgentNextRequestError) {
                    return this.refuse(operation, holder, error.status, error.message)
                }
                this.logger.error(`${run.what} failed in the agent`, error instanceof Error ? error.stack : String(error))
                return this.refuse(operation, holder, EpicWpAgentReplyStatus.UnexpectedError, TEXT.unexpected(run.type))
            }
        }

        await this.beforeTheTool(operation, holder)
        if (run.openProject !== null) {
            const refusal = await this.openProjectRefusal(run.openProject)
            if (refusal) {
                return this.refuse(operation, holder, refusal.status, refusal.message)
            }
            // The read took a moment: the instance and the tool are looked at again before the move.
            await this.beforeTheTool(operation, holder, false)
        }

        const start = this.tool.startCount
        let reply: SvtWpAgentNextToolReply
        try {
            reply = await this.tool.request(request.command, request.params, {
                onProgress: (progress) => this.progress(requestId, progress),
            })
        }
        catch (error) {
            this.alignments.afterFailure(request.command)
            if (error instanceof SvtWpAgentNextToolEndedError) {
                const text = this.restartedStarts.has(start) ? TEXT.toolRestarted(run.what) : TEXT.toolEnded(run.what)
                this.logger.warn(text)
                return this.refuse(operation, holder, EpicWpAgentReplyStatus.Unavailable, text)
            }
            this.logger.error(`${run.what} failed in the agent`, error instanceof Error ? error.stack : String(error))
            return this.refuse(operation, holder, EpicWpAgentReplyStatus.UnexpectedError, TEXT.unexpected(run.type))
        }

        if (reply.status === 'Error') {
            this.alignments.afterFailure(request.command)
            const status = svtWpAgentNextStatusOfToolCode(reply.error.code)
            const change: SvtWpAgentNextStateChange = {}
            if (request.connection === 'connect') {
                const connection = this.connectionAfterFailedInitialize(reply.error.message)
                if (connection) {
                    change.connection = connection
                }
            }
            this.finish(operation, holder, status, reply.error.message, [], change)
            if (READ_AFTER_CODES.includes(EPIC_WP_AGENT_REPLY_CODE[status]) && run.needsConnection) {
                // The reply had no facts, and the machine may have moved (state decision 8): one read of the agent's
                // own, which the reply does not wait for.
                this.ownReads.readFacts()
            }
            throw new SvtWpAgentNextRequestError(status, reply.error.message)
        }

        const data = isObject(reply.data) ? reply.data : {}
        const change: SvtWpAgentNextStateChange = {}
        if (isObject(data['facts'])) {
            change.facts = svtWpAgentNextFactsOf(data['facts'], run.what)
        }
        if (request.connection === 'connect') {
            change.connection = this.connectionAfterInitialize(request, data)
        }
        if (request.connection === 'disconnect') {
            change.connection = { ...NOT_CONNECTED, lastError: this.state.current.connection.lastError }
        }
        const warnings: string[] = []
        warnings.push(...orientationWarnings(request.command, request.params, data))
        // The record of an alignment is part of the command (#433): the slot stays held until the DB agent has answered,
        // so that no SetLoadedWafer comes between an alignment and its record. It knows a run by the tool command that it
        // sent (#462): a function and a raw command are recorded the same way.
        const outcome = await this.alignments.afterSuccess(request.command, request.params, data, checked.userId)
        warnings.push(...outcome.warnings)
        if (outcome.alignment) {
            change.alignment = outcome.alignment
        }
        const message = typeof data['message'] === 'string' ? data['message'] : ''
        this.finish(operation, holder, EpicWpAgentReplyStatus.Success, message, warnings, change)
        return { result: data, warnings }
    }

    /**
     * Steps 2 and 3 of the run, before anything goes to the tool: the wait for a read of the agent's own (at most until it
     * is 30 s old; `wait` false after the read of the open project, which held the slot), then the instance is active and
     * the tool runs. A refusal ends the operation (`lastResult`); the command was never sent.
     */
    private async beforeTheTool(operation: Operation, holder: SvtWpAgentNextSlotHolder, wait = true): Promise<void> {
        if (wait) {
            const waited = await this.ownReads.waitFor()
            if (!waited.ok) {
                this.refuse(operation, holder, EpicWpAgentReplyStatus.Unavailable, TEXT.machineDoesNotAnswer(waited.since))
            }
        }
        if (!this.instance.isActive) {
            // The instance lost the partition meanwhile: the command was never sent.
            this.refuse(operation, holder, EpicWpAgentReplyStatus.Unavailable, TEXT.notActive(this.machineName))
        }
        if (!this.tool.running) {
            // The tool ended meanwhile: the command was never sent.
            const exit = this.state.current.tool.lastExit
            this.refuse(operation, holder, EpicWpAgentReplyStatus.Unavailable, exit
                ? TEXT.toolNotRunningSince(svtWpAgentNextExitText(exit), exit.at)
                : TEXT.toolNotRunning)
        }
    }

    /**
     * The open project (#462, decision 4): a function that moves the chuck with the heights of the project moves nothing
     * unless SENTIO has a project open at that moment (`any`), or the project of the recorded alignment (`alignment`).
     * The tool does not check it, so the agent reads the machine itself: one `ShowStatus`, whose facts go into the state as
     * after any read of the agent's own, and whose `projectName` decides (never an older copy). `null` when the move may
     * be sent, else the refusal (503 when the project could not be read, 409 without a project or with another one).
     */
    private async openProjectRefusal(kind: EpicWpAgentFunctionProject): Promise<SvtWpAgentNextRequestError | null> {
        let aligned: string | null = null
        if (kind === EpicWpAgentFunctionProject.Alignment) {
            const alignment = this.state.current.alignment
            if (alignment === null) {
                // `aligned` passed in the checks; the state changed since (a read of the DB).
                return new SvtWpAgentNextRequestError(EpicWpAgentReplyStatus.Conflict, TEXT.notAligned)
            }
            aligned = alignment.projectName
        }
        let reply: SvtWpAgentNextToolReply
        try {
            reply = await this.tool.request(SHOW_STATUS, {})
        }
        catch (error) {
            return SvtWpAgentNextRequestError.unavailable(FUNCTION_TEXT.projectNotRead(errorText(error)))
        }
        if (reply.status === 'Error') {
            return SvtWpAgentNextRequestError.unavailable(FUNCTION_TEXT.projectNotRead(reply.error.message))
        }
        const data = isObject(reply.data) ? reply.data : {}
        if (isObject(data['facts'])) {
            this.state.update({ facts: svtWpAgentNextFactsOf(data['facts'], SHOW_STATUS) })
        }
        const refusal = svtWpAgentNextOpenProjectRefusal(data, aligned)
        if (!refusal) {
            return null
        }
        this.logger.warn(`The move was not sent: ${refusal.message}`)
        const status = refusal.code === 409 ? EpicWpAgentReplyStatus.Conflict : EpicWpAgentReplyStatus.Unavailable
        return new SvtWpAgentNextRequestError(status, refusal.message)
    }

    /**
     * What goes to the tool. A tool command goes with its parameters as they came: the tool checks them (its 400 passes
     * through); `OpenProject` and `InitProbing` get the orientations of the setup of the state (A13; #433). `connect` goes
     * as the tool's `Initialize` with the address and the port of the record that `machineRecord` read now (A3), and
     * `force`; `disconnect` as the tool's `Disconnect`.
     */
    private sentOf(tool: SvtWpAgentNextRunTool, checked: SvtWpAgentNextChecked): Sent {
        switch (tool.kind) {
            case 'command':
                return {
                    command: tool.command,
                    params: this.withOrientations(tool.command, tool.params),
                    connection: null,
                    force: false,
                }
            case 'disconnect':
                return { command: SvtWpAgentNextAgentCommand.Disconnect, params: {}, connection: 'disconnect', force: false }
            case 'connect': {
                const record = checked.record
                if (!record) {
                    // `machineRecord` is in the requires of Initialize and Connect: without its read there is no address.
                    throw new Error('Initialize ran without the read of the record (machineRecord)')
                }
                const { force } = tool
                return {
                    command: SvtWpAgentNextAgentCommand.Initialize,
                    params: { address: record.address.trim(), port: record.port, force },
                    connection: 'connect',
                    force,
                }
            }
        }
    }

    /**
     * The orientations of the setup (A13): for `OpenProject` and `InitProbing`, `waferOrientation` when the state has a
     * loaded wafer with an orientation, and `probeCardOrientation` when it has a probe card with one. The tool compares
     * them with the project name only when it has both. The values are those of the state: during a session nobody else
     * changes the setup (the guard of the DB agent), and the agent's own writes update the state at once. `setup` null
     * (the DB was never read): 503.
     */
    private withOrientations(command: string, params: Record<string, unknown>): Record<string, unknown> {
        if (!SVT_WP_AGENT_NEXT_PARAMS_FROM_SETUP[command]) {
            return params
        }
        const setup = this.state.current.setup
        if (setup === null) {
            throw SvtWpAgentNextRequestError.unavailable(TEXT.setupUnknown(this.machineName))
        }
        const sent = { ...params }
        if (setup.wafer?.orientation) {
            sent[WAFER_ORIENTATION] = setup.wafer.orientation
        }
        if (setup.probeCard?.orientation) {
            sent[PROBE_CARD_ORIENTATION] = setup.probeCard.orientation
        }
        return sent
    }

    /**
     * After a successful `Initialize`: connected to what the agent sent (also on the simulator, whose tool reports
     * `mock:0`), `addressChanged` false, `lastError` null. `since` stays when nothing changed (connected to the same
     * address, without `force`). The `status` event of the tool comes after the reply: the state does not wait for it.
     */
    private connectionAfterInitialize(
        request: { params: Record<string, unknown>; force: boolean },
        data: Record<string, unknown>,
    ): EpicWpAgentStateConnection {
        const address = request.params['address'] as string
        const port = request.params['port'] as number
        const machine = data['machine']
        if (isObject(machine) && (machine['address'] !== address || machine['port'] !== port)) {
            const reported = `${String(machine['address'])}:${String(machine['port'])}`
            this.logger.log(`Initialize: the tool reports ${reported}; the agent sent ${address}:${port}`)
        }
        const connection = this.state.current.connection
        const same = connection.connected && connection.address === address && connection.port === port && !request.force
        return {
            connected: true,
            address,
            port,
            since: same && connection.since ? connection.since : new Date().toISOString(),
            addressChanged: false,
            lastError: null,
        }
    }

    /**
     * After a failed `Initialize` while not connected: its message is why the connection could not be made, except that a
     * warning that SENTIO may be left in remote mode stays until a new connection (the owner's rule, #447). While
     * connected (the tool keeps a connection that is alive), nothing changes.
     */
    private connectionAfterFailedInitialize(message: string): EpicWpAgentStateConnection | null {
        const connection = this.state.current.connection
        if (connection.connected) {
            return null
        }
        const lastError = svtWpAgentNextIsRemoteModeWarning(connection.lastError) ? connection.lastError : message
        return { ...NOT_CONNECTED, lastError }
    }

    /** A `progress` event of the tool for the command in flight: `operation.progress`. */
    private progress(requestId: string, progress: SvtWpAgentNextToolProgress): void {
        const operation = this.state.current.operation
        const step = progress['step']
        const of = progress['of']
        if (operation?.requestId !== requestId || !Number.isInteger(step) || !Number.isInteger(of)) {
            return
        }
        const what = typeof progress['what'] === 'string' ? progress['what'] : null
        this.state.update({ operation: { ...operation, progress: { step: step as number, of: of as number, what } } })
    }

    /** The end of a command that held the slot: the slot is free, `operation` null, `lastResult` set; one event. */
    private finish(
        operation: Operation,
        holder: SvtWpAgentNextSlotHolder,
        status: EpicWpAgentReplyStatus,
        message: string,
        warnings: string[],
        change: SvtWpAgentNextStateChange,
    ): void {
        this.slot.free(holder)
        this.state.update({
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
        if (!this.instance.keepsMachine) {
            // The instance gave the machine up while this command ran in the tool: it may have connected (an
            // Initialize), so the machine is given back now.
            this.giveBack()
        }
    }

    /** {@link finish} with a refusal or a failure of the agent, thrown as the reply. */
    private refuse(operation: Operation, holder: SvtWpAgentNextSlotHolder, status: EpicWpAgentReplyStatus, message: string): never {
        this.finish(operation, holder, status, message, [], {})
        throw new SvtWpAgentNextRequestError(status, message)
    }

    // RESTART TOOL

    /**
     * `RestartTool`: the tool is ended from the `SIGTERM` step of its stop on (no wait for a command to end) and started
     * again at once; the reply comes after the new `ready`, or 503 after `restartReadyMs`. A command in flight is answered
     * `The tool was restarted during <command>: ...`. It holds no slot and sets no `operation`; a second `RestartTool`
     * meanwhile waits for the same restart.
     */
    private async restartTool(requestId: string, checked: SvtWpAgentNextChecked): Promise<Kafka.ExecuteCommandReplyMessageData> {
        const command = SvtWpAgentNextAgentCommand.RestartTool
        const wasConnected = this.state.current.connection.connected
        if (!this.restarting) {
            this.restarting = this.restart().finally(() => {
                this.restarting = null
            })
        }
        const ready = await this.restarting
        const operation: Operation = { requestId, command, userId: checked.userId }
        if (!ready) {
            const message = this.tool.stopping ? TEXT.agentStops : TEXT.notReadyAfterRestart(this.settings.restartReadyMs / 1000)
            this.setLastResult(operation, EpicWpAgentReplyStatus.Unavailable, message, [])
            throw SvtWpAgentNextRequestError.unavailable(message)
        }
        const warnings: string[] = wasConnected ? [TEXT.remoteMode] : []
        this.setLastResult(operation, EpicWpAgentReplyStatus.Success, TEXT.restarted, warnings)
        return { requestId, command, result: { message: TEXT.restarted, toolVersion: ready.version }, warnings }
    }

    private async restart(): Promise<SvtWpAgentNextToolReady | null> {
        this.restartedStarts.add(this.tool.startCount)
        this.logger.warn('RestartTool: the tool is ended and started again')
        await this.tool.terminate()
        if (this.tool.stopping) {
            // The stop of the agent began meanwhile: a new run of the tool would outlive it.
            this.logger.warn('RestartTool: the agent stops, so the tool is not started again')
            return null
        }
        let off: () => void = () => undefined
        let timer: NodeJS.Timeout | undefined
        const ready = new Promise<SvtWpAgentNextToolReady | null>((resolve) => {
            off = this.tool.onReady((event) => resolve(event))
            timer = setTimeout(() => resolve(null), this.settings.restartReadyMs)
        })
        this.tool.start()
        const event = await ready
        off()
        clearTimeout(timer)
        return event
    }

    private setLastResult(operation: Operation, status: EpicWpAgentReplyStatus, message: string, warnings: string[]): void {
        this.state.update({
            lastResult: {
                ...operation,
                status,
                code: EPIC_WP_AGENT_REPLY_CODE[status],
                message,
                warnings,
                finishedAt: new Date().toISOString(),
            },
        })
    }

    // STANDBY

    /**
     * The instance gave its machine up (#428: it gets no more requests): when the tool is connected, `Disconnect`, so
     * that the machine is given back. Called when the instance gives the machine up (it became standby, the agent stops,
     * or it was not active again within 30 s of losing the partition), and at the end of every command after that: a
     * command that was in the tool at that moment (an `Initialize`) may connect after it. The tool takes one request at a
     * time, so a `Disconnect` goes after the command in flight. Nothing is sent while one is on its way, nor once the stop
     * of the tool began (its `Shutdown`, or the end of its input, gives the machine back).
     */
    private giveBack(): void {
        if (this.givingBack || this.tool.stopping || !this.state.current.connection.connected || !this.tool.running) {
            return
        }
        this.givingBack = true
        this.logger.warn(`This instance does not serve ${this.machineName} any more: Disconnect, so that the machine is given back`)
        this.tool.request(SvtWpAgentNextAgentCommand.Disconnect)
            .then((reply) => {
                if (reply.status === 'Error') {
                    this.logger.warn(`Disconnect: ${reply.error.code} ${reply.error.message}`)
                }
            })
            .catch((error: unknown) => this.logger.warn(`Disconnect: ${error instanceof Error ? error.message : String(error)}`))
            .finally(() => {
                this.givingBack = false
            })
    }

}

/**
 * `The orientation was not checked: <reason>` (#433): it follows the result, not the request. When the tool reports
 * `orientationChecked: false` for `OpenProject` or `InitProbing`, the reason is what the agent sent: no wafer
 * orientation, no probe card orientation, or both (then the project name names none: the tool compares only then).
 */
function orientationWarnings(command: string, sent: Record<string, unknown>, data: Record<string, unknown>): string[] {
    if (!SVT_WP_AGENT_NEXT_PARAMS_FROM_SETUP[command] || data['orientationChecked'] !== false) {
        return []
    }
    if (sent[WAFER_ORIENTATION] === undefined) {
        return [TEXT.notChecked(TEXT.waferOrientationNotRecorded)]
    }
    if (sent[PROBE_CARD_ORIENTATION] === undefined) {
        return [TEXT.notChecked(TEXT.probeCardOrientationNotRecorded)]
    }
    return [TEXT.notChecked(TEXT.noOrientationInName)]
}

/**
 * The parameters of an agent command (the plan: `Initialize` takes only `force`, a boolean; `Disconnect` and
 * `RestartTool` none), with the texts of the tool's own check (`WPTool/wptool/params.py`): an unknown key, a wrong type
 * (400). `force` is false when it is not given (`svtWpAgentNextForceOf`, the rule of the function `Connect` too).
 */
function agentParams(command: string, params: Record<string, unknown>): { force: boolean } {
    let force = false
    for (const [key, value] of Object.entries(params)) {
        if (IGNORED_PARAMS.includes(key)) {
            continue
        }
        if (command !== SvtWpAgentNextAgentCommand.Initialize || key !== 'force') {
            throw badRequest(TEXT.unknownParam(key, command))
        }
        const read = svtWpAgentNextForceOf(value)
        if (read === undefined) {
            throw badRequest(TEXT.wrongType(key, 'boolean'))
        }
        force = read
    }
    return { force }
}

/**
 * What a command of the list sends the tool: a tool command with its parameters as they came, or the agent's `Initialize`
 * (`connect`, with `force`) and `Disconnect` (`disconnect`), whose parameters are checked here (400).
 */
function commandTool(entry: EpicWpAgentCommand, params: Record<string, unknown>): SvtWpAgentNextRunTool {
    if (entry.origin !== 'agent') {
        return { kind: 'command', command: entry.name, params }
    }
    const { force } = agentParams(entry.name, params)
    return entry.name === SvtWpAgentNextAgentCommand.Initialize ? { kind: 'connect', force } : { kind: 'disconnect' }
}
