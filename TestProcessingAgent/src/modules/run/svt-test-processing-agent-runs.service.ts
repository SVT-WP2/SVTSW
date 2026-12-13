import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { EpicSvtTestResultStatus, EpicTestProcessingPhase, EpicTestProcessingReplyStatus } from 'svt-ts-types'
import { EpicKafkaReplyStatus, SvtDbAgentKafkaSvtTests, SvtTestProcessingAgentKafka } from 'svt-ts-types/kafka'

import { SvtTestProcessingAgentConfig, SvtTestProcessingAgentToolLogLevel } from '../../config'
import { SVT_TEST_PROCESSING_AGENT_DB_NOT_READY, SvtTestProcessingAgentDbClient, SvtTestProcessingAgentDbReply } from '../db'
import { SvtTestProcessingAgentRequestError } from '../dispatch'
import { errorText, SvtTestProcessingAgentInstanceService } from '../kafka'
import { SvtTestProcessingAgentStateService } from '../state'
import {
    SVT_TEST_PROCESSING_AGENT_TEST_PROFILE,
    SVT_TEST_PROCESSING_AGENT_TOOL_SETTINGS,
    SVT_TEST_PROCESSING_AGENT_WINDOWS,
    SvtTestProcessingAgentToolClient,
    SvtTestProcessingAgentToolClientOptions,
    SvtTestProcessingAgentToolCommandName,
    SvtTestProcessingAgentToolEndedError,
    svtTestProcessingAgentExitText,
    SvtTestProcessingAgentToolSettings,
} from '../tool'
import { SvtTestProcessingAgentTools } from '../tools'

import {
    readSvtTestProcessingAgentProcessingData,
    svtTestProcessingAgentOutcome,
    svtTestProcessingAgentOutcomeNotStored,
    svtTestProcessingAgentOutcomeOfReply,
    svtTestProcessingAgentOutcomeOfResultFile,
    svtTestProcessingAgentProgressOf,
    svtTestProcessingAgentRunTestParams,
} from './svt-test-processing-agent-outcome'
import {
    fileErrorText,
    prepareSvtTestProcessingAgentResultsDir,
    readSvtTestProcessingAgentCurrentFile,
    readSvtTestProcessingAgentResultFile,
    removeSvtTestProcessingAgentCurrentFile,
    renameSvtTestProcessingAgentBrokenCurrentFile,
    SVT_TEST_PROCESSING_AGENT_CURRENT_FILE,
    SVT_TEST_PROCESSING_AGENT_RESULT_FILE,
    svtTestProcessingAgentOutputDirOf,
    svtTestProcessingAgentOutputDirState,
    writeSvtTestProcessingAgentCurrentFile,
} from './svt-test-processing-agent-results-folder'
import { SvtTestProcessingAgentRun } from './svt-test-processing-agent-run'
import { SVT_TEST_PROCESSING_AGENT_RUN_TEXT as TEXT } from './svt-test-processing-agent-run-texts'
import {
    svtTestProcessingAgentAbortLimitMs,
    SvtTestProcessingAgentOutcome,
    svtTestProcessingAgentRequestIdOf,
} from './svt-test-processing-agent-run.models'


/** How often the start with `current.json` looks for `result.json` while it waits for it. */
const RESULT_FILE_POLL_MS = 250

/**
 * How a try to record the finish went: written; the test is not in the DB (`NotFound`); the DB agent refused the data
 * (`BadRequest`: a retry cannot change it); no answer or another status (tried again).
 */
type FinishWrite =
    | { kind: 'written' }
    | { kind: 'gone'; why: string }
    | { kind: 'refused'; why: string }
    | { kind: 'failed'; why: string }

/** What the tries of the finish came to: written, given up for now (after a release), or ended without a record. */
type FinishRecord = 'written' | 'given up' | 'not recorded'

function refusal(status: EpicTestProcessingReplyStatus, message: string): SvtTestProcessingAgentRequestError {
    return new SvtTestProcessingAgentRequestError(status, message)
}

/**
 * The run of the tests of this setup (#475): the slot, `StartTest` from its step 3 and `AbortTest` from its step 2, the
 * run of a test through the tool of its family, the record of its finish, and what happens when the agent stops, gives
 * its setup up, or starts with a test that was left (D4, D5, D9, D13 to D15).
 *
 * - **The slot.** One test at a time (D5): `StartTest` takes the slot at its step 4, so that two requests that come
 *   together cannot both pass, and gives it back on every refusal after it. The slot is free again only after the
 *   finish of the test is in the DB (or the test is not in the DB any more).
 * - **The run.** One tool process per test (D13), started in the output folder with `--abort-at-end-of-input` (D14).
 *   `current` of the state shows the test (its phase and progress), `last` the test whose finish was recorded last.
 * - **The outcome** is set once: by the reply of `RunTest`, by the end of the tool, by the timer of an abort, or by an
 *   abort before the test started. What comes later is logged and dropped.
 * - **The finish** is tried again every `dbRetryMs` until it is written; after a release (the stop of the agent, or the
 *   instance gives its setup up) it is tried once, and when that fails `current.json` keeps the outcome for later.
 */
