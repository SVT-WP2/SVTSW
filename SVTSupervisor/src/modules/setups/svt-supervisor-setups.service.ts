import { Inject, Injectable, Logger } from '@nestjs/common'
import {
    EpicSupervisorSetup,
    EpicSupervisorSetupHold,
    EpicSupervisorSetupPhase,
    EpicSvtTestResultStatus,
} from 'svt-ts-types'
import { EpicKafkaReplyStatus, SvtDbAgentKafkaSvtTests, SvtTestProcessingAgentKafka } from 'svt-ts-types/kafka'

import {
    SVT_SUPERVISOR_AGENTS_SETTINGS,
    SvtSupervisorAgent,
    SvtSupervisorAgents,
    SvtSupervisorAgentsClient,
    SvtSupervisorAgentsSettings,
} from '../agents'
import { SvtSupervisorDbClient, SvtSupervisorDbReply } from '../db'
import { errorText, SvtSupervisorInstanceService } from '../kafka'
import { SvtSupervisorQueue, SvtSupervisorQueuedTest } from '../queue'
import { SvtSupervisorStateService } from '../state'

import { svtSupervisorResultMessage, SVT_SUPERVISOR_SETUPS_TEXT as TEXT } from './svt-supervisor-setups-texts'
import { svtSupervisorAgentShows, svtSupervisorStartOutcome, SvtSupervisorStartOutcome } from './svt-supervisor-setups.models'


/** A `StartTest` of the Supervisor that waits for its answer. */
type SvtSupervisorPendingStart = {
    testId: number
    /** Resolves when the answer came: `true` when the agent accepted the test. Never rejects. */
    answer: Promise<boolean>
    /**
     * A state of the agent showed the test (in `current` or `last`) while it waited. A new run of the agent does not
     * count here: a run that started before the `Success` may be the one that answered it (it ends the hold only after).
     */
    seen: boolean
}

/** A test that its agent refused for good: its end with `ERROR`, to be written before any other start of the setup. */
type SvtSupervisorErrorWrite = {
    testId: number
    /**
     * The mark (`SvtSupervisorQueue.mark()`) as the write was set up. A read that worked, began after it, and has not got
     * the test any more ends the write: the test left the queue (a `CancelTests`, a start), nothing is left to write.
     */
    since: number
    resultMessage: string
    writing: boolean
    /** Why the last write failed; `null` before the first one. */
    failure: string | null
    /** No write before this time (`Date.now()`). */
    retryAt: number
    timer?: NodeJS.Timeout
}

/** What the Supervisor knows of one setup between two steps of its loop. Only in the instance that works. */
type SvtSupervisorSetupLoop = {
    testSetupId: number
    /** The mark (`SvtSupervisorQueue.mark()`) of the last thing that the Supervisor learned of the setup: rule 4. */
    mark: number
    /** Rule 3: a `StartTest` that waits for its answer. */
    start: SvtSupervisorPendingStart | null
    /**
     * Rule 3: a `StartTest` that was just accepted, until a state of the agent shows the test (in `current` or `last`), or
     * comes from a new run of the agent, or `agentOnlineMs` pass: the state event of the agent may come after the reply.
     */
    accepted: { testId: number; timer: NodeJS.Timeout } | null
    /** The agent answered `Locked`: no start until its next state. */
    locked: boolean
    /** The agent answered "later", or did not answer: no start before this time (`Date.now()`). */
    laterUntil: number
    laterTimer?: NodeJS.Timeout
    /**
     * Why the last `StartTest` did not start its test (`Locked`, "later"), its test, and the mark as it came; `null` after an
     * accepted one, and when what runs on the setup changes. When a read that began after it has not got the test: a
     * "later" ends with its wait (that wait was for that test); a `Locked` stays until the next state of the agent (its
     * message names the test that holds the setup).
     */
    refusal: { kind: 'locked' | 'later'; reason: string; testId: number; mark: number } | null
    errorWrite: SvtSupervisorErrorWrite | null
    /** The hold as it was shown: `since` stays while the reason stays, also over a `starting` in between. */
    shown: EpicSupervisorSetupHold | null
}

