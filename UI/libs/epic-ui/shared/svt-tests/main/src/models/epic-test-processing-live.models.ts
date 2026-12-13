import moment from 'moment'
import {
    EpicSvtTestResultStatus,
    EpicTestProcessingAbortResult,
    EpicTestProcessingLastTest,
    EpicTestProcessingPhase,
    EpicTestProcessingProgress,
    EpicTestProcessingSetupState,
    EpicTestProcessingStartResult,
    EpicTestProcessingState,
    EpicTestProcessingTool,
} from 'svt-ts-types'


/**
 * The rules of the live state of the agents of the test setups (#479), for `EpicTestProcessingFacade` and the pages that
 * show tests or setups: pure functions of the states that the stream and `GET /api/test-processing/setups` give (one
 * `EpicTestProcessingSetupState` per setup), and every text that they show. "No agent" is `online: false`, never a missing
 * state (§12 of `UI/docs/ARCHITECTURE.md`).
 */
export namespace EpicTestProcessingLive {

    /** The state of each setup that the page knows, by the setup id. */
    export type States = ReadonlyMap<number, EpicTestProcessingSetupState>

    /**
     * `connecting` until the stream opened or broke once; then `open`, `down`, or `paused` while the tab is hidden (the
     * stream is closed then, and nothing says "No live updates").
     */
    export type StreamStatus = 'connecting' | 'open' | 'down' | 'paused'

    /** While the stream is not open (also while it is paused), the facade reads `GET .../setups` this often. */
    export const POLL_INTERVAL_MS = 5000

    /** A test that an online agent shows in `current`. */
    export type RunningTest = {
        testId: number
        testSetupId: number
        phase: EpicTestProcessingPhase
        /** The last progress of the tool; `null` before the first one. */
        progress: EpicTestProcessingProgress | null
        /** The user who started it. */
        userId: number
        acceptedAt: string
    }

    /** The test of the `last` of a setup: its finish is in the DB. */
    export type LastTest = EpicTestProcessingLastTest & {
        testSetupId: number
    }

    /** The answer of a call of the facade: its value, or the text of the refusal (the BFF's or the agent's, as it is). */
    export type CallResult<TValue> = { ok: true; value: TValue } | { ok: false; message: string }

    /**
     * The end of a result message that the agent records when it does not know what the tool left on the setup: such a
     * message asks a person to look at the setup, so the pages show it as a warning.
     */
    export const UNKNOWN_SETUP_STATE_TEXT = 'The state of the setup is unknown: a person must look at it'

    export const TEXT = {
        unknown: '…',
        unknownTooltip: 'The state of the agents is being read',
        noAgent: 'No agent',
        noAgentTooltip: 'No agent has sent the state of this test setup since the BFF started',
        offlineSince: (time: string) => `Offline since ${time}`,
        offlineTooltip: 'Its agent sent no state for 15 s: no agent serves the test setup now',
        ready: (families: string) => families ? `Ready: ${families}` : 'Ready: no tool',
        notOk: (family: string) => `${family} (cannot run tests)`,
        toolError: (family: string, error: string | null) => `${family}: ${error || 'the tool cannot run tests'}`,
        runs: (testId: number, percent: string | null) => percent ? `Runs test ${testId} (${percent})` : `Runs test ${testId}`,
        phase: (phase: EpicTestProcessingPhase) => `phase ${phase}`,
        step: (step: number, totalSteps: number | null) => totalSteps !== null ? `step ${step} of ${totalSteps}` : `step ${step}`,
        percent: (percent: number) => `${Math.round(percent)} %`,
        started: (result: EpicTestProcessingStartResult) => `Test ${result.testId} started on test setup ${result.testSetupId}`,
        aborting: (result: EpicTestProcessingAbortResult) => `Test ${result.testId} is aborting on test setup ${result.testSetupId}`,
        cancelled: (result: EpicTestProcessingAbortResult) => `Test ${result.testId} is cancelled on test setup ${result.testSetupId}`,
        ending: (result: EpicTestProcessingAbortResult) =>
            `Test ${result.testId} has ended on test setup ${result.testSetupId}: its outcome is being recorded`,
        runTitle: (testId: number) => `Run test ${testId}`,
        abortTitle: (testId: number) => `Abort test ${testId}`,
        startFailed: (testId: number) => `Test ${testId} could not be started: the BFF did not answer`,
        abortFailed: (testId: number) => `Test ${testId} could not be aborted: the BFF did not answer`,
        alreadySending: (testId: number) => `The request of test ${testId} is on its way: wait for its answer`,
        pageLeft: 'The page was left before the answer came',
        noLiveUpdates: 'No live updates',
        noLiveUpdatesTooltip: 'The live state of the test setups cannot be read now: the list shows what the database has, '
            + 'and Run and Abort still work. The page tries again by itself.',
        dbNotRead: 'The agent has not read the DB agent yet',
        setupNotFound: (testSetupId: number) => `The DB has no test setup ${testSetupId}: the agent refuses every test`,
    } as const

