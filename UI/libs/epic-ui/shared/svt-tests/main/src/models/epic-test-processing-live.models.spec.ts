import { EpicTestProcessingMock } from 'epic-ui/api/__mock__'
import {
    EpicSvtTestResultStatus,
    EpicTestProcessingPhase,
    EpicTestProcessingSetupState,
    EpicTestProcessingState,
} from 'svt-ts-types'

import { EpicTestProcessingLive } from './epic-test-processing-live.models'

import Live = EpicTestProcessingLive
import Mock = EpicTestProcessingMock


const RUN = '2026-12-12T08:00:00.000Z'

/** The state of a setup as the BFF gives it: online, received at the time of `seq`. */
function setupState(
    testSetupId: number,
    seq: number,
    change: Partial<EpicTestProcessingState> = {},
    online = true,
): EpicTestProcessingSetupState {
    const sentAt = new Date(Date.parse(RUN) + seq * 5000).toISOString()
    return { testSetupId, online, receivedAt: sentAt, state: Mock.newState(testSetupId, { seq, sentAt, ...change }, RUN) }
}

function statesOf(...items: EpicTestProcessingSetupState[]): Live.States {
    return new Map(items.map((item) => [item.testSetupId, item]))
}

describe('EpicTestProcessingLive', () => {

    describe('the map of the states', () => {

        it('takes a newer state, and drops an older one of the same run of the agent (the same map)', () => {
            const states = statesOf(setupState(1, 5))

            const newer = Live.withSetupState(states, setupState(1, 6))
            expect(newer.get(1)?.state?.seq).toBe(6)

            const older = Live.withSetupState(newer, setupState(1, 4))
            expect(older).toBe(newer)
        })

        it('drops the same seq sent earlier, and takes a state of a new run of the agent whatever its seq', () => {
            const kept = setupState(1, 5)
            const earlier = { ...kept, state: { ...kept.state!, sentAt: '2026-12-12T07:00:00.000Z' } }
            expect(Live.withSetupState(statesOf(kept), earlier).get(1)).toBe(kept)

            const restarted = { ...setupState(1, 1), state: Mock.newState(1, { seq: 1 }, '2026-12-12T09:00:00.000Z') }
            expect(Live.withSetupState(statesOf(kept), restarted).get(1)).toBe(restarted)
        })

        it('takes the same state when the setup goes offline (`online: false` with its last state)', () => {
            const online = setupState(1, 5)
            const offline = { ...online, online: false }

            expect(Live.withSetupState(statesOf(online), offline).get(1)?.online).toBe(false)
        })

        it('takes the list of the BFF, and makes offline a setup that the BFF does not know any more', () => {
            const states = statesOf(setupState(1, 5), setupState(2, 5), setupState(3, 5, {}, false))

            const next = Live.withSetups(states, [setupState(2, 6)])

            expect(Live.setupsOf(next).map((item) => [item.testSetupId, item.online, item.state?.seq]))
                .toEqual([[1, false, 5], [2, true, 6], [3, false, 5]])
        })

        it('keeps a setup offline against the same document said online, received at the same time: an answer made earlier', () => {
            const online = setupState(1, 5)
            const offline = statesOf({ ...online, online: false })

            expect(Live.withSetupState(offline, online)).toBe(offline)
            // a new document, or the same one received again later, is online again
            expect(Live.withSetupState(offline, setupState(1, 6)).get(1)?.online).toBe(true)
            const receivedAgain = { ...online, receivedAt: '2026-12-12T09:00:00.000Z' }
            expect(Live.withSetupState(offline, receivedAgain).get(1)?.online).toBe(true)
        })

        it('leaves the setups of `fresher` as the stream gave them: the list of the BFF is older for them', () => {
            const quiet = { ...setupState(1, 5), online: false }
            const states = statesOf(quiet, setupState(2, 5))

            const next = Live.withSetups(states, [setupState(1, 5)], new Set([1, 2]))

            expect(Live.setupsOf(next).map((item) => [item.testSetupId, item.online])).toEqual([[1, false], [2, true]])
        })

        it('lists the setups sorted by the setup id', () => {
            const states = statesOf(setupState(7, 1), setupState(2, 1), setupState(4, 1))
            expect(Live.setupsOf(states).map((item) => item.testSetupId)).toEqual([2, 4, 7])
        })

    })

    describe('runningByTestId and lastByTestId', () => {

        it('gives the test of each online current with its phase and progress, on two setups', () => {
            const states = statesOf(
                setupState(1, 5, { current: Mock.newCurrent(11) }),
                setupState(2, 5, { current: Mock.newCurrent(12, { phase: EpicTestProcessingPhase.Aborting }) }),
                setupState(3, 5),
            )

            const running = Live.runningByTestId(states)

            expect([...running.keys()]).toEqual([11, 12])
            expect(running.get(11)).toMatchObject({ testSetupId: 1, phase: EpicTestProcessingPhase.Running, progress: { percent: 30 } })
            expect(running.get(12)).toMatchObject({ testSetupId: 2, phase: EpicTestProcessingPhase.Aborting })
        })

        it('leaves out the current of an offline setup: its agent does not run it now', () => {
            const states = statesOf(setupState(1, 5, { current: Mock.newCurrent(11) }, false))
            expect(Live.runningByTestId(states).size).toBe(0)
        })

        it('keeps the state received last when two setups name one test', () => {
            const states = statesOf(
                setupState(1, 9, { current: Mock.newCurrent(11, { phase: EpicTestProcessingPhase.Recording }) }),
                setupState(2, 5, { current: Mock.newCurrent(11) }),
            )
            expect(Live.runningByTestId(states).get(11)?.testSetupId).toBe(1)
        })

        it('gives the test of each last, also of an offline setup; the later finish when two name one test', () => {
            const states = statesOf(
                setupState(1, 5, { last: Mock.newLast(11) }, false),
                setupState(2, 5, { last: Mock.newLast(12, { finishedAt: '2026-12-12T08:01:00.000Z' }) }),
                setupState(3, 5, { last: Mock.newLast(12, { finishedAt: '2026-12-12T08:02:00.000Z' }) }),
            )

            const last = Live.lastByTestId(states)

            expect(last.get(11)).toMatchObject({ testSetupId: 1, resultStatus: EpicSvtTestResultStatus.Success })
            expect(last.get(12)?.testSetupId).toBe(3)
        })

    })

    describe('changedTestIds', () => {

        const free = setupState(1, 5)
        const starting = setupState(1, 6, { current: Mock.newCurrent(11, { phase: EpicTestProcessingPhase.Starting, progress: null }) })
        const running = setupState(1, 7, { current: Mock.newCurrent(11) })
        const moreProgress = setupState(1, 8, {
            current: Mock.newCurrent(11, { progress: { step: 4, totalSteps: 10, percent: 40, message: '40 V', at: RUN } }),
        })
        const ended = setupState(1, 9, { last: Mock.newLast(11) })
        const heartbeat = setupState(1, 10, { last: Mock.newLast(11) })

        it('gives a test when it appears in a current, when its phase changes, and when it leaves current for last', () => {
            expect(Live.changedTestIds(statesOf(free), statesOf(starting))).toEqual([11])
            expect(Live.changedTestIds(statesOf(starting), statesOf(running))).toEqual([11])
            expect(Live.changedTestIds(statesOf(running), statesOf(ended))).toEqual([11])
        })

        it('gives nothing for a new progress in the same phase, nor for the same last again', () => {
            expect(Live.changedTestIds(statesOf(running), statesOf(moreProgress))).toEqual([])
            expect(Live.changedTestIds(statesOf(ended), statesOf(heartbeat))).toEqual([])
        })

        it('gives a test that appears in a last without a current before (the end came while the stream was down)', () => {
            expect(Live.changedTestIds(statesOf(free), statesOf(ended))).toEqual([11])
        })

        it('gives both tests when one test ends and the next starts between two states', () => {
            const next = setupState(1, 9, { last: Mock.newLast(11), current: Mock.newCurrent(12) })
            expect(Live.changedTestIds(statesOf(running), statesOf(next)).sort()).toEqual([11, 12])
        })

        it('gives nothing for the first state of a setup: the list was read just now', () => {
            expect(Live.changedTestIds(new Map(), statesOf(running))).toEqual([])
        })

    })

    describe('the texts', () => {

        it('says the progress in words, and the percent', () => {
            expect(Live.progressText({ step: 7, totalSteps: 19, percent: 36.8, message: '40 V', at: RUN })).toBe('step 7 of 19: 40 V')
            expect(Live.progressText({ step: 3, totalSteps: null, percent: null, message: null, at: RUN })).toBe('step 3')
            expect(Live.progressText({ step: null, totalSteps: null, percent: null, message: 'warming up', at: RUN })).toBe('warming up')
            expect(Live.progressText(null)).toBe('')
            expect(Live.percentText({ step: 7, totalSteps: 19, percent: 36.8, message: null, at: RUN })).toBe('37 %')
            expect(Live.percentText({ step: 7, totalSteps: 19, percent: null, message: null, at: RUN })).toBeNull()
        })

        it('words an answered abort by the phase that the page showed before (SHOULD 2 of the review)', () => {
            const result = (phase: EpicTestProcessingPhase) => ({ testId: 12, testSetupId: 2, phase })

            expect(Live.abortedText(result(EpicTestProcessingPhase.Aborting), EpicTestProcessingPhase.Running))
                .toBe('Test 12 is aborting on test setup 2')
            expect(Live.abortedText(result(EpicTestProcessingPhase.Recording), EpicTestProcessingPhase.Starting))
                .toBe('Test 12 is cancelled on test setup 2')
            // the test had ended on its own (nothing more to do): its outcome may be SUCCESS or ERROR
            expect(Live.abortedText(result(EpicTestProcessingPhase.Recording), EpicTestProcessingPhase.Recording))
                .toBe('Test 12 has ended on test setup 2: its outcome is being recorded')
            expect(Live.abortedText(result(EpicTestProcessingPhase.Recording), null))
                .toBe('Test 12 has ended on test setup 2: its outcome is being recorded')
        })

        it('marks a message that asks a person to look at the setup', () => {
            expect(Live.isWarningMessage(`The agent stopped during test 3. ${Live.UNKNOWN_SETUP_STATE_TEXT}`)).toBe(true)
            expect(Live.isWarningMessage('VoltageSweep SUCCESS: 19 of 19 points')).toBe(false)
            expect(Live.isWarningMessage(null)).toBe(false)
        })

    })

    describe('agentSummaryOf: the column "Agent" of the setups page', () => {

        it('says "No agent" for a setup with no state', () => {
            expect(Live.agentSummaryOf(undefined)).toMatchObject({ kind: 'none', text: 'No agent' })
            expect(Live.agentSummaryOf({ testSetupId: 4, online: false, receivedAt: null, state: null }))
                .toMatchObject({ kind: 'none', text: 'No agent' })
        })

        it('says "Offline since <time>" for a state seen and now silent', () => {
            const summary = Live.agentSummaryOf({ ...setupState(1, 5), online: false, receivedAt: '2026-12-12T08:00:25.000Z' })
            expect(summary).toMatchObject({ kind: 'offline', text: 'Offline since 12.12.26 - 08:00:25' })
        })

        it('says "Ready" with the families of the tools; a tool that cannot run tests has its error as the tooltip', () => {
            expect(Live.agentSummaryOf(setupState(1, 5))).toEqual({ kind: 'ready', text: 'Ready: Dummy', tooltip: null, warning: false })

            const broken = { ...Mock.DUMMY_TOOL, family: 'Other', ok: false, error: 'The tool does not start: no Python' }
            const summary = Live.agentSummaryOf(setupState(1, 5, { tools: [Mock.DUMMY_TOOL, broken] }))
            expect(summary).toEqual({
                kind: 'ready',
                text: 'Ready: Dummy, Other (cannot run tests)',
                tooltip: 'Other: The tool does not start: no Python',
                warning: false,
            })
            expect(Live.agentSummaryOf(setupState(1, 5, { tools: [] })).text).toBe('Ready: no tool')
        })

        it('says "Runs test <n>" with the percent, and the phase and progress as the tooltip', () => {
            expect(Live.agentSummaryOf(setupState(1, 5, { current: Mock.newCurrent(11) }))).toEqual({
                kind: 'busy',
                text: 'Runs test 11 (30 %)',
                tooltip: 'phase running · step 3 of 10: 30 V',
                warning: false,
            })
            const starting = Mock.newCurrent(11, { phase: EpicTestProcessingPhase.Starting, progress: null })
            expect(Live.agentSummaryOf(setupState(1, 5, { current: starting }))).toEqual({
                kind: 'busy',
                text: 'Runs test 11',
                tooltip: 'phase starting',
                warning: false,
            })
        })

        it('says "…" for a setup without a state while the page does not know the states yet (NIT 5 of the review)', () => {
            expect(Live.agentSummaryOf(undefined, false)).toEqual({
                kind: 'unknown',
                text: '…',
                tooltip: 'The state of the agents is being read',
                warning: false,
            })
            expect(Live.agentSummaryOf(setupState(1, 5), false).text).toBe('Ready: Dummy')
            expect(Live.agentSummaryOf(undefined, true).text).toBe('No agent')
        })

        it('keeps "Ready" of an agent that refuses every test as a warning, with the problem first in the tooltip (NIT 6)', () => {
            const broken = { ...Mock.DUMMY_TOOL, family: 'Other', ok: false, error: 'no Python' }
            const unreachable = setupState(1, 5, {
                tools: [Mock.DUMMY_TOOL, broken],
                db: { reachable: false, checkedAt: RUN, lastError: 'The DB agent does not answer' },
            })
            expect(Live.agentSummaryOf(unreachable)).toEqual({
                kind: 'ready',
                text: 'Ready: Dummy, Other (cannot run tests)',
                tooltip: 'The DB agent does not answer; Other: no Python',
                warning: true,
            })

            const notFound = setupState(1, 5, { setup: { found: false, name: null, generalLocation: null, readAt: RUN } })
            expect(Live.agentSummaryOf(notFound)).toMatchObject({
                tooltip: 'The DB has no test setup 1: the agent refuses every test',
                warning: true,
            })
        })

    })

    describe('agentPanelOf: the panel of the details page of a setup', () => {

        it('shows the agent, its tools, the test in flight and the last test', () => {
            const last = Mock.newLast(10, {
                resultStatus: EpicSvtTestResultStatus.Error,
                message: `The agent stopped during test 10. ${Live.UNKNOWN_SETUP_STATE_TEXT}`,
            })
            const panel = Live.agentPanelOf(setupState(1, 5, { current: Mock.newCurrent(11), last }))

            expect(panel.summary.kind).toBe('busy')
            expect(panel.agent).toEqual({ version: '0.1.0', since: '12.12.26 - 08:00:00' })
            expect(panel.problem).toBeNull()
            expect(panel.tools).toEqual([{
                family: 'Dummy',
                tool: 'dummytool 0.1.0',
                ok: true,
                error: null,
                testTypes: [
                    { name: 'SelfCheck', summary: 'Ask each instrument of the setup whether it answers' },
                    { name: 'VoltageSweep', summary: 'Raise a voltage in steps and record the current at each point' },
                ],
            }])
            expect(panel.current).toEqual({
                testId: 11,
                phase: EpicTestProcessingPhase.Running,
                progress: 'step 3 of 10: 30 V',
                percent: 30,
                since: '12.12.26 - 08:00:00',
            })
            expect(panel.last).toMatchObject({ testId: 10, resultStatus: EpicSvtTestResultStatus.Error, warning: true })
        })

        it('shows no test in flight for an offline setup, and why the agent refuses every test', () => {
            const state = setupState(1, 5, {
                current: Mock.newCurrent(11),
                db: { reachable: false, checkedAt: RUN, lastError: 'The DB agent does not answer' },
            }, false)

            const panel = Live.agentPanelOf(state)

            expect(panel.current).toBeNull()
            expect(panel.problem).toBe('The DB agent does not answer')
            expect(Live.agentPanelOf(setupState(1, 5, { setup: { found: false, name: null, generalLocation: null, readAt: RUN } })).problem)
                .toBe('The DB has no test setup 1: the agent refuses every test')
        })

        it('shows a state that lacks parts (an agent of another version of the contract) without them, and does not throw', () => {
            const partial = setupState(1, 5)
            const state = { ...partial.state!, agent: undefined, db: undefined, setup: undefined, tools: undefined }
            const lacking = { ...partial, state: state as unknown as EpicTestProcessingState }

            const panel = Live.agentPanelOf(lacking)

            expect(panel.agent).toBeNull()
            expect(panel.problem).toBeNull()
            expect(panel.tools).toEqual([])
            expect(Live.agentSummaryOf(lacking)).toEqual({ kind: 'ready', text: 'Ready: no tool', tooltip: null, warning: false })

            const tool = { ...Mock.newState(1, {}, RUN).tools[0], testTypes: undefined }
            const withTool = { ...partial, state: { ...partial.state!, tools: [tool] } as unknown as EpicTestProcessingState }
            expect(Live.agentPanelOf(withTool).tools[0].testTypes).toEqual([])
        })

        it('shows "No agent" and nothing else for a setup with no state', () => {
            expect(Live.agentPanelOf(null, false).summary.text).toBe('…')
            expect(Live.agentPanelOf(null)).toEqual({
                summary: { kind: 'none', text: 'No agent', tooltip: Live.TEXT.noAgentTooltip, warning: false },
                agent: null,
                receivedAt: null,
                problem: null,
                tools: [],
                current: null,
                last: null,
            })
        })

    })

})
