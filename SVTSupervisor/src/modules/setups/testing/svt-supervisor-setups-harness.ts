import { ConfigService } from '@nestjs/config'
import { EpicSupervisorSetup, EpicTestProcessingState } from 'svt-ts-types'
import { SvtDbAgentKafkaSvtTests } from 'svt-ts-types/kafka'

import { SvtSupervisorConfig } from '../../../config'
import { SVT_SUPERVISOR_AGENTS_DEFAULT_SETTINGS, SvtSupervisorAgents, SvtSupervisorAgentsSettings } from '../../agents'
import { fakeAgentState, SvtSupervisorFakeAgentsClient } from '../../agents/testing'
import { shapeOfState } from '../../contract'
import { SvtSupervisorFakeDbClient } from '../../db/testing'
import { SvtSupervisorInstanceService, SvtSupervisorKafkaFactory } from '../../kafka'
import { SvtSupervisorQueue } from '../../queue'
import { SvtSupervisorStateService } from '../../state'
import { SvtSupervisorSetups } from '../svt-supervisor-setups.service'


/**
 * The queue, the loops of the setups and what they talk to, without a broker, for the unit specs (with fake timers): the
 * real agents (their states are given by {@link agentSends}, as the consumer would), the fake clients of the DB agent (the
 * queue in memory) and of the agents, the real queue, state and instance. {@link activate} makes the instance active.
 */
export class SvtSupervisorSetupsHarness {

    readonly db = new SvtSupervisorFakeDbClient()
    readonly client = new SvtSupervisorFakeAgentsClient()
    readonly instance = new SvtSupervisorInstanceService()
    readonly settings: SvtSupervisorAgentsSettings
    readonly agents: SvtSupervisorAgents
    readonly state: SvtSupervisorStateService
    readonly queue: SvtSupervisorQueue
    readonly setups: SvtSupervisorSetups
    /** The last state that each agent sent. */
    private readonly agentStates = new Map<number, EpicTestProcessingState>()

    constructor(settings: Partial<SvtSupervisorAgentsSettings> = {}, queueReadMs = 30_000) {
        const config: Partial<SvtSupervisorConfig> = { version: '0.1.0', queueReadMs }
        const configService = {
            get: (key: keyof SvtSupervisorConfig) => config[key],
        } as unknown as ConfigService<SvtSupervisorConfig, true>
        this.settings = { ...SVT_SUPERVISOR_AGENTS_DEFAULT_SETTINGS, ...settings }
        this.agents = new SvtSupervisorAgents({ create: () => ({}) } as unknown as SvtSupervisorKafkaFactory, this.settings, 'ab12cd34')
        this.state = new SvtSupervisorStateService(configService)
        this.queue = new SvtSupervisorQueue(configService, this.db, this.state, this.settings)
        this.setups = new SvtSupervisorSetups(this.agents, this.client, this.db, this.queue, this.state, this.instance, this.settings)
    }

    /** The instance becomes active (it holds the partition of the request topic). */
    activate(): void {
        this.instance.assigned([0])
    }

    /** Ends the timers (the agents, the queue, the instance). */
    async close(): Promise<void> {
        this.instance.stop()
        await this.agents.stop()
        this.instance.onApplicationShutdown()
    }

    /** Plays the agent of a setup: its next state (`seq` plus 1, the same `current` and `last` as before), with `changes`. */
    agentSends(testSetupId: number, changes: Partial<EpicTestProcessingState> = {}): void {
        const last = this.agentStates.get(testSetupId)
        const state = fakeAgentState(testSetupId, {
            agent: last?.agent ?? fakeAgentState(testSetupId).agent,
            current: last?.current ?? null,
            last: last?.last ?? null,
            seq: (last?.seq ?? 0) + 1,
            ...changes,
        })
        this.agentStates.set(testSetupId, state)
        this.agents.store(state)
    }

    /** Tests of a setup in the fake DB, queued by `userId` in one request (in the order of their ids). */
    async queueTests(testSetupId: number, testIds: number[], userId = 2): Promise<void> {
        for (const testId of testIds) {
            this.db.addTest(testId, testSetupId)
        }
        await this.db.request(SvtDbAgentKafkaSvtTests.MessageType.QueueSvtTests, { ids: testIds }, { userId })
    }

    /** A setup of the state now (checked against the contract), or `undefined`. */
    setup(testSetupId: number): EpicSupervisorSetup | undefined {
        const state = this.state.snapshot()
        const problems = shapeOfState.problems(state, 'state')
        if (problems.length) {
            throw new Error(problems.join('; '))
        }
        return state.setups.find((setup) => setup.testSetupId === testSetupId)
    }

    /** The ids of the tests of every `StartTest` so far, as `<setup>:<test>`. */
    starts(): string[] {
        return this.client.sent('StartTest').map(({ data }) => `${data.testSetupId}:${String(data['testId'])}`)
    }

}
