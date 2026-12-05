import { Inject, Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { EpicWpAgentStateAlignment, EpicWpAgentWaferAlignment } from 'svt-ts-types'
import { EpicKafkaReplyStatus, SvtDbAgentKafkaWpAgent } from 'svt-ts-types/kafka'

import { SvtWpAgentNextConfig } from '../../../config'
import { SvtWpAgentNextDbClient, SvtWpAgentNextDbReader, SvtWpAgentNextDbReply } from '../../db'
import { errorText } from '../../kafka'
import { SvtWpAgentNextStateService } from '../../state'

import { SVT_WP_AGENT_NEXT_COMMAND_TEXT as TEXT } from './svt-wp-agent-next-command-texts'


import Db = SvtDbAgentKafkaWpAgent

/** The tool commands whose success is, or completes, an alignment (#433). */
export enum SvtWpAgentNextAlignmentCommand {
    InitProbing = 'InitProbing',
    AlignWafer = 'AlignWafer',
    FindHome = 'FindHome',
}

/** What the record of an alignment gives the end of its command: the warnings of the reply, and the alignment of the state. */
export type SvtWpAgentNextAlignmentOutcome = {
    warnings: string[]
    /** The alignment that the DB agent wrote, for the state; `undefined` when nothing was written. */
    alignment?: EpicWpAgentStateAlignment
}

/** A successful `AlignWafer`, remembered in memory for the `FindHome` that completes it. */
type RememberedAlignWafer = {
    loadId: number
    die: { col: number; row: number }
    /** `facts.projectName` of its reply: the alignment project, in SENTIO's form; `null` when SENTIO did not report it. */
    projectName: string | null
}

/** The row of an alignment, before it is written. */
type AlignmentRow = { projectName: string; alignmentProject: string; col: number; row: number }

function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown): string | null {
    return typeof value === 'string' && value.trim() !== '' ? value : null
}

function integer(value: unknown): number | null {
    const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
    return typeof number === 'number' && Number.isInteger(number) ? number : null
}

/**
 * The alignment record (A12; #433): after a command that aligned the wafer, one row of `WpAgentWaferAlignment` through
 * the DB agent (`AddWpAgentWaferAlignment`, with the user's header and the id of the session), as part of the command:
 * the pipeline frees the slot and sets `lastResult` only after the DB agent has answered, or its wait has ended.
 *
 * - **After a successful `InitProbing`**: from the `data` of the tool's reply (`projectName`, `alignmentProject`,
 *   `alignDie`), the names as the caller wrote them.
 * - **After a successful `FindHome` that follows a successful `AlignWafer` of the same load**: by hand the order is
 *   `OpenProject` of the alignment project, `AlignWafer`, `OpenProject` of the work project, `FindHome`. Of the
 *   `AlignWafer` the agent remembers, in memory only, the load, the die (its parameters) and `facts.projectName` of its
 *   reply (the alignment project); `projectName` is `facts.projectName` of the `FindHome` reply. Both in SENTIO's form.
 *   When SENTIO reported no project for one of the two, nothing is written and the reply has a warning. The agent forgets
 *   the `AlignWafer` when the load changes, when an `AlignWafer` fails, after an `InitProbing` (it aligns again, whatever
 *   its outcome: a `FindHome` after it must not record the die and the project of the older `AlignWafer`), and when it
 *   restarts.
 * - **A write that fails** (the DB agent does not answer, or refuses) leaves the command a `Success` and the alignment of
 *   the state as it was (what the DB has); the reply and `lastResult` get `The alignment was not recorded: <reason>.`, and
 *   `The wafer counts as not aligned: run the alignment again.` when the state has no alignment of this load.
 *
 * "Aligned" means: an alignment was recorded for this load (state decision 9). Nothing here asks SENTIO whether it still
 * has it.
 */
@Injectable()
export class SvtWpAgentNextAlignments {

    private readonly logger = new Logger(SvtWpAgentNextAlignments.name)
    private readonly machineName: string
    private alignWafer: RememberedAlignWafer | null = null

    constructor(
        configService: ConfigService<SvtWpAgentNextConfig, true>,
        private readonly state: SvtWpAgentNextStateService,
        @Inject(SvtWpAgentNextDbClient) private readonly db: Pick<SvtWpAgentNextDbClient, 'request'>,
        @Inject(SvtWpAgentNextDbReader) private readonly reader: Pick<SvtWpAgentNextDbReader, 'invalidateReadsInFlight'>,
    ) {
        this.machineName = configService.get('machineName', { infer: true })
    }

    /** The `AlignWafer` that a `FindHome` would complete now, or `null` (for the specs). */
    get remembered(): Readonly<RememberedAlignWafer> | null {
        return this.alignWafer
    }

    /** Forgets the `AlignWafer`: the load changed, or may have changed (`SetLoadedWafer`). */
    forget(): void {
        this.alignWafer = null
    }

    /**
     * After a tool command that failed (an `Error` of the tool, or the end of the tool during it): an `AlignWafer` or an
     * `InitProbing` may have left SENTIO with another alignment, so no `FindHome` completes the remembered `AlignWafer`.
     */
    afterFailure(command: string): void {
        if (command === SvtWpAgentNextAlignmentCommand.AlignWafer || command === SvtWpAgentNextAlignmentCommand.InitProbing) {
            this.alignWafer = null
        }
    }