@Injectable()
export class SvtTestProcessingAgentRuns implements OnModuleInit {

    private readonly logger = new Logger(SvtTestProcessingAgentRuns.name)
    private readonly testSetupId: number
    private readonly resultsDir: string
    private readonly toolLogLevel: SvtTestProcessingAgentToolLogLevel
    /** The test that holds the slot of the setup, or `null` when the setup is free. */
    private slot: SvtTestProcessingAgentRun | null = null
    private stopping = false
    /** What works on the slot now: the checks of a `StartTest`, the run of a test, a record. The stop waits for them. */
    private readonly tasks = new Set<Promise<unknown>>()

    constructor(
        configService: ConfigService<SvtTestProcessingAgentConfig, true>,
        private readonly state: SvtTestProcessingAgentStateService,
        private readonly db: SvtTestProcessingAgentDbClient,
        private readonly instance: SvtTestProcessingAgentInstanceService,
        private readonly tools: SvtTestProcessingAgentTools,
        @Inject(SVT_TEST_PROCESSING_AGENT_TOOL_SETTINGS) private readonly settings: SvtTestProcessingAgentToolSettings,
    ) {
        this.testSetupId = configService.get('testSetupId', { infer: true })
        this.resultsDir = configService.get('resultsDir', { infer: true })
        this.toolLogLevel = configService.get('toolLogLevel', { infer: true })
    }

    /** The test in the slot, or `null` (for the specs). */
    get inSlot(): SvtTestProcessingAgentRun | null {
        return this.slot
    }

    /**
     * The check of the results folder (a folder that cannot be written ends the start), and `current.json`: a test that
     * a run of the agent before left takes the slot, and its finish is recorded when this instance is active and its
     * client of the DB agent is ready.
     */
    onModuleInit(): void {
        prepareSvtTestProcessingAgentResultsDir(this.resultsDir)
        this.takeLeftTest()
        this.instance.onActive(() => {
            if (this.db.isReady) {
                this.resume()
            }
        })
        this.db.onReady(() => {
            if (this.instance.isActive) {
                this.resume()
            }
        })
        this.instance.onRelease((why) => {
            if (this.slot && !this.slot.outcome) {
                this.logger.warn(`This instance gives test setup ${this.testSetupId} up (${why}): test ${this.slot.testId} is aborted`)
            }
            this.release()
        })
    }

    /**
     * The stop of the agent, before its consumer of requests leaves: no new test is taken; a test in flight is aborted as
     * by `AbortTest` (with the same timer), its outcome is waited for, and its finish is tried once. When that fails,
     * `current.json` stays for the next start. Resolves when nothing works on the slot any more.
     */
    async stop(): Promise<void> {
        this.stopping = true
        this.release()
        while (this.tasks.size) {
            await Promise.allSettled([...this.tasks])
        }
    }

    // START TEST

    /**
     * `StartTest` from its step 3 (the handler checked `data` and the user): the checks in their order, the first that
     * fails is the refusal. Resolves once the start is recorded: the test then runs on its own.
     */
    async startTest(testId: number, userId: number): Promise<SvtTestProcessingAgentKafka.StartTestReplyMessageData> {
        // 3. The setup of this instance is in the DB.
        const { setup, db } = this.state.current
        if (!setup.found) {
            throw refusal(EpicTestProcessingReplyStatus.Unavailable, setup.readAt === null
                ? TEXT.setupNotRead(this.testSetupId, db.lastError ?? 'the DB agent has not answered')
                : TEXT.setupNotFound(this.testSetupId))
        }
        // 4. The slot: taken now, given back on every refusal below.
        if (this.stopping) {
            throw refusal(EpicTestProcessingReplyStatus.Unavailable, TEXT.stopping(this.testSetupId))
        }
        if (!this.instance.isActive) {
            throw refusal(EpicTestProcessingReplyStatus.Unavailable, TEXT.notServing(this.testSetupId))
        }
        if (this.slot) {
            throw refusal(EpicTestProcessingReplyStatus.Locked, TEXT.busy(this.testSetupId, this.slot.testId))
        }
        const run = new SvtTestProcessingAgentRun(testId, userId)
        this.slot = run
        return this.track(this.startTaken(run))
    }

