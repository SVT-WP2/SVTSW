import { randomUUID } from 'node:crypto'

import { Consumer, IHeaders, Kafka, Partitioners, Producer } from 'kafkajs'
import {
    EPIC_TEST_PROCESSING_REPLY_CODE,
    EpicSvtTestResultStatus,
    EpicTestProcessingPhase,
    EpicTestProcessingReplyStatus,
    EpicTestProcessingState,
} from 'svt-ts-types'
import { SvtKafkaHeader, SvtTestProcessingAgentKafka } from 'svt-ts-types/kafka'

import { fakeAgentState, fakeCurrentTest, fakeLastTest } from '../../src/modules/agents/testing'
import { SvtSupervisorFakeDbClient } from '../../src/modules/db/testing'


/** A request that a pretend agent got: its type, its data, the header `svt_userId`, its answer, and when. */
export type SvtSupervisorE2eAgentRequest = {
    type: string
    testSetupId: number
    testId: number
    userId: string | null
    status: string | null
    at: number
}

/** An answer that a spec gives instead of the agent's own: a status and a message, or none at all (`'none'`). */
export type SvtSupervisorE2eAgentAnswer = { status: EpicTestProcessingReplyStatus; message: string } | 'none'

/** One pretend agent of a test setup. */
type SvtSupervisorE2eAgent = {
    testSetupId: number
    startedAt: string
    seq: number
    /** The test that holds the setup (from its accept to its finish). */
    current: { testId: number; userId: number } | null
    /** What the state shows in `current`: the test, some time after the reply of its `StartTest` (the worst case). */
    shown: number | null
    last: EpicTestProcessingState['last']
    silent: boolean
    timer?: NodeJS.Timeout
    /** The answers that the spec gives to the next `StartTest`s of the setup, in their order. */
    answers: SvtSupervisorE2eAgentAnswer[]
    runMs: number | 'hold'
}

const AGENT_START = '2026-12-13T09:00:00.000Z'

/**
 * The agents of the test setups for the e2e specs of the queues: a consumer of `svt.test-processing-agent.request` that
 * answers `StartTest` and `AbortTest` for the setups that it plays, as an agent does, and their state events, every
 * second and after each change. It records the start and the finish of a test in the fake client of the DB agent of the
 * Supervisor, by the rules of the DB agent (a start of a test that has a result is refused).
 *
 * - `StartTest`: `Locked` while the setup holds a test; `NotFound`, `Conflict` (started already, a result already) from
 *   the DB; `Unavailable` when the DB refuses the start; else the start is recorded, the reply goes, and the state shows
 *   the test `showMs` later (the state event may come after the reply). The test ends with `SUCCESS` after `runMs`.
 * - `AbortTest`: `Conflict` for a test that does not run there; else `aborting`, and the test ends with `CANCELLED`.
 * - A silent agent sends nothing and answers nothing.
 */
export class SvtSupervisorE2eAgents {

    readonly requests: SvtSupervisorE2eAgentRequest[] = []
    /** When each test ended (its finish in the DB, and the state that shows it in `last`), by its id. */
    readonly endedAt = new Map<number, number>()
    private readonly agents = new Map<number, SvtSupervisorE2eAgent>()
    private consumer?: Consumer
    private producer?: Producer

    constructor(private readonly kafka: Kafka, private readonly db: SvtSupervisorFakeDbClient, private readonly showMs = 400) {
    }

    /** Reads the request topic of the agents; resolves once its consumer holds the partition. */
    async start(): Promise<void> {
        this.producer = this.kafka.producer({ createPartitioner: Partitioners.DefaultPartitioner })
        await this.producer.connect()
        this.consumer = this.kafka.consumer({ groupId: `svt-supervisor-e2e-agents-${randomUUID()}`, sessionTimeout: 6000 })
        await this.consumer.connect()
        await this.consumer.subscribe({ topic: SvtTestProcessingAgentKafka.TopicName.Request, fromBeginning: false })
        const joined = new Promise<void>((resolve) => this.consumer!.on(this.consumer!.events.GROUP_JOIN, () => resolve()))
        await this.consumer.run({
            autoCommit: false,
            eachMessage: async ({ message }) => {
                try {
                    await this.take(message.value?.toString() ?? '', message.headers ?? {})
                }
                catch {
                    // A spec sees what is missing.
                }
            },
        })
        await joined
    }