/** A `StartTest` of the Supervisor that waits for its answer, as `CancelTests` sees it. */
export type SvtSupervisorStartInFlight = {
    testSetupId: number
    /** Resolves when the answer came: `true` when the agent accepted the test. Never rejects. */
    answer: Promise<boolean>
}

/** The ids of a `CancelTests` that is being served: {@link SvtSupervisorSetups.note}. */
export type SvtSupervisorCancelNote = {
    /** Ends the note: the loops may start these tests again (after a read of the queue that began after this). */
    end(): void
}

/**
 * The loop of each test setup, and the `setups` of the state.
 *
 * **One loop per setup**, all setups at the same time, only in the instance that works (from `onActive` to `onRelease`
 * of the instance). A loop takes one step at a time (a `StartTest` or a write of `ERROR` that waits for its answer holds
 * it); nothing of one setup waits for another setup. The memory of a loop is only what it can learn again: after a
 * restart or a hand-over to another instance, the queue is read from the DB, the agents are known from their state
 * events, and the rule of a start does the rest.
 *
 * **The rule of a start.** `StartTest { testSetupId, testId }` for the first waiting test of a setup, with the user who
 * queued it (D6), when all of this holds:
 *
 * 1. the instance is active, and both clients (the DB agent, the agents) are ready;
 * 2. the agent of the setup is online, and its last state has `current: null`;
 * 3. the setup is not held by a `StartTest` of the Supervisor: none waits for its answer, and none was just accepted;
 * 4. the last read of the queue worked, and **began after** the last thing that the Supervisor learned of this setup
 *    (its own `RunTests` or `CancelTests`, the answer of its last `StartTest`, a state of the agent that changed what
 *    runs or ran there or came from a new run or after the agent was offline): never from an old read;
 * 5. no `CancelTests` that is being served names the test ({@link note}).
 *
 * Also: no write of `ERROR` waits, no `Locked` waits for the next state of the agent, and no "later" waits for its time.
 *
 * **The answer** (D14): `Success`, the setup is busy with the test (held until a state of the agent shows it, or a state
 * kept after the `Success` comes from a new run); 401, 403, 404, 409, the test ends with `ERROR` through
 * `FinishQueuedSvtTests`, written once a read after the answer still has the test, or while the queue cannot be read
 * (the DB decides: it leaves alone a test that has a start or a result by then; a test that left the queue gets no write;
 * and not while a `CancelTests` names the test: that ends it); 423, wait for the next state of the agent;
 * anything else, no answer, the client not ready: try again after `retryMs`. Every answer is a thing learned: the queue
 * is read again.
 *
 * **What it never does**: write the start of a test, write a result for a test that has a start (`FinishQueuedSvtTests`
 * only), send `AbortTest`, talk to a tool.
 */
@Injectable()
export class SvtSupervisorSetups {

    private readonly logger = new Logger(SvtSupervisorSetups.name)
    private readonly loops = new Map<number, SvtSupervisorSetupLoop>()
    /** The ids that a `CancelTests` that is being served names, with the number of such requests. */
    private readonly noted = new Map<number, number>()
    /** Between `onActive` and `onRelease`: the loops run. */
    private working = false
    /** Changes at every release: an answer of an earlier time of work changes nothing. */
    private generation = 0
    /** The mark of the last thing learned of every setup: the activation, a `RunTests`, a `CancelTests`. */
    private globalMark = 0