    // ABORT TEST

    /**
     * `AbortTest` from its step 2: the test must be in flight here (409); then step 3 by its phase. Returns the reply,
     * with the phase as the reply leaves.
     */
    abortTest(testId: number): SvtTestProcessingAgentKafka.AbortTestReplyMessageData {
        const run = this.slot
        if (!run?.current || run.testId !== testId) {
            throw refusal(EpicTestProcessingReplyStatus.Conflict, TEXT.notRunning(testId, this.testSetupId))
        }
        this.abort(run)
        return { testId, phase: run.phase ?? EpicTestProcessingPhase.Recording }
    }

    /** A tool for one test; a spec may give another one. */
    protected createClient(options: SvtTestProcessingAgentToolClientOptions): SvtTestProcessingAgentToolClient {
        return SvtTestProcessingAgentToolClient.start(options)
    }

    // THE STEPS OF START TEST

    /** Steps 5 to 12, with the slot taken. */
    private async startTaken(run: SvtTestProcessingAgentRun): Promise<SvtTestProcessingAgentKafka.StartTestReplyMessageData> {
        try {
            await this.check(run)
            // A release or the stop while the checks ran: no test is started on a setup that this instance gave up.
            if (this.stopping) {
                throw refusal(EpicTestProcessingReplyStatus.Unavailable, TEXT.stopping(this.testSetupId))
            }
            if (run.released || !this.instance.isActive) {
                throw refusal(EpicTestProcessingReplyStatus.Unavailable, TEXT.notServing(this.testSetupId))
            }
            // 12. A start that cannot be sent writes no file (the check is made again just before the send).
            if (!this.db.isReady) {
                throw refusal(EpicTestProcessingReplyStatus.Unavailable, TEXT.startNotSent(run.testId))
            }
            // current.json first, so that an agent that dies between the two finds the test again.
            run.acceptedAt = new Date().toISOString()
            const path = join(this.resultsDir, SVT_TEST_PROCESSING_AGENT_CURRENT_FILE)
            try {
                writeSvtTestProcessingAgentCurrentFile(this.resultsDir, run.file)
            }
            catch (error) {
                throw refusal(EpicTestProcessingReplyStatus.Unavailable, TEXT.noCurrentFile(path, fileErrorText(error)))
            }
        }
        catch (error) {
            this.giveBack(run)
            throw error
        }
        let reply: SvtTestProcessingAgentDbReply
        try {
            if (!this.db.isReady) {
                throw new Error(SVT_TEST_PROCESSING_AGENT_DB_NOT_READY)
            }
            const data: SvtDbAgentKafkaSvtTests.UpdateSvtTestStartMessageData = { id: run.testId, update: { startedAt: run.acceptedAt } }
            reply = await this.db.request(SvtDbAgentKafkaSvtTests.MessageType.UpdateSvtTestStart, data)
        }
        catch (error) {
            if (error instanceof Error && error.message === SVT_TEST_PROCESSING_AGENT_DB_NOT_READY) {
                // Not sent: the client of the DB agent cannot send now. Nothing is in the DB, and nothing ran.
                this.removeCurrentFile()
                this.giveBack(run)
                throw refusal(EpicTestProcessingReplyStatus.Unavailable, TEXT.startNotSent(run.testId))
            }
            // No answer: the start may be in the DB or not. The test does not run, and its finish is recorded first.
            const message = TEXT.startNotConfirmed(run.testId)
            this.logger.warn(`${message} (${errorText(error)}): its finish is recorded as ERROR before the setup is free`)
            this.settle(run, svtTestProcessingAgentOutcome(EpicSvtTestResultStatus.Error, message))
            void this.track(this.finish(run))
            throw refusal(EpicTestProcessingReplyStatus.Unavailable, message)
        }
        if (reply.status !== EpicKafkaReplyStatus.Success) {
            this.removeCurrentFile()
            this.giveBack(run)
            const message = TEXT.startRefused(run.testId, String(reply.status), reply.error?.message ?? '')
            throw refusal(EpicTestProcessingReplyStatus.Unavailable, message)
        }
        run.phase = EpicTestProcessingPhase.Starting
        this.show(run)
        this.logger.log(`Test ${run.testId} is accepted for user ${run.userId}: ${run.family} ${run.testType}, files in ${run.outputDir}`)
        if (run.released) {
            // Released while the start was being recorded: the test is cancelled before it starts.
            this.abort(run)
        }
        void this.track(this.execute(run))
        return { testId: run.testId, acceptedAt: run.acceptedAt }
    }