    /**
     * The notice of an answered abort. `aborting`: the tool ends the test. `recording` is two cases of the agent
     * (`AbortTest`, steps 3 and 4): an abort in `starting` (the test is cancelled), and an abort of a test that was in
     * `recording` already (nothing more to do: its outcome is known, and it can be `SUCCESS` or `ERROR`). Only the phase
     * that the page showed before the call tells them apart; a page that showed none says the neutral text.
     */
    export function abortedText(result: EpicTestProcessingAbortResult, phaseBefore: EpicTestProcessingPhase | null): string {
        if (result.phase === EpicTestProcessingPhase.Aborting) {
            return TEXT.aborting(result)
        }
        return phaseBefore === EpicTestProcessingPhase.Starting ? TEXT.cancelled(result) : TEXT.ending(result)
    }

    /** A time as the grids show it: `DD.MM.YY - HH:mm:ss`, local time. */
    export function formatTime(value: string | null | undefined): string {
        return value ? moment(value).format('DD.MM.YY - HH:mm:ss') : '-'
    }

    export function isWarningMessage(message: string | null | undefined): boolean {
        return !!message?.trim().endsWith(UNKNOWN_SETUP_STATE_TEXT)
    }

    /**
     * A state of the same run of the agent (`agent.startedAt`) that is older than the kept one: a lower `seq`, or the same
     * `seq` sent earlier. A state of another run is never older. The rule of the BFF, so that a page never goes back
     * when a read of `GET .../setups` comes after a newer event.
     */
    export function isOlderState(candidate: EpicTestProcessingState, kept: EpicTestProcessingState): boolean {
        if (candidate.agent?.startedAt !== kept.agent?.startedAt) {
            return false
        }
        if (candidate.seq !== kept.seq) {
            return candidate.seq < kept.seq
        }
        return Date.parse(candidate.sentAt) < Date.parse(kept.sentAt)
    }

    /** The same document: the same run of the agent, `seq` and `sentAt`. */
    export function isSameState(left: EpicTestProcessingState, right: EpicTestProcessingState): boolean {
        return left.agent?.startedAt === right.agent?.startedAt && left.seq === right.seq && left.sentAt === right.sentAt
    }

    /**
     * The states with the one of a setup, unless its document is older than the kept one, or it says online the very
     * document that the kept one says offline, received at the same time (then the same map). The BFF says offline once,
     * with the document it has: an online answer of that document was made before, and came late.
     */
    export function withSetupState(states: States, value: EpicTestProcessingSetupState): States {
        const kept = states.get(value.testSetupId)
        if (kept?.state && value.state) {
            if (isOlderState(value.state, kept.state)) {
                return states
            }
            if (value.online && !kept.online && value.receivedAt === kept.receivedAt && isSameState(value.state, kept.state)) {
                return states
            }
        }
        return new Map(states).set(value.testSetupId, value)
    }

    /**
     * The states with the answer of `GET .../setups`: every setup that the BFF knows; a setup that it does not know any
     * more (a BFF that started again and has not heard of it since) is offline, with its last state. The setups of
     * `fresher` (the stream gave them while the read was on its way) keep what the stream said: the answer is older.
     */
    export function withSetups(
        states: States,
        list: readonly EpicTestProcessingSetupState[],
        fresher: ReadonlySet<number> = new Set(),
    ): States {
        let next = list.filter((item) => !fresher.has(item.testSetupId)).reduce(withSetupState, states)
        const known = new Set(list.map((item) => item.testSetupId))
        for (const [testSetupId, kept] of next) {
            if (!known.has(testSetupId) && !fresher.has(testSetupId) && kept.online) {
                next = new Map(next).set(testSetupId, { ...kept, online: false })
            }
        }
        return next
    }

