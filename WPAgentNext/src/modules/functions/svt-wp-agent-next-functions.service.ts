import { Inject, Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import {
    EpicWpAgentFunction,
    EpicWpAgentFunctionRule,
    EpicWpAgentReplyStatus,
    EpicWpAgentRequirement,
    epicWpAgentFunctionRule,
} from 'svt-ts-types'
import { EpicKafkaReplyStatus, SvtDbAgentKafkaWafers, SvtDbAgentKafkaWpProjects, SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import { SvtWpAgentNextConfig } from '../../config'
import {
    SVT_WP_AGENT_NEXT_FUNCTION_TEXT as TEXT,
    SVT_WP_AGENT_NEXT_FUNCTION_TOOL_COMMANDS,
    SVT_WP_AGENT_NEXT_PROJECT_CHECKED_BY_TOOL,
    svtWpAgentNextAlignmentFit,
    SvtWpAgentNextFitProject,
    SvtWpAgentNextFitWafer,
    svtWpAgentNextFunctionParamsOf,
} from '../commands'
import {
    SVT_WP_AGENT_NEXT_COMMAND_TEXT as COMMAND_TEXT,
    SvtWpAgentNextCommandPipeline,
    SvtWpAgentNextPreparedRun,
    SvtWpAgentNextRunTool,
    SvtWpAgentNextToolRequest,
} from '../commands/pipeline'
import { SvtWpAgentNextDbClient, SvtWpAgentNextDbReply } from '../db'
import { SvtWpAgentNextRequestContext, SvtWpAgentNextRequestError } from '../dispatch'
import { errorText } from '../kafka'
import { SvtWpAgentNextStateService } from '../state'


import Kafka = SvtWpAgentNextKafka

/** What one function adds to its row of the table: what goes to the tool, and the step with the slot held. */
type FunctionRun = Pick<SvtWpAgentNextPreparedRun, 'tool' | 'prepare'>

/** How a function builds its run from the parameters that its keys gave. */
type FunctionBuilder = (params: Readonly<Record<string, unknown>>) => FunctionRun

function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function textOrNull(value: unknown): string | null {
    return typeof value === 'string' ? value : null
}

/** A WP project of the reply of the DB agent, with the keys that the fit needs; `null` for an item that cannot be read. */
function projectOf(item: Record<string, unknown>): SvtWpAgentNextFitProject | null {
    const { id, wpMachineId, waferTypeId, name, orientation } = item
    if (typeof id !== 'number' || typeof wpMachineId !== 'number' || typeof waferTypeId !== 'number' || typeof name !== 'string') {
        return null
    }
    if (orientation !== null && orientation !== undefined && typeof orientation !== 'string') {
        return null
    }
    return {
        id,
        wpMachineId,
        waferTypeId,
        name,
        orientation: textOrNull(orientation),
        alignmentDie: textOrNull(item['alignmentDie']),
        alignmentProjectName: textOrNull(item['alignmentProjectName']),
    }
}

/** A wafer of the reply of the DB agent, with the keys that the fit needs; `null` for an item that cannot be read. */
function waferOf(item: Record<string, unknown>): SvtWpAgentNextFitWafer | null {
    const { id, waferTypeId } = item
    return typeof id === 'number' && typeof waferTypeId === 'number' ? { id, waferTypeId } : null
}

/**
 * The functions of the agent (#462): requests in the terms of the work, each its own message type. The row of a function
 * in the table of `svt-ts-types` (`EPIC_WP_AGENT_FUNCTIONS`) gives its level, its `requires`, its hints and the project
 * that must be open; this service checks the keys of its `data`, and hands the pipeline of the commands a prepared run
 * (`SvtWpAgentNextCommandPipeline.runPrepared`, the second way in): the tool command with what the agent takes from the DB
 * and from its state.
 *
 * - `Connect` and `Disconnect` send the tool's `Initialize` and `Disconnect` (the agent commands of the same names left
 *   `ExecuteCommand` in #464; their code is this).
 * - The three moves away from the probes, `MoveChuckToProbingArea` and `Contact` send one tool command; the pipeline reads
 *   the open project before (decision 4).
 * - `AlignLoadedWafer { wpProjectId }`: with the slot held, the project and the loaded wafer from the DB agent, the fit
 *   (`svtWpAgentNextAlignmentFit`), then `InitProbing` with everything filled in. Neither read is kept.
 * - `MoveToDie`: `MoveChuckRowColumn` with `projectName` of the recorded alignment; the tool compares it with the open
 *   project right before it moves.
 */
@Injectable()
export class SvtWpAgentNextFunctions {

    private readonly logger = new Logger(SvtWpAgentNextFunctions.name)
    private readonly machineName: string
    /** One builder per function: a spec checks that they and the table agree. */
    private readonly builders: Readonly<Record<EpicWpAgentFunction, FunctionBuilder>> = {
        [EpicWpAgentFunction.Connect]: (params) => ({ tool: () => ({ kind: 'connect', force: params['force'] === true }) }),
        [EpicWpAgentFunction.Disconnect]: () => ({ tool: () => ({ kind: 'disconnect' }) }),
        [EpicWpAgentFunction.MoveChuckToSeparation]: () => this.move(EpicWpAgentFunction.MoveChuckToSeparation),
        [EpicWpAgentFunction.MoveChuckToOffAxis]: () => this.move(EpicWpAgentFunction.MoveChuckToOffAxis),
        [EpicWpAgentFunction.MoveChuckToSafePosition]: () => this.move(EpicWpAgentFunction.MoveChuckToSafePosition),
        [EpicWpAgentFunction.AlignLoadedWafer]: (params) => ({
            tool: () => this.toolCommand(EpicWpAgentFunction.AlignLoadedWafer, {}),
            prepare: () => this.alignmentOf(params['wpProjectId'] as number),
        }),
        [EpicWpAgentFunction.MoveChuckToProbingArea]: () => this.move(EpicWpAgentFunction.MoveChuckToProbingArea),
        [EpicWpAgentFunction.MoveToDie]: (params) => ({ tool: () => this.dieOf(params) }),
        [EpicWpAgentFunction.Contact]: () => this.move(EpicWpAgentFunction.Contact),
    }

    constructor(
        configService: ConfigService<SvtWpAgentNextConfig, true>,
        private readonly state: SvtWpAgentNextStateService,
        @Inject(SvtWpAgentNextCommandPipeline) private readonly pipeline: Pick<SvtWpAgentNextCommandPipeline, 'runPrepared'>,
        @Inject(SvtWpAgentNextDbClient) private readonly db: Pick<SvtWpAgentNextDbClient, 'request'>,
    ) {
        this.machineName = configService.get('machineName', { infer: true })
    }

    /** The functions that this service runs, in the order of its builders. */
    get names(): EpicWpAgentFunction[] {
        return Object.keys(this.builders) as EpicWpAgentFunction[]
    }

    /**
     * One function: its keys (400), then the pipeline (`sessionId`, the `requestId`, the checks of `requires`, the run).
     * Its reply data, or a `SvtWpAgentNextRequestError` with the refusal or the failure.
     */
    async run(
        name: EpicWpAgentFunction,
        data: Record<string, unknown>,
        context: SvtWpAgentNextRequestContext,
    ): Promise<Kafka.FunctionReplyMessageData> {
        const rule = epicWpAgentFunctionRule(name)
        const build = (this.builders as Partial<Record<string, FunctionBuilder>>)[name]
        if (!rule || !build) {
            // The handlers are made from the builders, and a spec checks them against the table: never here.
            throw new Error(`${name} is not a function of the table`)
        }
        const read = svtWpAgentNextFunctionParamsOf(rule, data)
        if (!read.ok) {
            throw SvtWpAgentNextRequestError.badRequest(read.message)
        }
        return this.pipeline.runPrepared(data, { ...frameOf(rule), ...build(read.params) }, context)
    }

    // THE FUNCTIONS

    /** A function that sends its tool command with no parameters (the moves and `Contact`). */
    private move(name: EpicWpAgentFunction): FunctionRun {
        return { tool: () => this.toolCommand(name, {}) }
    }

    private toolCommand(name: EpicWpAgentFunction, params: Record<string, unknown>): SvtWpAgentNextRunTool {
        return { kind: 'command', command: SVT_WP_AGENT_NEXT_FUNCTION_TOOL_COMMANDS[name], params }
    }

    /**
     * `MoveToDie`: `MoveChuckRowColumn` with the keys of the request (`col` and `row`, or `label`) and `projectName`, the
     * project of the recorded alignment. The tool turns a label into a die with the map of that project, and refuses
     * (409) when SENTIO has another project open.
     */
    private dieOf(params: Readonly<Record<string, unknown>>): SvtWpAgentNextRunTool {
        const alignment = this.state.current.alignment
        if (alignment === null) {
            // `aligned` passed in the checks of this request; the state changed since (a read of the DB).
            throw new SvtWpAgentNextRequestError(EpicWpAgentReplyStatus.Conflict, COMMAND_TEXT.notAligned)
        }
        return this.toolCommand(EpicWpAgentFunction.MoveToDie, { ...params, projectName: alignment.projectName })
    }

    /**
     * `AlignLoadedWafer` (#462, decision 3), with the slot held: the project (`GetAllWaferProbeProjects`, filter `ids`)
     * and the loaded wafer (`GetAllWafers`, filter `ids`) from the DB agent, without a header, each with the wait of
     * `SVT_WP_AGENT_NEXT_DB_TIMEOUT_MS`; then the fit, and `InitProbing` with the name of the project, its alignment
     * project and its alignment die. The pipeline adds the orientations of the setup. Neither read is kept: the next call
     * reads again, so that a corrected project counts at once.
     */
    private async alignmentOf(wpProjectId: number): Promise<SvtWpAgentNextToolRequest> {
        // `waferLoaded` passed in the checks; a read of the DB may have changed the state since.
        const { setup, machine } = this.state.current
        if (machine === null) {
            throw new SvtWpAgentNextRequestError(EpicWpAgentReplyStatus.NotFound, TEXT.noMachineRecord(this.machineName))
        }
        const loaded = setup?.wafer ?? null
        if (loaded === null) {
            throw new SvtWpAgentNextRequestError(EpicWpAgentReplyStatus.Conflict, COMMAND_TEXT.noWafer(this.machineName))
        }
        const project = await this.readOne(SvtDbAgentKafkaWpProjects.MessageType.GetAllWpProjects, wpProjectId, projectOf)
        const wafer = await this.readOne(SvtDbAgentKafkaWafers.MessageType.GetAllWafers, loaded.id, waferOf)
        const fit = svtWpAgentNextAlignmentFit({
            wpProjectId,
            project,
            wafer,
            machine: { id: machine.id, name: this.machineName },
            loaded: { id: loaded.id, orientation: loaded.orientation },
        })
        if (!fit.ok) {
            this.logger.warn(`AlignLoadedWafer with the project ${wpProjectId} is refused: ${fit.message}`)
            throw new SvtWpAgentNextRequestError(
                fit.code === 404 ? EpicWpAgentReplyStatus.NotFound : EpicWpAgentReplyStatus.Conflict,
                fit.message,
            )
        }
        this.logger.log(`AlignLoadedWafer: the project ${wpProjectId} fits the wafer ${loaded.id} (die ${fit.params.align_die_col},`
            + `${fit.params.align_die_row})`)
        return { command: SVT_WP_AGENT_NEXT_FUNCTION_TOOL_COMMANDS[EpicWpAgentFunction.AlignLoadedWafer], params: { ...fit.params } }
    }

    /**
     * One row of a list of the DB agent by its id (the filter `ids`), without a header: the item, `null` when the DB has
     * none, or 503 when the DB agent does not answer, answers another status, or sends data that cannot be read.
     */
    private async readOne<T>(type: string, id: number, read: (item: Record<string, unknown>) => T | null): Promise<T | null> {
        let reply: SvtWpAgentNextDbReply
        try {
            reply = await this.db.request(type, { filter: { ids: [id] } })
        }
        catch (error) {
            throw SvtWpAgentNextRequestError.unavailable(TEXT.dbDoesNotAnswer(errorText(error)))
        }
        if (reply.status !== EpicKafkaReplyStatus.Success) {
            throw SvtWpAgentNextRequestError.unavailable(TEXT.dbAnswered(String(reply.status), reply.error?.message ?? ''))
        }
        const items = (reply.data as { items?: unknown } | null | undefined)?.items
        if (!Array.isArray(items)) {
            throw SvtWpAgentNextRequestError.unavailable(TEXT.dbUnreadable)
        }
        const item: unknown = items.find((each) => isObject(each) && each['id'] === id)
        if (item === undefined) {
            return null
        }
        const value = read(item as Record<string, unknown>)
        if (value === null) {
            throw SvtWpAgentNextRequestError.unavailable(TEXT.dbUnreadable)
        }
        return value
    }

}

/**
 * The frame of a run from the row of its function: its name as the message type and as `<what>`, its level and its
 * `requires`, the read after a failure for a function that needs the connection, and the open project that the agent
 * reads before the move (none for `MoveToDie`: the tool checks it).
 */
function frameOf(rule: EpicWpAgentFunctionRule): Omit<SvtWpAgentNextPreparedRun, 'tool' | 'prepare'> {
    return {
        type: rule.name,
        what: rule.name,
        level: rule.level,
        requires: rule.requires,
        needsConnection: rule.requires.includes(EpicWpAgentRequirement.Connected),
        openProject: SVT_WP_AGENT_NEXT_PROJECT_CHECKED_BY_TOOL.includes(rule.name) ? null : rule.openProject,
    }
}