    /** Steps 5 to 11: the test, its setup, its state, its family, the tool, the test type, the output folder. */
    private async check(run: SvtTestProcessingAgentRun): Promise<void> {
        const { testId } = run
        // 5. The read of the test.
        let reply: SvtTestProcessingAgentDbReply
        try {
            const data: SvtDbAgentKafkaSvtTests.GetSvtTestProcessingDataMessageData = { id: testId }
            reply = await this.db.request(SvtDbAgentKafkaSvtTests.MessageType.GetSvtTestProcessingData, data)
        }
        catch {
            throw refusal(EpicTestProcessingReplyStatus.Unavailable, TEXT.testNotRead(testId, 'the DB agent does not answer'))
        }
        if (reply.status === EpicKafkaReplyStatus.NotFound) {
            throw refusal(EpicTestProcessingReplyStatus.NotFound, TEXT.testNotFound(testId))
        }
        if (reply.status !== EpicKafkaReplyStatus.Success) {
            const message = reply.error?.message ? `: ${reply.error.message}` : ''
            const why = `the DB agent answered ${String(reply.status)}${message}`
            throw refusal(EpicTestProcessingReplyStatus.Unavailable, TEXT.testNotRead(testId, why))
        }
        const data = readSvtTestProcessingAgentProcessingData(reply.data)
        if (!data) {
            const why = 'the DB agent sent data that the agent cannot read'
            throw refusal(EpicTestProcessingReplyStatus.Unavailable, TEXT.testNotRead(testId, why))
        }
        // 6. The setup of the test.
        if (data.testSetup.id !== this.testSetupId) {
            throw refusal(EpicTestProcessingReplyStatus.Conflict, TEXT.otherSetup(testId, data.testSetup.id))
        }
        // 7. Not started, no result.
        if (data.test.startedAt !== null) {
            throw refusal(EpicTestProcessingReplyStatus.Conflict, TEXT.started(testId))
        }
        if (data.test.testResultStatus !== null) {
            throw refusal(EpicTestProcessingReplyStatus.Conflict, TEXT.hasResult(testId))
        }
        // 8. The family of its test type.
        const { family, familyTestType, name } = data.testType
        if (!family || !familyTestType) {
            throw refusal(EpicTestProcessingReplyStatus.Conflict, TEXT.noFamily(name))
        }
        // 9. A tool of that family that works (asked again when it did not).
        const tool = await this.tools.ensure(family)
        if (!tool) {
            throw refusal(EpicTestProcessingReplyStatus.Unavailable, TEXT.noTool(this.testSetupId, family))
        }
        if (!tool.ok) {
            throw refusal(EpicTestProcessingReplyStatus.Unavailable, TEXT.toolNotOk(family, tool.error ?? 'no reason'))
        }
        // 10. The test type in that tool.
        const testType = tool.testTypes.find((each) => each.name === familyTestType)
        if (!testType) {
            const names = tool.testTypes.map((each) => each.name)
            throw refusal(EpicTestProcessingReplyStatus.Conflict, TEXT.noTestType(family, familyTestType, name, names))
        }
        // 11. The output folder: new, or empty.
        const outputDir = svtTestProcessingAgentOutputDirOf(this.resultsDir, testId)
        let folder: 'free' | 'used'
        try {
            folder = svtTestProcessingAgentOutputDirState(outputDir)
        }
        catch (error) {
            throw refusal(EpicTestProcessingReplyStatus.Unavailable, TEXT.folderNotChecked(testId, outputDir, fileErrorText(error)))
        }
        if (folder === 'used') {
            throw refusal(EpicTestProcessingReplyStatus.Unavailable, TEXT.folderExists(testId, outputDir))
        }
        run.family = family
        run.testType = familyTestType
        run.outputDir = outputDir
        run.abortLimitMs = svtTestProcessingAgentAbortLimitMs(testType.abortGraceSeconds, this.settings.abortExtraMs)
        run.params = svtTestProcessingAgentRunTestParams(data, outputDir, this.testSetupId, run.userId)
    }

    /**
     * Step 3 of `AbortTest`, also for the stop and the release: `starting`, the test is cancelled (the tool is ended);
     * `running`, the control line goes to the tool, the phase is `aborting`, and a timer of `abortGraceSeconds` plus
     * `abortExtraMs` starts; `aborting` and `recording`, nothing more.
     */
    private abort(run: SvtTestProcessingAgentRun): void {
        switch (run.phase) {
            case EpicTestProcessingPhase.Starting:
                this.settle(run, svtTestProcessingAgentOutcome(EpicSvtTestResultStatus.Cancelled, TEXT.cancelledBeforeStart))
                return
            case EpicTestProcessingPhase.Running: {
                run.client?.abort(svtTestProcessingAgentRequestIdOf(run.testId))
                run.phase = EpicTestProcessingPhase.Aborting
                this.show(run)
                const limitMs = run.abortLimitMs
                this.logger.log(`Test ${run.testId} is aborted: the tool has ${limitMs / 1000} s to end it`)
                run.abortTimer = setTimeout(() => this.abortTimedOut(run, limitMs), limitMs)
                return
            }
            default:
        }
    }