    constructor(
        private readonly agents: SvtSupervisorAgents,
        private readonly agentsClient: SvtSupervisorAgentsClient,
        private readonly db: SvtSupervisorDbClient,
        private readonly queue: SvtSupervisorQueue,
        private readonly state: SvtSupervisorStateService,
        private readonly instance: SvtSupervisorInstanceService,
        @Inject(SVT_SUPERVISOR_AGENTS_SETTINGS) private readonly settings: SvtSupervisorAgentsSettings,
    ) {
        this.agents.onState((agent, previous) => this.agentState(agent, previous))
        this.agents.onOffline(() => this.write())
        this.queue.onRead(() => {
            this.write()
            this.stepAll()
        })
        this.agentsClient.onReady(() => {
            this.write()
            this.stepAll()
        })
        this.db.onReady(() => this.stepAll())
        this.instance.onActive(() => this.activate())
        this.instance.onRelease(() => this.release())
    }

    // WHAT THE HANDLERS USE

    /**
     * Notes the ids of a `CancelTests` (step 3): from now on no `StartTest` is sent for them (rule 5), and the last read of
     * every setup counts as old (rule 4). The note ends with `end()`; then the queue is read again.
     */
    note(testIds: readonly number[]): SvtSupervisorCancelNote {
        for (const testId of testIds) {
            this.noted.set(testId, (this.noted.get(testId) ?? 0) + 1)
        }
        // Every last read is old now (step 3 of the ticket). For a noted test rule 5 and the mark at the end of the note
        // would be enough; the mark here also keeps the other setups from starting from a read that began before the
        // cancel, until a read that began after it. That read is asked for now, so that they do not wait for the end.
        this.globalMark = this.queue.mark()
        this.queue.request()
        let ended = false
        return {
            end: () => {
                if (ended) {
                    return
                }
                ended = true
                for (const testId of testIds) {
                    const count = (this.noted.get(testId) ?? 1) - 1
                    if (count > 0) {
                        this.noted.set(testId, count)
                    }
                    else {
                        this.noted.delete(testId)
                    }
                }
                this.learnedOfAll()
            },
        }
    }

    /** The `StartTest` of this test that waits for its answer, with its setup; `null` when none waits. */
    startOf(testId: number): SvtSupervisorStartInFlight | null {
        for (const loop of this.loops.values()) {
            if (loop.start?.testId === testId) {
                return { testSetupId: loop.testSetupId, answer: loop.start.answer }
            }
        }
        return null
    }

    /** The queue changed (a `RunTests`, the end of a `CancelTests`): every last read counts as old, and the queue is read again. */
    learnedOfAll(): void {
        this.globalMark = this.queue.mark()
        this.queue.request()
        this.write()
        this.stepAll()
    }

    // THE INSTANCE

    /** The instance became active: the loops work (again); every last read counts as old, and the queue is read. */
    private activate(): void {
        if (this.working) {
            // Active again within the time it keeps its work: what happened meanwhile is read again.
            this.learnedOfAll()
            return
        }
        this.working = true
        this.generation += 1
        this.globalMark = this.queue.mark()
        // The first read: now when the DB client is ready, else when it gets ready.
        this.queue.start()
        this.write()
        this.stepAll()
    }

    /** The instance gave its work up: the loops stop; nothing new is sent. A test that runs goes on: its agent owns it. */
    private release(): void {
        this.working = false
        this.generation += 1
        for (const loop of this.loops.values()) {
            this.clearTimers(loop)
        }
        this.loops.clear()
        this.queue.stop()
        this.write()
    }

    // WHAT THE AGENTS SAY