    /**
     * After a successful tool command: the record of an alignment, when the command made one. `params` are the
     * parameters of the request, `data` the `data` of the tool's reply. It never throws.
     */
    async afterSuccess(
        command: string,
        params: Readonly<Record<string, unknown>>,
        data: Readonly<Record<string, unknown>>,
        userId: number | null,
    ): Promise<SvtWpAgentNextAlignmentOutcome> {
        const loadId = this.state.current.setup?.wafer?.loadId ?? null
        const facts = isObject(data['facts']) ? data['facts'] : {}
        switch (command) {
            case SvtWpAgentNextAlignmentCommand.InitProbing: {
                // InitProbing aligned on its own die and project: an AlignWafer before it is not what SENTIO has now.
                this.alignWafer = null
                const die = isObject(data['alignDie']) ? data['alignDie'] : {}
                const row = {
                    projectName: text(data['projectName']),
                    alignmentProject: text(data['alignmentProject']),
                    col: integer(die['col']),
                    row: integer(die['row']),
                }
                if (row.projectName === null || row.alignmentProject === null || row.col === null || row.row === null) {
                    return this.notRecorded('the reply of InitProbing has no projectName, alignmentProject or alignDie')
                }
                return this.record(row as AlignmentRow, userId)
            }
            case SvtWpAgentNextAlignmentCommand.AlignWafer: {
                const col = integer(params['align_die_col'])
                const row = integer(params['align_die_row'])
                this.alignWafer = loadId === null || col === null || row === null
                    ? null
                    : { loadId, die: { col, row }, projectName: text(facts['projectName']) }
                return { warnings: [] }
            }
            case SvtWpAgentNextAlignmentCommand.FindHome: {
                const remembered = this.alignWafer
                if (remembered?.loadId !== loadId || remembered === null) {
                    return { warnings: [] }
                }
                const projectName = text(facts['projectName'])
                if (remembered.projectName === null || projectName === null) {
                    this.logger.warn('FindHome after AlignWafer: SENTIO did not report the open project, so no alignment was recorded')
                    return { warnings: [TEXT.noProjectReported] }
                }
                return this.record(
                    { projectName, alignmentProject: remembered.projectName, col: remembered.die.col, row: remembered.die.row },
                    userId,
                )
            }
            default:
                return { warnings: [] }
        }
    }

    /** `AddWpAgentWaferAlignment` for the current load; the reads of the DB that cross it are left out of the state. */
    private async record(row: AlignmentRow, userId: number | null): Promise<SvtWpAgentNextAlignmentOutcome> {
        const { machine, session } = this.state.current
        if (!machine) {
            return this.notRecorded(TEXT.noRecord(this.machineName))
        }
        if (!session) {
            return this.notRecorded('no session is open')
        }
        const data: Db.AddWpAgentWaferAlignmentMessageData = {
            wpMachineId: machine.id,
            sessionId: session.id,
            projectName: row.projectName,
            alignmentProject: row.alignmentProject,
            alignDieCol: row.col,
            alignDieRow: row.row,
        }
        let reply: SvtWpAgentNextDbReply
        this.reader.invalidateReadsInFlight()
        try {
            reply = await this.db.request(Db.MessageType.AddWpAgentWaferAlignment, data, userId === null ? {} : { userId })
        }
        catch (error) {
            return this.notRecorded(errorText(error))
        }
        finally {
            this.reader.invalidateReadsInFlight()
        }
        if (reply.status !== EpicKafkaReplyStatus.Success) {
            const message = reply.error?.message ?? ''
            const refused = reply.status === EpicKafkaReplyStatus.BadRequest || reply.status === EpicKafkaReplyStatus.NotFound
            return this.notRecorded(refused && message
                ? message
                : `The DB agent answered ${String(reply.status)}${message ? `: ${message}` : ''}`)
        }
        const entity = (reply.data as { entity?: Partial<EpicWpAgentWaferAlignment> } | null | undefined)?.entity
        if (!isAlignment(entity)) {
            return this.notRecorded('The DB agent sent data that the agent cannot read')
        }
        this.logger.log(`The alignment of load ${entity.waferLoadId} is recorded (${entity.alignmentProject}, die ${entity.alignDieCol}/`
            + `${entity.alignDieRow}, project ${entity.projectName})`)
        return {
            warnings: [],
            alignment: {
                loadId: entity.waferLoadId,
                alignedAt: entity.alignedAt,
                projectName: entity.projectName,
                alignmentProject: entity.alignmentProject,
                die: { col: entity.alignDieCol, row: entity.alignDieRow },
                userId: entity.alignedByUserId,
            },
        }
    }

    /** The warnings of an alignment that was not written: the reason, and "not aligned" without an alignment of this load. */
    private notRecorded(reason: string): SvtWpAgentNextAlignmentOutcome {
        this.logger.warn(`The alignment was not recorded: ${reason}`)
        const { setup, alignment } = this.state.current
        const loadId = setup?.wafer?.loadId ?? null
        const warnings = [TEXT.alignmentNotRecorded(reason)]
        if (alignment?.loadId !== loadId) {
            warnings.push(TEXT.notAlignedAfterAll)
        }
        return { warnings }
    }

}

function isAlignment(value: Partial<EpicWpAgentWaferAlignment> | undefined): value is EpicWpAgentWaferAlignment {
    return typeof value?.waferLoadId === 'number' && typeof value.alignedAt === 'string'
        && typeof value.projectName === 'string' && typeof value.alignmentProject === 'string'
        && typeof value.alignDieCol === 'number' && typeof value.alignDieRow === 'number'
        && (typeof value.alignedByUserId === 'number' || value.alignedByUserId === null)
}