    /** No reply within the time of the abort: the outcome is `ERROR`, and the tool is ended (without `Shutdown`). */
    private abortTimedOut(run: SvtTestProcessingAgentRun, limitMs: number): void {
        if (run.outcome) {
            return
        }
        this.settle(run, svtTestProcessingAgentOutcome(EpicSvtTestResultStatus.Error, TEXT.didNotStop(run.testId, limitMs / 1000)))
    }

    // THE RUN

    /** The run of an accepted test, then the record of its finish. */
    private async execute(run: SvtTestProcessingAgentRun): Promise<void> {
        run.working = true
        try {
            await this.runTool(run)
        }
        catch (error) {
            this.logger.error(`The run of test ${run.testId} failed`, error instanceof Error ? error.stack : String(error))
            const outcome = svtTestProcessingAgentOutcome(EpicSvtTestResultStatus.Error, TEXT.agentFailed(run.testId, errorText(error)))
            this.settle(run, outcome)
        }
        await this.finish(run)
    }

    /** Steps 2 to 5 of the run: the output folder, the tool, `ready`, `RunTest`, until the outcome is known. */
    private async runTool(run: SvtTestProcessingAgentRun): Promise<void> {
        if (run.outcome) {
            return
        }
        try {
            mkdirSync(run.outputDir, { recursive: true })
        }
        catch (error) {
            this.settle(run, this.notStarted(run, `the folder ${run.outputDir} cannot be made (${fileErrorText(error)})`))
            return
        }
        const words = this.tools.words(run.family) ?? []
        const args = ['serve', '--no-log-file', '--log-level', this.toolLogLevel, '--abort-at-end-of-input']
        this.logger.log(`Test ${run.testId}: starting the tool: ${[...words, ...args].join(' ')}`)
        let client: SvtTestProcessingAgentToolClient
        try {
            client = this.createClient({
                family: run.family,
                words,
                args,
                cwd: run.outputDir,
                env: process.env,
                logger: this.logger,
                readyTimeoutMs: this.settings.readyTimeoutMs,
                endWaitMs: this.settings.endWaitMs,
                profile: SVT_TEST_PROCESSING_AGENT_TEST_PROFILE,
            })
        }
        catch (error) {
            this.settle(run, this.notStarted(run, errorText(error)))
            return
        }
        run.client = client
        try {
            await Promise.race([client.ready, run.settled])
        }
        catch {
            this.settle(run, this.notStarted(run, client.startReason()))
            return
        }
        if (run.outcome) {
            // Cancelled while the tool came up.
            return
        }
        run.phase = EpicTestProcessingPhase.Running
        this.show(run)
        this.logger.log(`Test ${run.testId} runs: the tool of family ${run.family}, process ${client.pid ?? '?'}`)
        client.request(SvtTestProcessingAgentToolCommandName.RunTest, run.params, {
            id: svtTestProcessingAgentRequestIdOf(run.testId),
            onProgress: (data) => {
                if (run.phase === EpicTestProcessingPhase.Running || run.phase === EpicTestProcessingPhase.Aborting) {
                    run.progress = svtTestProcessingAgentProgressOf(data, new Date().toISOString())
                    this.show(run)
                }
            },
        }).then(
            (reply) => this.settleLate(run, svtTestProcessingAgentOutcomeOfReply(reply), `the reply ${reply.status}`, true),
            (error: unknown) => this.settleLate(run, this.endedWithoutReply(run, error), 'the end of the tool', false),
        )
        await run.settled
    }

    private notStarted(run: SvtTestProcessingAgentRun, reason: string): SvtTestProcessingAgentOutcome {
        return svtTestProcessingAgentOutcome(EpicSvtTestResultStatus.Error, TEXT.notStarted(run.family, reason))
    }

    private endedWithoutReply(run: SvtTestProcessingAgentRun, error: unknown): SvtTestProcessingAgentOutcome {
        const exit = error instanceof SvtTestProcessingAgentToolEndedError && error.exit
            ? svtTestProcessingAgentExitText(error.exit)
            : errorText(error)
        return svtTestProcessingAgentOutcome(EpicSvtTestResultStatus.Error, TEXT.endedWithoutReply(run.family, run.testId, exit))
    }