    private agentState(agent: SvtSupervisorAgent, previous: SvtSupervisorAgent | undefined): void {
        if (this.working) {
            const loop = this.loopOf(agent.testSetupId)
            const state = agent.state
            const before = previous?.state
            const newRun = before !== undefined && before.agent.startedAt !== state.agent.startedAt
            let learned = !previous || !previous.online || newRun
                || (before?.current?.testId ?? null) !== (state.current?.testId ?? null)
                || (before?.last?.testId ?? null) !== (state.last?.testId ?? null)
            if (learned) {
                // What runs on the setup changed: the reason of the last refusal is no reason any more.
                loop.refusal = null
            }
            if (loop.start && svtSupervisorAgentShows(state, loop.start.testId)) {
                loop.start.seen = true
            }
            if (loop.accepted && (newRun || svtSupervisorAgentShows(state, loop.accepted.testId))) {
                clearTimeout(loop.accepted.timer)
                loop.accepted = null
                learned = true
            }
            if (loop.locked) {
                loop.locked = false
                learned = true
            }
            if (learned) {
                this.learnedOf(loop)
            }
        }
        this.write()
        this.stepAll()
    }

    // THE LOOP

    private stepAll(): void {
        for (const loop of [...this.loops.values()]) {
            this.step(loop)
        }
    }

    /** One step of the loop of a setup: the write of `ERROR` that waits, or a start by the rule of a start, or nothing. */
    private step(loop: SvtSupervisorSetupLoop): void {
        if (!this.working || !this.instance.isActive || this.loops.get(loop.testSetupId) !== loop || loop.start) {
            return
        }
        const write = loop.errorWrite
        if (write && !write.writing && this.leftQueue(loop, write.testId, Math.max(write.since, this.globalMark))) {
            // Nothing is left to write for a test that left the queue (a CancelTests ended it, it was started).
            this.logger.log(`Test ${write.testId} is not in the queue any more: its end with ERROR is not written`)
            clearTimeout(write.timer)
            loop.errorWrite = null
        }
        else if (write) {
            // A CancelTests that names the test ends it: the write waits for the end of the note, and then for a read
            // that began after it (it may have ended the test). While the queue cannot be read, the write is tried anyway.
            const read = this.queue.last
            const fresh = read !== null && read.began > Math.max(write.since, this.globalMark)
            if (!write.writing && Date.now() >= write.retryAt && !this.noted.has(write.testId) && this.db.isReady
                && (fresh || this.queue.failure !== null)) {
                this.writeError(loop, write)
            }
            return
        }
        const test = this.startable(loop)
        if (test) {
            this.send(loop, test)
        }
    }

    /** The first waiting test of the setup when the rule of a start holds; else `null`. */
    private startable(loop: SvtSupervisorSetupLoop): SvtSupervisorQueuedTest | null {
        if (loop.accepted || loop.locked || Date.now() < loop.laterUntil) {
            return null
        }
        const read = this.queue.last
        if (!read || this.queue.failure !== null || read.began <= Math.max(loop.mark, this.globalMark)) {
            return null
        }
        const first = read.setups.get(loop.testSetupId)?.[0]
        if (!first || this.noted.has(first.testId) || !this.db.isReady || !this.agentsClient.isReady) {
            return null
        }
        const agent = this.agents.agent(loop.testSetupId)
        return agent?.online && agent.state.current === null ? first : null
    }

    private send(loop: SvtSupervisorSetupLoop, test: SvtSupervisorQueuedTest): void {
        const generation = this.generation
        const { testSetupId } = loop
        const { testId, queuedByUserId } = test
        let told!: (accepted: boolean) => void
        const start: SvtSupervisorPendingStart = {
            testId,
            answer: new Promise<boolean>((resolve) => {
                told = resolve
            }),
            seen: false,
        }
        loop.start = start
        this.write()
        this.logger.log(`Test ${testId} is sent to the agent of test setup ${testSetupId}`
            + (queuedByUserId === null ? ', without a user' : `, for user ${queuedByUserId}`))
        const data: SvtTestProcessingAgentKafka.StartTestMessageData = { testSetupId, testId }
        void this.agentsClient
            .request(SvtTestProcessingAgentKafka.MessageType.StartTest, data, {
                userId: queuedByUserId ?? undefined,
                waitMs: this.settings.startWaitMs,
            })
            .then((reply) => ({ reply }), (error: unknown) => ({ error }))
            .then((answer) => {
                const outcome = svtSupervisorStartOutcome(answer, testSetupId, testId)
                told(outcome.kind === 'accepted')
                this.answered(loop, start, outcome, generation)
            })
            .catch((error: unknown) => {
                this.logger.error(`The answer of the start of test ${testId} could not be handled`, error instanceof Error
                    ? error.stack
                    : String(error))
            })
    }