    async stop(): Promise<void> {
        for (const agent of this.agents.values()) {
            clearInterval(agent.timer)
        }
        await this.consumer?.disconnect()
        await this.producer?.disconnect()
    }

    /**
     * Plays the agent of a setup: a state now and every second. A test runs `runMs`; with `'hold'` it runs until the spec
     * ends it with {@link endCurrent}.
     */
    play(testSetupId: number, runMs: number | 'hold' = 1500): void {
        const agent: SvtSupervisorE2eAgent = {
            testSetupId,
            startedAt: AGENT_START,
            seq: 0,
            current: null,
            shown: null,
            last: null,
            silent: false,
            answers: [],
            runMs,
        }
        this.agents.set(testSetupId, agent)
        this.resume(testSetupId)
    }

    /** The agent sends nothing and answers nothing from now on (a test that runs goes on, and ends in the DB). */
    silence(testSetupId: number): void {
        const agent = this.agents.get(testSetupId)!
        agent.silent = true
        clearInterval(agent.timer)
    }

    /** The agent sends its state again, now and every second, and answers again. */
    resume(testSetupId: number): void {
        const agent = this.agents.get(testSetupId)!
        agent.silent = false
        clearInterval(agent.timer)
        agent.timer = setInterval(() => void this.sendState(agent), 1000)
        void this.sendState(agent)
    }

    /** The next `StartTest`s of the setup get these answers, one each, before the agent answers by itself again. */
    answerNext(testSetupId: number, ...answers: SvtSupervisorE2eAgentAnswer[]): void {
        this.agents.get(testSetupId)!.answers.push(...answers)
    }

    /** The requests of a type for a setup, in their order. */
    of(type: string, testSetupId: number): SvtSupervisorE2eAgentRequest[] {
        return this.requests.filter((request) => request.type === type && request.testSetupId === testSetupId)
    }

    /** Ends the test that holds the setup now, with `SUCCESS` (an agent that plays `'hold'`). */
    endCurrent(testSetupId: number): void {
        const agent = this.agents.get(testSetupId)!
        if (agent.current) {
            this.finish(agent, agent.current.testId, EpicSvtTestResultStatus.Success)
        }
    }

    /** The test that holds the setup now, or `null`. */
    currentOf(testSetupId: number): number | null {
        return this.agents.get(testSetupId)?.current?.testId ?? null
    }

    private async take(value: string, headers: IHeaders): Promise<void> {
        const request = JSON.parse(value) as { type: string; data: { testSetupId: number; testId: number } }
        const agent = this.agents.get(request.data?.testSetupId)
        if (!agent || agent.silent || (request.type !== 'StartTest' && request.type !== 'AbortTest')) {
            return
        }
        const header = (name: string) => headers[name]?.toString() ?? null
        const record: SvtSupervisorE2eAgentRequest = {
            type: request.type,
            testSetupId: agent.testSetupId,
            testId: request.data.testId,
            userId: header(SvtKafkaHeader.UserId),
            status: null,
            at: Date.now(),
        }
        this.requests.push(record)
        const answer = request.type === 'StartTest' ? this.startTest(agent, record) : this.abortTest(agent, record)
        if (answer === 'none') {
            return
        }
        record.status = answer.status
        await this.producer!.send({
            topic: header(SvtTestProcessingAgentKafka.Header.ReplyTopic)!,
            messages: [{
                partition: Number(header(SvtTestProcessingAgentKafka.Header.ReplyPartition) ?? 0),
                value: JSON.stringify({
                    type: `${request.type}Reply`,
                    status: answer.status,
                    data: answer.status === EpicTestProcessingReplyStatus.Success ? answer.data : null,
                    error: { code: EPIC_TEST_PROCESSING_REPLY_CODE[answer.status], message: answer.message },
                }),
                headers: {
                    [SvtTestProcessingAgentKafka.Header.CorrelationId]: header(SvtTestProcessingAgentKafka.Header.CorrelationId) ?? '',
                    [SvtTestProcessingAgentKafka.Header.NestIsDisposed]: Buffer.alloc(1),
                },
            }],
        })
        if (request.type === 'StartTest' && answer.status === EpicTestProcessingReplyStatus.Success) {
            setTimeout(() => {
                agent.shown = agent.current?.testId ?? null
                void this.sendState(agent)
            }, this.showMs)
        }
    }