    /**
     * The outcome of the reply or of the end of the tool, when it is the first; else it is only logged (a reply that came
     * after the timer of the abort as a warning, the end of a tool that the agent ended at debug).
     */
    private settleLate(run: SvtTestProcessingAgentRun, outcome: SvtTestProcessingAgentOutcome, what: string, warn: boolean): void {
        if (!this.settle(run, outcome)) {
            const line = `Test ${run.testId}: ${what} came after the outcome was set (${run.outcome?.resultStatus ?? '?'}), and changes `
                + `nothing (${outcome.resultStatus} ${outcome.message ?? ''})`
            if (warn) {
                this.logger.warn(line)
            }
            else {
                this.logger.debug(line)
            }
        }
    }

    /**
     * Sets the outcome once: the phase is `recording` from now, and `current.json` keeps the outcome, so that an agent
     * that dies before the finish is in the DB records it at its next start. False when the outcome was set already.
     */
    private settle(run: SvtTestProcessingAgentRun, outcome: SvtTestProcessingAgentOutcome): boolean {
        if (!run.setOutcome(outcome)) {
            return false
        }
        this.show(run)
        this.keepOutcome(run)
        const line = `Test ${run.testId} ended: ${outcome.resultStatus} ${outcome.message ?? ''}`
        if (outcome.resultStatus === EpicSvtTestResultStatus.Error) {
            this.logger.warn(line)
        }
        else {
            this.logger.log(line)
        }
        return true
    }

    /**
     * Steps 6 and 7 of the run: the finish is recorded while the tool is stopped; then `current.json` is removed, the slot
     * is free, `current` is `null`, and `last` shows the test. After a release whose one try failed, the test keeps the
     * slot, and `current.json` (which has the outcome since `settle`) keeps it for later.
     */
    private async finish(run: SvtTestProcessingAgentRun): Promise<void> {
        run.working = true
        const toolEnded = this.endTool(run)
        const recorded = await this.record(run)
        await toolEnded
        if (recorded === 'given up') {
            // current.json keeps the outcome since it was set.
            this.logger.warn(`The finish of test ${run.testId} is not in the DB: ${SVT_TEST_PROCESSING_AGENT_CURRENT_FILE} keeps `
                + 'it, and the agent records it when it serves the setup again')
            this.idle(run)
            return
        }
        this.removeCurrentFile()
        run.working = false
        if (this.slot === run) {
            this.slot = null
        }
        this.state.update(recorded === 'written' ? { current: null, last: run.last } : { current: null })
    }

    /**
     * `UpdateSvtTestFinish` until it is written, every `dbRetryMs`; after a release, once more and no more. A test that
     * is not in the DB any more ends the tries. A finish that the DB agent refuses (`BadRequest`) is replaced once by an
     * outcome of the agent (`ERROR`: the outcome of the tool could not be stored, and where its files are); when that is
     * refused too, the tries end.
     */
    private async record(run: SvtTestProcessingAgentRun): Promise<FinishRecord> {
        let replaced = false
        for (;;) {
            const outcome = run.outcome!
            const write = await this.writeFinish({
                id: run.testId,
                update: {
                    finishedAt: outcome.finishedAt,
                    pathToResult: run.outputDir,
                    testResultStatus: outcome.resultStatus,
                    resultMessage: outcome.message,
                },
            })
            if (write.kind === 'written') {
                this.logger.log(`The finish of test ${run.testId} is in the DB: ${outcome.resultStatus}`)
                return 'written'
            }
            if (write.kind === 'gone' || (write.kind === 'refused' && replaced)) {
                this.logger.error(`The finish of test ${run.testId} (${outcome.resultStatus}) cannot be recorded: ${write.why}. `
                    + `Its files are in ${run.outputDir}`)
                return 'not recorded'
            }
            if (write.kind === 'refused') {
                replaced = true
                this.logger.error(`The DB agent refused the finish of test ${run.testId} (${write.why}): it is recorded as ERROR instead`)
                run.replaceOutcome(svtTestProcessingAgentOutcomeNotStored(run.testId, write.why, run.outputDir, outcome))
                this.show(run)
                this.keepOutcome(run)
                continue
            }
            if (run.released) {
                this.logger.warn(`The finish of test ${run.testId} could not be recorded (${write.why})`)
                return 'given up'
            }
            this.logger.warn(`The finish of test ${run.testId} could not be recorded (${write.why}): it is tried again in `
                + `${this.settings.dbRetryMs / 1000} s`)
            await run.sleep(this.settings.dbRetryMs)
        }
    }