    private answered(
        loop: SvtSupervisorSetupLoop,
        start: SvtSupervisorPendingStart,
        outcome: SvtSupervisorStartOutcome,
        generation: number,
    ): void {
        if (generation !== this.generation || this.loops.get(loop.testSetupId) !== loop || loop.start !== start) {
            return
        }
        const { testSetupId } = loop
        const { testId } = start
        loop.start = null
        switch (outcome.kind) {
            case 'accepted':
                this.logger.log(`The agent of test setup ${testSetupId} accepted test ${testId}`)
                loop.refusal = null
                loop.shown = null
                if (!start.seen) {
                    loop.accepted = {
                        testId,
                        timer: setTimeout(() => {
                            if (loop.accepted?.testId === testId) {
                                loop.accepted = null
                                this.learnedOf(loop)
                                this.write()
                                this.step(loop)
                            }
                        }, this.settings.agentOnlineMs),
                    }
                }
                break
            case 'final':
                loop.refusal = null
                if (this.noted.has(testId)) {
                    this.logger.log(`The agent of test setup ${testSetupId} refused test ${testId} (${outcome.status}: `
                        + `${outcome.message}); a CancelTests ends it`)
                    break
                }
                this.logger.warn(`The agent of test setup ${testSetupId} refused test ${testId} (${outcome.status}: ${outcome.message}): `
                    + 'it ends with ERROR')
                loop.errorWrite = {
                    testId,
                    since: this.queue.mark(),
                    resultMessage: svtSupervisorResultMessage(TEXT.refused(testSetupId, outcome.message)),
                    writing: false,
                    failure: null,
                    retryAt: 0,
                }
                break
            case 'locked':
                this.logger.log(`Test setup ${testSetupId} is busy (${outcome.message}): test ${testId} waits for the next state of `
                    + 'its agent')
                loop.locked = true
                loop.refusal = { kind: 'locked', reason: outcome.message, testId, mark: this.queue.mark() }
                break
            case 'later':
                this.logger.warn(`Test ${testId} did not start on test setup ${testSetupId} (${outcome.reason}): tried again in `
                    + `${this.settings.retryMs / 1000} s`)
                loop.refusal = { kind: 'later', reason: outcome.reason, testId, mark: this.queue.mark() }
                loop.laterUntil = Date.now() + this.settings.retryMs
                clearTimeout(loop.laterTimer)
                loop.laterTimer = setTimeout(() => {
                    loop.laterTimer = undefined
                    loop.laterUntil = 0
                    // The queue is read again, and the rule of a start is tried with that read.
                    this.learnedOf(loop)
                }, this.settings.retryMs)
                break
        }
        this.learnedOf(loop)
        this.write()
        this.step(loop)
    }