    private startTest(
        agent: SvtSupervisorE2eAgent,
        { testId, userId }: SvtSupervisorE2eAgentRequest,
    ): SvtSupervisorE2eAgentAnswer & { data?: unknown } | 'none' {
        const given = agent.answers.shift()
        if (given) {
            return given
        }
        if (agent.current) {
            return busy(agent)
        }
        const test = this.db.test(testId)
        if (!test) {
            return {
                status: EpicTestProcessingReplyStatus.NotFound,
                message: `Test ${testId} is not in the database: check the id of the test`,
            }
        }
        if (test.startedAt !== null) {
            return { status: EpicTestProcessingReplyStatus.Conflict, message: `Test ${testId} was started already: a test runs once` }
        }
        if (test.testResultStatus !== null) {
            return { status: EpicTestProcessingReplyStatus.Conflict, message: `Test ${testId} has a result already: a test runs once` }
        }
        const started = this.db.startTest(testId, new Date().toISOString())
        if (started.status !== 'Success') {
            return {
                status: EpicTestProcessingReplyStatus.Unavailable,
                message: `The DB agent refused the start of test ${testId} (${started.status}: ${started.error?.message ?? ''}): the test `
                    + 'does not run',
            }
        }
        agent.current = { testId, userId: Number(userId) }
        if (agent.runMs !== 'hold') {
            setTimeout(() => this.finish(agent, testId, EpicSvtTestResultStatus.Success), agent.runMs)
        }
        return { status: EpicTestProcessingReplyStatus.Success, message: '', data: { testId, acceptedAt: new Date().toISOString() } }
    }

    private abortTest(
        agent: SvtSupervisorE2eAgent,
        { testId }: SvtSupervisorE2eAgentRequest,
    ): SvtSupervisorE2eAgentAnswer & { data?: unknown } {
        if (agent.current?.testId !== testId) {
            return {
                status: EpicTestProcessingReplyStatus.Conflict,
                message: `Test ${testId} does not run on test setup ${agent.testSetupId}: it has ended, or it was never started here. See `
                    + 'the state of the setup',
            }
        }
        setTimeout(() => this.finish(agent, testId, EpicSvtTestResultStatus.Cancelled), 200)
        return { status: EpicTestProcessingReplyStatus.Success, message: '', data: { testId, phase: EpicTestProcessingPhase.Aborting } }
    }

    /** The end of the test: its finish in the DB, then `current` empty and `last` the test (as the agent does). */
    private finish(agent: SvtSupervisorE2eAgent, testId: number, status: EpicSvtTestResultStatus): void {
        if (agent.current?.testId !== testId) {
            return
        }
        this.db.finishTest(testId, status, `Dummy ${status}`)
        this.endedAt.set(testId, Date.now())
        agent.current = null
        agent.shown = null
        agent.last = fakeLastTest(testId, status)
        void this.sendState(agent)
    }

    private async sendState(agent: SvtSupervisorE2eAgent): Promise<void> {
        if (agent.silent || !this.producer) {
            return
        }
        agent.seq += 1
        const state = fakeAgentState(agent.testSetupId, {
            seq: agent.seq,
            sentAt: new Date().toISOString(),
            agent: { version: 'e2e', startedAt: agent.startedAt },
            current: agent.shown === null ? null : { ...fakeCurrentTest(agent.shown), userId: agent.current?.userId ?? 2 },
            last: agent.last,
        })
        await this.producer.send({
            topic: SvtTestProcessingAgentKafka.TopicName.State,
            messages: [{
                key: String(agent.testSetupId),
                value: JSON.stringify(new SvtTestProcessingAgentKafka.TestSetupStateEvent({ state })),
            }],
        }).catch(() => undefined)
    }

}

function busy(agent: SvtSupervisorE2eAgent): SvtSupervisorE2eAgentAnswer {
    return {
        status: EpicTestProcessingReplyStatus.Locked,
        message: `Test setup ${agent.testSetupId} runs test ${agent.current!.testId}: wait until it has ended, or abort it`,
    }
}