    private async writeFinish(data: SvtDbAgentKafkaSvtTests.UpdateSvtTestFinishMessageData): Promise<FinishWrite> {
        let reply: SvtTestProcessingAgentDbReply
        try {
            reply = await this.db.request(SvtDbAgentKafkaSvtTests.MessageType.UpdateSvtTestFinish, data)
        }
        catch (error) {
            return { kind: 'failed', why: errorText(error) }
        }
        const answer = `the DB agent answered ${String(reply.status)}${reply.error?.message ? `: ${reply.error.message}` : ''}`
        switch (reply.status) {
            case EpicKafkaReplyStatus.Success:
                return { kind: 'written' }
            case EpicKafkaReplyStatus.NotFound:
                return { kind: 'gone', why: answer }
            case EpicKafkaReplyStatus.BadRequest:
                return { kind: 'refused', why: answer }
            default:
                return { kind: 'failed', why: answer }
        }
    }

    /** The stop of the tool of a test; it never throws (a failure is logged), so that the slot is always freed. */
    private async endTool(run: SvtTestProcessingAgentRun): Promise<void> {
        try {
            await this.stopTool(run)
        }
        catch (error) {
            this.logger.error(`The stop of the tool of test ${run.testId} failed`, error instanceof Error ? error.stack : String(error))
        }
    }

    /**
     * The stop of the tool of a test (it may have ended already): `Shutdown` when the tool waits for a request, and its
     * reply, before the end of its input (under `--abort-at-end-of-input` a request that is still in the pipe when the
     * input ends is not run); then the end of the input; `stopWaitMs` in all; on Linux `SIGTERM` to its process group and
     * `termWaitMs`; then the kill of its tree.
     */
    private async stopTool(run: SvtTestProcessingAgentRun): Promise<void> {
        const client = run.client
        if (!client || client.hasEnded) {
            return
        }
        const deadline = Date.now() + this.settings.stopWaitMs
        if (client.isReady && client.busyWith === null) {
            const reply = await within(client.sendShutdown().catch(() => null), this.settings.stopWaitMs)
            if (reply?.status === 'Error') {
                this.logger.warn(`Shutdown of the tool of test ${run.testId}: ${reply.error.code} ${reply.error.message}`)
            }
        }
        client.closeInput()
        if (await client.waitForEnd(Math.max(0, deadline - Date.now()))) {
            return
        }
        this.logger.warn(`The tool of test ${run.testId} did not end within ${this.settings.stopWaitMs / 1000} s`)
        if (!SVT_TEST_PROCESSING_AGENT_WINDOWS) {
            client.terminate()
            if (await client.waitForEnd(this.settings.termWaitMs)) {
                return
            }
        }
        this.logger.warn(`The tool of test ${run.testId} is killed (process ${client.pid ?? '?'} and what it started)`)
        await client.kill()
        if (!(await client.waitForEnd(this.settings.killWaitMs))) {
            this.logger.error(`The tool of test ${run.testId} (process ${client.pid ?? '?'}) did not end after the kill`)
        }
    }

    // THE RELEASE, AND A TEST THAT WAS LEFT

    /**
     * The instance gives its setup up, or the agent stops: the test in the slot is aborted as by `AbortTest`, and its
     * finish is tried once. A `StartTest` that still checks is refused before it records a start.
     */
    private release(): void {
        const run = this.slot
        if (!run) {
            return
        }
        run.released = true
        run.wake()
        this.abort(run)
    }

    /** At the start: the test of `current.json` takes the slot, with the phase `recording`. A file that cannot be read is put aside. */
    private takeLeftTest(): void {
        const read = readSvtTestProcessingAgentCurrentFile(this.resultsDir)
        if (read.kind === 'none') {
            return
        }
        if (read.kind === 'broken') {
            try {
                const name = renameSvtTestProcessingAgentBrokenCurrentFile(this.resultsDir)
                this.logger.error(`${SVT_TEST_PROCESSING_AGENT_CURRENT_FILE} cannot be read (${read.why}): it is renamed to ${name}, `
                    + 'and the setup is free. A person must look at it')
            }
            catch (error) {
                this.logger.error(`${SVT_TEST_PROCESSING_AGENT_CURRENT_FILE} cannot be read (${read.why}), nor renamed `
                    + `(${fileErrorText(error)}): the setup is free. A person must look at it`)
            }
            return
        }
        const run = SvtTestProcessingAgentRun.fromFile(read.file)
        this.slot = run
        this.show(run)
        this.logger.warn(`Test ${run.testId} was left by an earlier run of the agent: its finish is recorded when this instance `
            + 'serves the setup')
    }