    /** `FinishQueuedSvtTests` with `ERROR` for a test that its agent refused for good. The DB decides. */
    private writeError(loop: SvtSupervisorSetupLoop, write: SvtSupervisorErrorWrite): void {
        const generation = this.generation
        write.writing = true
        const data: SvtDbAgentKafkaSvtTests.FinishQueuedSvtTestsMessageData = {
            ids: [write.testId],
            testResultStatus: EpicSvtTestResultStatus.Error,
            resultMessage: write.resultMessage,
        }
        void this.db.request(SvtDbAgentKafkaSvtTests.MessageType.FinishQueuedSvtTests, data)
            .then((reply) => ({ reply }), (error: unknown) => ({ error }))
            .then((answer) => {
                if (generation !== this.generation || loop.errorWrite !== write) {
                    return
                }
                write.writing = false
                const failure = 'error' in answer ? errorText(answer.error) : writeFailure(answer.reply)
                if (failure === null) {
                    loop.errorWrite = null
                    this.logger.log(errorWritten(write.testId, (answer as { reply: SvtSupervisorDbReply }).reply))
                    this.learnedOf(loop)
                }
                else {
                    this.logger.warn(`The end of test ${write.testId} with ERROR was not recorded (${failure}): tried again in `
                        + `${this.settings.retryMs / 1000} s`)
                    write.failure = failure
                    write.retryAt = Date.now() + this.settings.retryMs
                    clearTimeout(write.timer)
                    write.timer = setTimeout(() => this.step(loop), this.settings.retryMs)
                }
                this.write()
                this.step(loop)
            })
            .catch((error: unknown) => {
                this.logger.error(`The answer of the end of test ${write.testId} could not be handled`, error instanceof Error
                    ? error.stack
                    : String(error))
            })
    }

    /**
     * A refusal whose test is not in the queue any more (a read that began after it has not got it) is no reason of the
     * setup now. A "later" ends with its wait, which was for that test: the next test is tried with the next read (a
     * "later" of the whole setup, a broken tool, comes back at once). A `Locked` stays until the next state of the agent,
     * which ends it: the setup is busy until then, and its message names the test that holds it. So a setup never shows
     * `idle` while a wait blocks its next test.
     */
    private forgetRefusalOfGoneTest(loop: SvtSupervisorSetupLoop): void {
        const refusal = loop.refusal
        if (!refusal || loop.locked || !this.leftQueue(loop, refusal.testId, refusal.mark)) {
            return
        }
        loop.refusal = null
        if (refusal.kind === 'later' && loop.laterUntil > 0) {
            clearTimeout(loop.laterTimer)
            loop.laterTimer = undefined
            loop.laterUntil = 0
            this.learnedOf(loop)
        }
    }

    /** The last read worked, began after `mark`, and has not got the test in the queue of the setup. */
    private leftQueue(loop: SvtSupervisorSetupLoop, testId: number, mark: number): boolean {
        const read = this.queue.last
        return read !== null && this.queue.failure === null && read.began > mark
            && !(read.setups.get(loop.testSetupId) ?? []).some((test) => test.testId === testId)
    }

    /** The Supervisor learned something of the setup: every read so far is old for it, and the queue is read again. */
    private learnedOf(loop: SvtSupervisorSetupLoop): void {
        loop.mark = this.queue.mark()
        this.queue.request()
    }

    private loopOf(testSetupId: number): SvtSupervisorSetupLoop {
        let loop = this.loops.get(testSetupId)
        if (!loop) {
            loop = {
                testSetupId,
                mark: 0,
                start: null,
                accepted: null,
                locked: false,
                laterUntil: 0,
                refusal: null,
                errorWrite: null,
                shown: null,
            }
            this.loops.set(testSetupId, loop)
        }
        return loop
    }

    private clearTimers(loop: SvtSupervisorSetupLoop): void {
        clearTimeout(loop.accepted?.timer)
        clearTimeout(loop.laterTimer)
        clearTimeout(loop.errorWrite?.timer)
    }

    // THE STATE

    /**
     * Writes `setups` of the state: every setup whose agent was seen, and every setup with a waiting test at the last read
     * of the queue. An instance that does not work (any more) shows what its agents show and the last read it had (for the
     * last state event of a stop), without a hold: it starts nothing.
     */
    private write(): void {
        const read = this.queue.last
        if (read && this.working) {
            for (const testSetupId of read.setups.keys()) {
                this.loopOf(testSetupId)
            }
            for (const loop of this.loops.values()) {
                this.forgetRefusalOfGoneTest(loop)
            }
        }
        const ids = new Set([...this.agents.list().map((agent) => agent.testSetupId), ...(read ? read.setups.keys() : [])])
        const setups = [...ids].sort((a, b) => a - b).map((testSetupId) => this.view(testSetupId, read?.setups.get(testSetupId) ?? []))
        this.state.update({ setups })
    }

