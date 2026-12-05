import { ConfigService } from '@nestjs/config'
import { DiscoveryService } from '@nestjs/core'
import { ProducerRecord } from 'kafkajs'
import {
    SvtUserRole,
    EpicWpAgentRequirement,
    EpicWpAgentState,
    EpicWpAgentStateConnection,
    EpicWpAgentStateFacts,
    EpicWpMachineOperatingData,
} from 'svt-ts-types'
import { SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import {
    buildSvtWpAgentNextCommandList,
    readSvtWpAgentNextToolDescribe,
    SvtWpAgentNextCommandList,
    SvtWpAgentNextToolCommand,
} from '../..'
import { SvtWpAgentNextConfig } from '../../../../config'
import { svtWpAgentNextReplyProblems } from '../../../contract'
import { SvtWpAgentNextDbReader } from '../../../db'
import {
    fakeUser,
    fakeWpAgentSession,
    fakeWpAgentWaferAlignment,
    fakeWpMachine,
    fakeWpMachineOperatingData,
    SvtWpAgentNextFakeDbClient,
} from '../../../db/testing'
import { SvtWpAgentNextDispatcher, SvtWpAgentNextReply } from '../../../dispatch'
import { SvtWpAgentNextFunctions } from '../../../functions'
import { SvtWpAgentNextFunctionsHandlers } from '../../../handlers/functions'
import { SvtWpAgentNextInstanceService, SvtWpAgentNextKafkaProducer } from '../../../kafka'
import { SvtWpAgentNextStatePublisher, SvtWpAgentNextStateService } from '../../../state'
import { SvtWpAgentNextToolProcess } from '../../../tool'
import { SvtWpAgentNextFakeToolProcess } from '../../../tool/testing'
import { SvtWpAgentNextUsers } from '../../../users'
import { SvtWpAgentNextAlignments } from '../svt-wp-agent-next-alignments.service'
import { SvtWpAgentNextCommandPipeline } from '../svt-wp-agent-next-command-pipeline.service'
import { SVT_WP_AGENT_NEXT_COMMAND_DEFAULT_SETTINGS, SvtWpAgentNextCommandSettings } from '../svt-wp-agent-next-command-settings'
import { SvtWpAgentNextOperationSlot } from '../svt-wp-agent-next-operation-slot.service'
import { SvtWpAgentNextOwnReads } from '../svt-wp-agent-next-own-reads.service'
import { SvtWpAgentNextRequirements } from '../svt-wp-agent-next-requirements.service'


/**
 * The `describe` of the tool that the unit specs of the commands use: the mock's copy of the real one (a spec may read
 * the mock's data; the agent never does), plus two test commands of the tool.
 */
export function svtWpAgentNextPipelineCommandList(describe: unknown): SvtWpAgentNextCommandList {
    const document = readSvtWpAgentNextToolDescribe(describe)
    const testCommand = (name: string, needsConnection: boolean): SvtWpAgentNextToolCommand => ({
        name,
        summary: `Test: ${name}`,
        level: SvtUserRole.Developer,
        changesMachine: false,
        context: [],
        params: {},
        kind: needsConnection ? 'MACHINE' : 'OFFLINE',
        movesChuck: false,
        long: false,
        needsConnection,
    })
    document.commands.push(testCommand('_Wait', false), testCommand('_Query', true))
    return buildSvtWpAgentNextCommandList(document)
}

/** Facts as the tool gives them in `data.facts`. */
export function svtWpAgentNextToolFacts(changes: Partial<EpicWpAgentStateFacts> = {}): Record<string, unknown> {
    return {
        waferMapDiePosition: { colIndex: 0, rowIndex: 0 },
        dieIndex: 1,
        totalDiesNumber: 180,
        chuckZPositionState: 'In Separation',
        currentWorkingArea: 'Probing',
        cameraMountPoint: 'Probing',
        x: 0,
        y: 0,
        z: 9800,
        projectName: 'ER2_example_NotchW_ArrowW',
        errors: [],
        ...changes,
    }
}

/**
 * The setup that a harness starts with (#433): the wafer 24 (`West`) with the load 612, the probe card 3 (`West`), and the
 * alignment of the load 612. In the fake DB and in the state.
 */
export const SVT_WP_AGENT_NEXT_HARNESS_SETUP = {
    waferId: 24,
    loadId: 612,
    probeCardId: 3,
    orientation: 'West',
} as const

/** What a harness starts with (`SvtWpAgentNextPipelineHarness`). */
export type SvtWpAgentNextPipelineHarnessOptions = {
    /** The user 12 holds the session 88 of the machine, in the fake DB and in the state (default `true`). */
    session?: boolean
    /**
     * The setup of {@link SVT_WP_AGENT_NEXT_HARNESS_SETUP} (a wafer with a load record, a probe card, the alignment of the
     * load), in the fake DB and in the state (default `true`); else nothing is loaded in the fake DB, and the state has no
     * setup (never read).
     */
    setup?: boolean
    /** The instance is active (default `true`); else the spec makes it so (`instance.assigned([0])`). */
    active?: boolean
}

/**
 * The pipeline of `ExecuteCommand` in memory, for the unit specs (#430): the real state, slot, checks, reads of the
 * agent's own, publisher and pipeline, with the fake tool process (`SvtWpAgentNextFakeToolProcess`), the fake client of
 * the DB agent (the record of `WPSIM` at `192.0.2.10:35555`, the user 12, a `Developer`), and a fake producer that keeps
 * every state event. The instance is active, and the user 12 holds the session 88 (#432: the commands that change the
 * machine need it), in the DB and in the state; {@link endSession} ends it. The wafer 24 is loaded (load 612) and aligned,
 * with the probe card 3, both `West` (#433: `waferLoaded`, `aligned`, the orientations). Every reply of {@link send} and
 * every event is checked against the contract ({@link problems}). The read during a session runs when the spec calls
 * {@link second}. The guard of the old WPAgent (#431) is not part of it: `noOldAgent` passes (its spec registers the
 * guard).
 */
export class SvtWpAgentNextPipelineHarness {

    static readonly MACHINE = 'WPSIM'

    readonly config: SvtWpAgentNextConfig
    readonly configService: ConfigService<SvtWpAgentNextConfig, true>
    readonly state: SvtWpAgentNextStateService
    readonly slot: SvtWpAgentNextOperationSlot
    readonly db = new SvtWpAgentNextFakeDbClient()
    readonly reader: SvtWpAgentNextDbReader
    readonly users: SvtWpAgentNextUsers
    readonly tool = new SvtWpAgentNextFakeToolProcess()
    readonly requirements: SvtWpAgentNextRequirements
    readonly ownReads: SvtWpAgentNextOwnReads
    readonly instance: SvtWpAgentNextInstanceService
    readonly alignments: SvtWpAgentNextAlignments
    readonly publisher: SvtWpAgentNextStatePublisher
    readonly pipeline: SvtWpAgentNextCommandPipeline
    /** The functions (#462), on the same pipeline; {@link fn} sends one. */
    readonly functions: SvtWpAgentNextFunctions
    readonly dispatcher: SvtWpAgentNextDispatcher
    /** Every state event that the fake producer got. */
    readonly sent: ProducerRecord[] = []
    readonly problems: string[] = []
    /** `describe` of the tool has worked: the list is known. */
    listKnown = true
    private readonly tickListeners: (() => void)[] = []

    constructor(
        list: SvtWpAgentNextCommandList,
        settings: Partial<SvtWpAgentNextCommandSettings> = {},
        options: SvtWpAgentNextPipelineHarnessOptions = {},
    ) {
        this.config = {
            machineName: SvtWpAgentNextPipelineHarness.MACHINE,
            httpPort: 7686,
            stateIntervalMs: 1000,
            dbTimeoutMs: 2000,
            machineReadMs: 5000,
            logLevels: [],
            kafka: { brokers: ['localhost:9185'] },
            toolMock: true,
            toolCommand: ['wptool'],
            toolLogLevel: 'INFO',
            toolTesting: true,
            version: '0.1.0',
        }
        const configService = new ConfigService<SvtWpAgentNextConfig, true>(this.config)
        this.configService = configService
        // The timer of the read during a session does not run by itself here: a spec calls `second()`.
        const fullSettings = { ...SVT_WP_AGENT_NEXT_COMMAND_DEFAULT_SETTINGS, sessionReadCheckMs: 3_600_000, ...settings }
        const producer = {
            send: (record: ProducerRecord) => {
                this.sent.push(record)
                return Promise.resolve([])
            },
        } as unknown as SvtWpAgentNextKafkaProducer
        this.state = new SvtWpAgentNextStateService(configService)
        this.instance = new SvtWpAgentNextInstanceService(configService)
        this.publisher = new SvtWpAgentNextStatePublisher(configService, this.state, producer, this.instance)
        this.slot = new SvtWpAgentNextOperationSlot(this.state)
        this.db.setMachine(SvtWpAgentNextPipelineHarness.MACHINE, fakeWpMachineOperatingData())
        this.db.setUser(fakeUser())
        this.users = new SvtWpAgentNextUsers(this.db)
        this.reader = new SvtWpAgentNextDbReader(configService, this.db, this.state, this.publisher, this.instance)
        const tool = this.tool as unknown as SvtWpAgentNextToolProcess
        this.requirements = new SvtWpAgentNextRequirements(configService, this.state, this.slot, this.reader, tool, this.users)
        // The guard of #431 is not built here: every requirement must have a check (#433).
        this.requirements.register(EpicWpAgentRequirement.NoOldAgent, () => null)
        this.alignments = new SvtWpAgentNextAlignments(configService, this.state, this.db, this.reader)
        const ticks = { onTick: (listener: () => void) => this.onTick(listener) }
        this.ownReads = new SvtWpAgentNextOwnReads(this.state, this.slot, tool, ticks, this.instance, fullSettings)
        this.ownReads.onModuleInit()
        // While `describe` has not worked, the list has the agent's commands only (SvtWpAgentNextToolCommands).
        const commands = {
            everWorked: false,
            commands: () => this.listKnown ? structuredClone(list) : buildSvtWpAgentNextCommandList(null),
        }
        Object.defineProperty(commands, 'everWorked', { get: () => this.listKnown })
        this.pipeline = new SvtWpAgentNextCommandPipeline(
            configService,
            this.state,
            this.slot,
            this.requirements,
            this.ownReads,
            this.instance,
            this.alignments,
            tool,
            commands,
            fullSettings,
        )
        this.pipeline.onModuleInit()
        this.dispatcher = new SvtWpAgentNextDispatcher({} as DiscoveryService)
        this.dispatcher.register({
            type: SvtWpAgentNextKafka.MessageType.ExecuteCommand,
            replyType: SvtWpAgentNextKafka.MessageType.ExecuteCommandReply,
            handle: (data: Record<string, unknown>, context) => this.pipeline.execute(data, context),
        })
        this.functions = new SvtWpAgentNextFunctions(configService, this.state, this.pipeline, this.db)
        for (const definition of new SvtWpAgentNextFunctionsHandlers(this.functions).getHandlerDefinitions()) {
            this.dispatcher.register(definition)
        }
        if (options.active ?? true) {
            this.instance.assigned([0])
        }
        this.state.update({ tool: { running: true, version: '9.9.9', startedAt: new Date().toISOString(), restarts: 0, lastExit: null } })
        if (options.setup ?? true) {
            this.recordSetup()
        }
        if (options.session ?? true) {
            this.holdSession()
        }
    }

    /** The state events, as the BFF gets them. */
    get events(): EpicWpAgentState[] {
        return this.sent.map((record) => (JSON.parse(String(record.messages[0].value)) as { data: { state: EpicWpAgentState } }).data.state)
    }

    /** `ExecuteCommand` through the dispatcher, with the header `svt_userId` (12 by default; `userId: undefined`: none). */
    async send(data: Record<string, unknown>, header: { userId?: string | null } = {}): Promise<SvtWpAgentNextReply> {
        const userId = 'userId' in header ? header.userId : '12'
        const reply = await this.dispatcher.handle({
            type: SvtWpAgentNextKafka.MessageType.ExecuteCommand,
            data: { wpMachineName: SvtWpAgentNextPipelineHarness.MACHINE, ...data },
            userId,
            correlationId: null,
            receivedAt: new Date(),
        })
        this.problems.push(...svtWpAgentNextReplyProblems(SvtWpAgentNextKafka.MessageType.ExecuteCommand, reply))
        return reply
    }

    /**
     * A function (#462) through the dispatcher, with the header `svt_userId` (12 by default; `userId: undefined`: none). The
     * reply is checked against the contract.
     */
    async fn(type: string, data: Record<string, unknown> = {}, header: { userId?: string | null } = {}): Promise<SvtWpAgentNextReply> {
        const userId = 'userId' in header ? header.userId : '12'
        const reply = await this.dispatcher.handle({
            type,
            data: { wpMachineName: SvtWpAgentNextPipelineHarness.MACHINE, ...data },
            userId,
            correlationId: null,
            receivedAt: new Date(),
        })
        this.problems.push(...svtWpAgentNextReplyProblems(type, reply))
        return reply
    }

    /** A tick of the state timer, for its listeners (the check of the connection). */
    tick(): void {
        for (const listener of [...this.tickListeners]) {
            listener()
        }
    }

    /** A second of the timer of the read during a session (#432). Returns whether a read was sent. */
    second(): boolean {
        return this.ownReads.readDuringSession()
    }

    /** The user holds an open session of the machine (88, `Manual` by default), in the fake DB and in the state. */
    holdSession(userId = 12, id = 88, process = 'Manual'): void {
        const session = fakeWpAgentSession({ id, userId, process })
        const data = this.db.machine(SvtWpAgentNextPipelineHarness.MACHINE) ?? fakeWpMachineOperatingData()
        this.db.setMachine(SvtWpAgentNextPipelineHarness.MACHINE, { ...data, session })
        this.state.update({
            session: { id, userId, userName: null, process: session.process, openedAt: session.openedAt },
        })
    }

    /** No session is open, in the fake DB and in the state. */
    endSession(): void {
        const data = this.db.machine(SvtWpAgentNextPipelineHarness.MACHINE)
        if (data) {
            this.db.setMachine(SvtWpAgentNextPipelineHarness.MACHINE, { ...data, session: null })
        }
        this.state.update({ session: null })
    }

    /**
     * The setup of {@link SVT_WP_AGENT_NEXT_HARNESS_SETUP} in the fake DB, and in the state with the record as a read gives it (the session
     * stays). `aligned` false: the load has no alignment.
     */
    recordSetup(aligned = true): void {
        const { waferId, loadId, probeCardId, orientation } = SVT_WP_AGENT_NEXT_HARNESS_SETUP
        const current = this.db.machine(SvtWpAgentNextPipelineHarness.MACHINE) ?? fakeWpMachineOperatingData()
        const data: EpicWpMachineOperatingData = {
            ...current,
            machine: {
                ...current.machine,
                loadedWaferId: waferId,
                loadedWaferOrientation: orientation,
                installedProbeCardId: probeCardId,
                installedProbeCardOrientation: orientation,
            },
            loadedWaferLoadId: loadId,
            alignment: aligned ? fakeWpAgentWaferAlignment({ waferLoadId: loadId }) : null,
        }
        this.db.setMachine(SvtWpAgentNextPipelineHarness.MACHINE, data)
        const alignment = data.alignment
        this.state.update({
            machine: { id: data.machine.id, address: data.machine.hostName, port: data.machine.connectionPort },
            setup: {
                wafer: { id: waferId, orientation, loadId },
                probeCard: { id: probeCardId, orientation },
            },
            alignment: alignment === null
                ? null
                : {
                    loadId: alignment.waferLoadId,
                    alignedAt: alignment.alignedAt,
                    projectName: alignment.projectName,
                    alignmentProject: alignment.alignmentProject,
                    die: { col: alignment.alignDieCol, row: alignment.alignDieRow },
                    userId: alignment.alignedByUserId,
                },
        })
    }

    /** The state as after a connection to the record's address (what `Initialize` leaves). */
    connect(changes: Partial<EpicWpAgentStateConnection> = {}): void {
        this.state.update({
            connection: {
                connected: true,
                address: '192.0.2.10',
                port: 35555,
                since: new Date().toISOString(),
                addressChanged: false,
                lastError: null,
                ...changes,
            },
        })
    }

    /** The address of the record of the machine in the fake DB (the session and the setup stay). */
    setRecord(hostName: string, connectionPort = 35555): void {
        const current = this.db.machine(SvtWpAgentNextPipelineHarness.MACHINE) ?? fakeWpMachineOperatingData()
        this.db.setMachine(SvtWpAgentNextPipelineHarness.MACHINE, {
            ...current,
            machine: fakeWpMachine({ ...current.machine, hostName, connectionPort }),
        })
    }

    /** Waits until the events of this turn and the next have gone out. */
    async flush(): Promise<void> {
        for (let index = 0; index < 3; index += 1) {
            await new Promise((resolve) => setImmediate(resolve))
        }
    }

    private onTick(listener: () => void): () => void {
        this.tickListeners.push(listener)
        return () => undefined
    }

}