    /**
     * No task works on the run any more, and it keeps the slot (its finish is not in the DB). When the instance serves the
     * setup again by now (it became active again while the task ran, so `onActive` found the run busy), the record goes
     * on at once; else at the next `onActive` or `onReady`.
     */
    private idle(run: SvtTestProcessingAgentRun): void {
        run.working = false
        if (!this.stopping && this.instance.isActive && this.db.isReady) {
            this.resume()
        }
    }

    /** The instance is active and its DB client ready: the finish of a test that waits for it is recorded now. */
    private resume(): void {
        const run = this.slot
        if (!run || run.working || this.stopping || run.phase !== EpicTestProcessingPhase.Recording) {
            return
        }
        run.released = false
        run.working = true
        void this.track(this.recordLeftTest(run))
    }

    private async recordLeftTest(run: SvtTestProcessingAgentRun): Promise<void> {
        try {
            if (!run.outcome) {
                const outcome = await this.outcomeOfLeftTest(run)
                if (!outcome) {
                    // Released while it waited: it waits again when the instance serves the setup again.
                    this.idle(run)
                    return
                }
                this.settle(run, outcome)
            }
            await this.finish(run)
        }
        catch (error) {
            run.working = false
            this.logger.error(`The finish of test ${run.testId} failed`, error instanceof Error ? error.stack : String(error))
        }
    }

    /**
     * How a left test ended: the agent waits for `result.json` in its output folder (a tool that lost its agent aborts
     * its test and writes it), at most the time of an abort of the test (`abortLimitMs` of `current.json`) or the longest
     * grace time of the tools plus `abortExtraMs`, whichever is longer: a tool whose `describe` fails now still gets the
     * time of its test. `null` when the instance gave the setup up meanwhile.
     */
    private async outcomeOfLeftTest(run: SvtTestProcessingAgentRun): Promise<SvtTestProcessingAgentOutcome | null> {
        const nap = run.nap(this.settings.describeTimeoutMs)
        await Promise.race([this.tools.described(), nap.done])
        nap.cancel()
        const limitMs = Math.max(
            run.abortLimitMs,
            svtTestProcessingAgentAbortLimitMs(this.tools.longestAbortGraceSeconds, this.settings.abortExtraMs),
        )
        const deadline = Date.now() + limitMs
        const file = join(run.outputDir, SVT_TEST_PROCESSING_AGENT_RESULT_FILE)
        this.logger.log(`Test ${run.testId} was left: the agent waits at most ${limitMs / 1000} s for ${file}`)
        for (;;) {
            const read = readSvtTestProcessingAgentResultFile(run.outputDir)
            if (read.kind === 'outcome' || Date.now() >= deadline) {
                return svtTestProcessingAgentOutcomeOfResultFile(run.testId, read)
            }
            if (run.released) {
                return null
            }
            await run.sleep(Math.min(RESULT_FILE_POLL_MS, Math.max(0, deadline - Date.now())))
            if (run.released) {
                return null
            }
        }
    }

    // HELPERS

    /** The run takes no slot any more (a refusal of its `StartTest`). */
    private giveBack(run: SvtTestProcessingAgentRun): void {
        if (this.slot === run) {
            this.slot = null
        }
    }

    private show(run: SvtTestProcessingAgentRun): void {
        if (this.slot === run) {
            this.state.update({ current: run.current })
        }
    }

    /** `current.json` with the outcome of the run, so that an agent that dies before the finish is in the DB records it later. */
    private keepOutcome(run: SvtTestProcessingAgentRun): void {
        try {
            writeSvtTestProcessingAgentCurrentFile(this.resultsDir, run.file)
        }
        catch (error) {
            this.logger.error(`The outcome of test ${run.testId} could not be written into `
                + `${SVT_TEST_PROCESSING_AGENT_CURRENT_FILE}: ${fileErrorText(error)}`)
        }
    }

    private removeCurrentFile(): void {
        try {
            removeSvtTestProcessingAgentCurrentFile(this.resultsDir)
        }
        catch (error) {
            this.logger.error(`${SVT_TEST_PROCESSING_AGENT_CURRENT_FILE} could not be removed: ${fileErrorText(error)}`)
        }
    }

    /** A task on the slot: the stop waits for it. */
    private track<T>(task: Promise<T>): Promise<T> {
        this.tasks.add(task)
        const forget = () => {
            this.tasks.delete(task)
        }
        task.then(forget, forget)
        return task
    }

}

/** The value of a promise, or `null` when it takes longer than `ms`; the timer is cleared either way. */
async function within<T>(promise: Promise<T>, ms: number): Promise<T | null> {
    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), ms)
    })
    try {
        return await Promise.race([promise, timeout])
    }
    finally {
        clearTimeout(timer)
    }
}