    private view(testSetupId: number, tests: readonly SvtSupervisorQueuedTest[]): EpicSupervisorSetup {
        const agent = this.agents.agent(testSetupId)
        const loop = this.working ? this.loops.get(testSetupId) : undefined
        const setup = (phase: EpicSupervisorSetupPhase, testId: number | null, hold: EpicSupervisorSetupHold | null) => ({
            testSetupId,
            agent: { seen: agent !== undefined, online: agent?.online ?? false, lastSeenAt: agent?.receivedAt ?? null },
            phase,
            testId,
            waiting: tests.length,
            next: tests.slice(0, this.settings.nextLimit).map((test) => test.testId),
            hold,
        })
        if (loop?.start) {
            return setup(EpicSupervisorSetupPhase.Starting, loop.start.testId, null)
        }
        const current = agent?.online ? agent.state.current?.testId ?? null : null
        const running = current ?? loop?.accepted?.testId ?? null
        const reason = running === null && tests.length && this.working ? this.holdReason(testSetupId, agent, loop) : null
        if (loop) {
            loop.shown = reason === null
                ? null
                : loop.shown?.reason === reason ? loop.shown : { reason, since: new Date().toISOString() }
        }
        if (running !== null) {
            return setup(EpicSupervisorSetupPhase.Running, running, null)
        }
        if (reason !== null) {
            return setup(EpicSupervisorSetupPhase.Waiting, null, loop?.shown ?? { reason, since: new Date().toISOString() })
        }
        return setup(EpicSupervisorSetupPhase.Idle, null, null)
    }

    /** Why the first waiting test of a setup that runs nothing cannot start now; `null` when it is about to start. */
    private holdReason(
        testSetupId: number,
        agent: SvtSupervisorAgent | undefined,
        loop: SvtSupervisorSetupLoop | undefined,
    ): string | null {
        if (loop?.errorWrite?.failure) {
            return TEXT.errorNotRecorded(loop.errorWrite.testId, loop.errorWrite.failure)
        }
        if (this.queue.failure !== null || !this.db.isReady) {
            return TEXT.dbAway
        }
        if (!agent) {
            return TEXT.noAgent(testSetupId)
        }
        if (!agent.online) {
            return TEXT.agentSilent(testSetupId, agent.receivedAt)
        }
        if (!this.agentsClient.isReady) {
            return TEXT.notConnected
        }
        return loop?.refusal?.reason ?? null
    }

}

/** Why a write of `ERROR` did not work: another status than `Success`, an answer that is no envelope; `null` when it worked. */
function writeFailure(reply: SvtSupervisorDbReply | null | undefined): string | null {
    if (typeof reply !== 'object' || reply === null) {
        return 'The DB agent sent data that the Supervisor cannot read'
    }
    if (reply.status === EpicKafkaReplyStatus.Success) {
        return null
    }
    const message = reply.error?.message ? `: ${reply.error.message}` : ''
    return `The DB agent answered ${String(reply.status)}${message}`
}

/** The log line of a write of `ERROR` that the DB agent answered: ended, or left alone (it has a start or a result by now). */
function errorWritten(testId: number, reply: SvtSupervisorDbReply): string {
    const items = (reply.data as Partial<SvtDbAgentKafkaSvtTests.FinishQueuedSvtTestsReplyMessageData> | null | undefined)?.items
    const item = Array.isArray(items) ? items.find((each) => each?.id === testId) : undefined
    if (item?.outcome === 'finished') {
        return `Test ${testId} ended with ERROR in the queue`
    }
    return `Test ${testId} was left as it is (${item ? `${item.outcome}, ${String(item.state)}` : 'no item'}): it has a start or a `
        + 'result by now'
}