    /**
     * The tests that an online agent shows in `current`, with their phase and progress. An offline agent shows nothing:
     * its last state may name a test that it does not run any more. When two setups name one test, the state received
     * last wins.
     */
    export function runningByTestId(states: States): ReadonlyMap<number, RunningTest> {
        const result = new Map<number, RunningTest>()
        const receivedAtOf = new Map<number, string>()
        for (const item of states.values()) {
            const current = item.state?.current
            if (!item.online || !current) {
                continue
            }
            const receivedAt = item.receivedAt ?? ''
            if ((receivedAtOf.get(current.testId) ?? '') > receivedAt) {
                continue
            }
            receivedAtOf.set(current.testId, receivedAt)
            result.set(current.testId, {
                testId: current.testId,
                testSetupId: item.testSetupId,
                phase: current.phase,
                progress: current.progress,
                userId: current.userId,
                acceptedAt: current.acceptedAt,
            })
        }
        return result
    }

    /** The test of each `last`, online or not: its finish is in the DB. When two setups name one test, the later finish. */
    export function lastByTestId(states: States): ReadonlyMap<number, LastTest> {
        const result = new Map<number, LastTest>()
        for (const item of states.values()) {
            const last = item.state?.last
            if (!last) {
                continue
            }
            const other = result.get(last.testId)
            if (!other || other.finishedAt < last.finishedAt) {
                result.set(last.testId, { ...last, testSetupId: item.testSetupId })
            }
        }
        return result
    }

    /** Every setup that the page knows, sorted by the setup id. */
    export function setupsOf(states: States): EpicTestProcessingSetupState[] {
        return [...states.values()].sort((left, right) => left.testSetupId - right.testSetupId)
    }

    /**
     * The tests whose record may have changed between two maps of states (`testChanged` of the facade), each once: a test
     * that appears in a `current`, whose phase changes, that leaves a `current`, and that appears in a `last` (the agent
     * sets `last` only after the finish is in the DB, so a read after it sees the result). Only for a setup that the
     * first map has: the first state of a setup tells nothing new about a list that was read just now.
     */
    export function changedTestIds(previous: States, next: States): number[] {
        const result = new Set<number>()
        for (const [testSetupId, item] of next) {
            const before = previous.get(testSetupId)?.state
            const after = item.state
            if (!before || !after) {
                continue
            }
            const was = before.current
            const now = after.current
            if (was && was.testId !== now?.testId) {
                result.add(was.testId)
            }
            if (now && (was?.testId !== now.testId || was.phase !== now.phase)) {
                result.add(now.testId)
            }
            const last = after.last
            if (last && (before.last?.testId !== last.testId || before.last.finishedAt !== last.finishedAt)) {
                result.add(last.testId)
            }
        }
        return [...result]
    }

    /** `step 7 of 19: 40 V`, `step 3`, `40 V`, or `''`: the progress of the tool in words. */
    export function progressText(progress: EpicTestProcessingProgress | null | undefined): string {
        if (!progress) {
            return ''
        }
        const step = progress.step !== null ? TEXT.step(progress.step, progress.totalSteps) : ''
        const message = progress.message?.trim() ?? ''
        return step && message ? `${step}: ${message}` : step || message
    }

    /** `37 %`, or `null` when the tool gave no percent. */
    export function percentText(progress: EpicTestProcessingProgress | null | undefined): string | null {
        return typeof progress?.percent === 'number' ? TEXT.percent(progress.percent) : null
    }

    /**
     * The column "Agent" of the setups page: not known yet (the page has neither an open stream nor a first read of the
     * setups), no agent, offline, ready with its tools, or busy with a test.
     */
    export type AgentKind = 'unknown' | 'none' | 'offline' | 'ready' | 'busy'

    export type AgentSummary = {
        kind: AgentKind
        text: string
        /**
         * Why the agent refuses every test, the tools that cannot run tests with their errors, or the phase and progress
         * of the test; `null` for none.
         */
        tooltip: string | null
        /** A ready agent that refuses every test (the DB agent not reachable, the setup not in the DB): a warning. */
        warning: boolean
    }

    /**
     * The summary of the agent of a setup. `known`: the page has the states of the agents (the stream opened, or a read
     * of the setups answered); before, a setup with no state is not known yet ("…"), not "No agent".
     */
    export function agentSummaryOf(setupState: EpicTestProcessingSetupState | null | undefined, known = true): AgentSummary {
        const state = setupState?.state
        if (!setupState || !state) {
            return known
                ? { kind: 'none', text: TEXT.noAgent, tooltip: TEXT.noAgentTooltip, warning: false }
                : { kind: 'unknown', text: TEXT.unknown, tooltip: TEXT.unknownTooltip, warning: false }
        }
        if (!setupState.online) {
            const text = TEXT.offlineSince(formatTime(setupState.receivedAt))
            return { kind: 'offline', text, tooltip: TEXT.offlineTooltip, warning: false }
        }
        const current = state.current
        if (current) {
            const details = [TEXT.phase(current.phase), progressText(current.progress)].filter(Boolean).join(' · ')
            return { kind: 'busy', text: TEXT.runs(current.testId, percentText(current.progress)), tooltip: details, warning: false }
        }
        const tools = toolsOf(state)
        const families = tools.map((tool) => tool.ok ? tool.family : TEXT.notOk(tool.family)).join(', ')
        const problem = problemOf(state)
        const notes = [
            ...(problem ? [problem] : []),
            ...tools.filter((tool) => !tool.ok).map((tool) => TEXT.toolError(tool.family, tool.error)),
        ]
        return { kind: 'ready', text: TEXT.ready(families), tooltip: notes.length ? notes.join('; ') : null, warning: !!problem }
    }

    /** The panel of the agent on the details page of a setup: everything that its last state says, and no button. */
    export type AgentPanel = {
        summary: AgentSummary
        /** The version of the agent and since when it runs; `null` without a state. */
        agent: { version: string; since: string } | null
        /** When the BFF received the last state. */
        receivedAt: string | null
        /** Why the agent cannot use the DB now, or why it refuses every test of this setup; `null` when all is well. */
        problem: string | null
        tools: AgentPanelTool[]
        /** The test that runs, while the agent is online. */
        current: AgentPanelCurrent | null
        last: AgentPanelLast | null
    }

    export type AgentPanelTool = {
        family: string
        /** `dummytool 0.1.0`. */
        tool: string
        ok: boolean
        error: string | null
        /** The names of its test types (`familyTestType`), with their summaries. */
        testTypes: { name: string; summary: string }[]
    }

    export type AgentPanelCurrent = {
        testId: number
        phase: EpicTestProcessingPhase
        progress: string
        /** 0 to 100, or `null` when the tool gave none. */
        percent: number | null
        since: string
    }

    export type AgentPanelLast = {
        testId: number
        resultStatus: EpicSvtTestResultStatus
        message: string
        finishedAt: string
        warning: boolean
    }

    export function agentPanelOf(setupState: EpicTestProcessingSetupState | null | undefined, known = true): AgentPanel {
        const state = setupState?.state ?? null
        const summary = agentSummaryOf(setupState, known)
        if (!state) {
            return { summary, agent: null, receivedAt: null, problem: null, tools: [], current: null, last: null }
        }
        const current = setupState?.online ? state.current : null
        return {
            summary,
            agent: state.agent ? { version: state.agent.version, since: formatTime(state.agent.startedAt) } : null,
            receivedAt: formatTime(setupState?.receivedAt),
            problem: problemOf(state),
            tools: toolsOf(state).map((tool) => ({
                family: tool.family,
                tool: [tool.tool, tool.version].filter(Boolean).join(' '),
                ok: tool.ok,
                error: tool.ok ? null : tool.error,
                testTypes: testTypesOf(tool).map((testType) => ({ name: testType.name, summary: testType.summary })),
            })),
            current: current
                ? {
                    testId: current.testId,
                    phase: current.phase,
                    progress: progressText(current.progress),
                    percent: typeof current.progress?.percent === 'number' ? current.progress.percent : null,
                    since: formatTime(current.acceptedAt),
                }
                : null,
            last: state.last
                ? {
                    testId: state.last.testId,
                    resultStatus: state.last.resultStatus,
                    message: state.last.message ?? '',
                    finishedAt: formatTime(state.last.finishedAt),
                    warning: isWarningMessage(state.last.message),
                }
                : null,
        }
    }

    /**
     * The tools of a state; none when it has no list. The BFF checks only `testSetupId`, `seq` and `sentAt` of a state and
     * passes the rest on as the agent sent it: an agent of another version of the contract must not break a page.
     */
    export function toolsOf(state: EpicTestProcessingState | null | undefined): EpicTestProcessingTool[] {
        return Array.isArray(state?.tools) ? state.tools : []
    }

    /** The test types of a tool; none when it has no list (see `toolsOf`). */
    export function testTypesOf(tool: EpicTestProcessingTool): EpicTestProcessingTool['testTypes'] {
        return Array.isArray(tool.testTypes) ? tool.testTypes : []
    }

    /**
     * The DB as the agent last read it: not reachable (with its error), or no such setup. A state without the part says
     * nothing about it (see `toolsOf`).
     */
    function problemOf(state: EpicTestProcessingState): string | null {
        if (state.db && !state.db.reachable) {
            return state.db.lastError || TEXT.dbNotRead
        }
        if (state.setup && !state.setup.found) {
            return TEXT.setupNotFound(state.testSetupId)
        }
        return null
    }

}
