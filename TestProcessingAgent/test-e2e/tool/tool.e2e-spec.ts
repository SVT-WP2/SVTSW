import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { EpicSvtTestProcessingData, EpicSvtTestResultStatus, SvtUserRole } from 'svt-ts-types'
import { SvtTestProcessingAgentKafka } from 'svt-ts-types/kafka'

import { svtTestProcessingAgentToolsOf } from '../../src/config'
import { fakeProcessingData, fakeTestSetup, fakeUser, SvtTestProcessingAgentFakeDbClient } from '../../src/modules/db/testing'
import { SvtTestProcessingAgentToolSettings } from '../../src/modules/tool'
import { SvtTestProcessingAgentE2eKafka, SvtTestProcessingAgentTestAgent } from '../utils'


/**
 * The agent with the real Dummy tool (#475): every outcome of the outcome table of D9 with the example configurations of
 * `TestTools/Dummy/examples/`, an abort, and two setups that run a sweep each at the same time, through Kafka, with the
 * fake client of the DB agent. And a third setup whose command of the tool carries `--mock` (#493: a tool of the kit
 * takes `--config` and `--mock` before the mode that the agent appends). Set `SVT_TEST_PROCESSING_AGENT_E2E_KAFKA=1`,
 * with the broker of `.env.test`.
 *
 * It needs Python 3.12 and the Dummy tool: `cd TestTools/Dummy && python -m pip install -r requirements.txt` (in a
 * virtual environment). The spec runs the program `dummytool` of the PATH (activate the environment, or put its `bin`
 * first in the PATH); `SVT_TEST_PROCESSING_AGENT_E2E_DUMMY_TOOL` names another command line, as a JSON list of words
 * (`["/path/to/venv/bin/python", "-m", "dummytool"]`). When the tool cannot be run the spec is skipped with a message;
 * when `CI` is set it fails instead, so that it never passes in CI without running.
 */
const COMMAND = process.env['SVT_TEST_PROCESSING_AGENT_E2E_DUMMY_TOOL'] ?? '["dummytool"]'
const READ = svtTestProcessingAgentToolsOf(`{"Dummy": ${COMMAND}}`)
const WORDS = 'tools' in READ ? READ.tools[0].words : []

/** `<tool> describe`, as the agent runs it: the family, or why it failed. */
function probe(): string | null {
    if (!WORDS.length) {
        return `SVT_TEST_PROCESSING_AGENT_E2E_DUMMY_TOOL is not a JSON list of words: ${COMMAND}`
    }
    const run = spawnSync(WORDS[0], [...WORDS.slice(1), 'describe'], { encoding: 'utf8', timeout: 60_000, windowsHide: true })
    if (run.error) {
        return run.error.message
    }
    if (run.status !== 0) {
        return `exit code ${String(run.status)}: ${run.stderr.trim().split(/\r?\n/).pop() ?? ''}`
    }
    try {
        const family = (JSON.parse(run.stdout) as { family?: string }).family
        return family === 'Dummy' ? null : `it reports the family ${String(family)}`
    }
    catch {
        return 'it printed no JSON'
    }
}

const withBroker = process.env['SVT_TEST_PROCESSING_AGENT_E2E_KAFKA'] === '1'
const problem = withBroker ? probe() : null
if (problem) {
    const message = `The spec of the real tool needs the Dummy tool: "${WORDS.join(' ')} describe" failed (${problem}). Install it with `
        + 'Python 3.12 (cd TestTools/Dummy && python -m pip install -r requirements.txt) and put its program on the PATH, or name '
        + 'its command line in SVT_TEST_PROCESSING_AGENT_E2E_DUMMY_TOOL.'
    if (process.env['CI']) {
        throw new Error(message)
    }
    console.warn(`The spec of the real tool is SKIPPED. ${message}`)
}
const describeWithTool = withBroker && !problem ? describe : describe.skip

const EXAMPLES = resolve(__dirname, '../../../TestTools/Dummy/examples')
const example = (name: string) => readFileSync(join(EXAMPLES, name), 'utf8')
const BASE = 1_000_000_000 + Math.floor(Math.random() * 1_000_000_000)
const SETUP_A = BASE
const SETUP_B = BASE + 1
const SETUP_MOCK = BASE + 2
const USER = '31'
const UNKNOWN = 'The state of the setup is unknown: a person must look at it'
const { StartTest, AbortTest } = SvtTestProcessingAgentKafka.MessageType

/** The waits of the agent: the defaults of the ticket, but 1 s over the grace time of an abort and shorter stops. */
const SETTINGS: SvtTestProcessingAgentToolSettings = {
    describeTimeoutMs: 30_000,
    readyTimeoutMs: 30_000,
    abortExtraMs: 1000,
    endWaitMs: 2000,
    stopWaitMs: 2000,
    termWaitMs: 5000,
    killWaitMs: 5000,
    dbRetryMs: 500,
    describeRefreshMs: 600_000,
}

function isAlive(pid: number): boolean {
    try {
        process.kill(pid, 0)
        return true
    }
    catch {
        return false
    }
}

describeWithTool('the agent with the real Dummy tool (e2e: dummytool serve, a real broker)', { timeout: 90_000 }, () => {

    let kafka: SvtTestProcessingAgentE2eKafka
    let agentA: SvtTestProcessingAgentTestAgent
    let agentB: SvtTestProcessingAgentTestAgent
    /** The agent of a third setup whose command of the tool carries `--mock`, before the mode that the agent appends. */
    let agentMock: SvtTestProcessingAgentTestAgent
    let next = BASE + 10

    function fakeDb(testSetupId: number): SvtTestProcessingAgentFakeDbClient {
        const db = new SvtTestProcessingAgentFakeDbClient()
        db.setSetup(fakeTestSetup({ id: testSetupId, name: `Dummy bench ${testSetupId}` }))
        db.setUser(fakeUser({ id: Number(USER), role: SvtUserRole.User }))
        return db
    }

    /** A new test of the setup of `agent`: the test type VoltageSweep (or another), this test configuration, the example setup. */
    function addTest(agent: SvtTestProcessingAgentTestAgent, testConfig: string, familyTestType = 'VoltageSweep'): number {
        const id = next++
        const base = fakeProcessingData()
        const data: EpicSvtTestProcessingData = {
            ...base,
            test: { ...base.test, id },
            testType: { ...base.testType, name: `Dummy ${familyTestType}`, family: 'Dummy', familyTestType },
            testTypeConfig: { ...base.testTypeConfig, configBody: testConfig },
            testSetupConfig: { ...base.testSetupConfig, setupId: agent.testSetupId, configBody: example('setup-config.json5') },
            testSetup: { ...base.testSetup, id: agent.testSetupId },
        }
        agent.db!.setTest(data)
        return id
    }

    async function startTest(agent: SvtTestProcessingAgentTestAgent, id: number): Promise<void> {
        const reply = await kafka.request(StartTest, agent.testSetupId, { testId: id }, USER)
        expect(reply).toMatchObject({ status: 'Success', data: { testId: id } })
    }

    /** Waits until the finish of the test is in the DB and the setup is free; returns the record of the test. */
    async function recorded(agent: SvtTestProcessingAgentTestAgent, id: number): Promise<EpicSvtTestProcessingData['test']> {
        await vi.waitFor(() => {
            expect(agent.state.current.last?.testId).toBe(id)
            expect(agent.state.current.current).toBeNull()
        }, { timeout: 60_000, interval: 50 })
        return agent.db!.test(id)!.test
    }

    async function runs(agent: SvtTestProcessingAgentTestAgent, minimumStep: number): Promise<number> {
        await vi.waitFor(() => expect(agent.state.current.current?.progress?.step ?? 0).toBeGreaterThanOrEqual(minimumStep), {
            timeout: 30_000,
            interval: 20,
        })
        return agent.runs.inSlot!.client!.pid!
    }

    beforeAll(async () => {
        const env = { SVT_TEST_PROCESSING_AGENT_TOOLS: JSON.stringify({ Dummy: WORDS }) }
        agentA = await SvtTestProcessingAgentTestAgent.start(SETUP_A, fakeDb(SETUP_A), env, SETTINGS)
        agentB = await SvtTestProcessingAgentTestAgent.start(SETUP_B, fakeDb(SETUP_B), env, SETTINGS)
        const mockEnv = { SVT_TEST_PROCESSING_AGENT_TOOLS: JSON.stringify({ Dummy: [...WORDS, '--mock'] }) }
        agentMock = await SvtTestProcessingAgentTestAgent.start(SETUP_MOCK, fakeDb(SETUP_MOCK), mockEnv, SETTINGS)
        kafka = await SvtTestProcessingAgentE2eKafka.connect(String(BASE))
        await kafka.waitUntilAnswered(SETUP_A)
        await kafka.waitUntilAnswered(SETUP_B)
        await kafka.waitUntilAnswered(SETUP_MOCK)
        for (const agent of [agentA, agentB, agentMock]) {
            await vi.waitFor(() => expect(agent.state.current.tools[0]?.ok).toBe(true), { timeout: 30_000, interval: 50 })
        }
    }, 120_000)

    afterAll(async () => {
        await agentA?.stop()
        await agentB?.stop()
        await agentMock?.stop()
        await kafka?.close()
    })

    it('shows the tool of the family Dummy with its two test types', () => {
        expect(agentA.state.current.tools).toEqual([{
            family: 'Dummy',
            tool: 'dummy-tool',
            version: expect.any(String) as string,
            ok: true,
            error: null,
            testTypes: [
                { name: 'SelfCheck', summary: expect.any(String) as string, abortGraceSeconds: 5 },
                { name: 'VoltageSweep', summary: expect.any(String) as string, abortGraceSeconds: 10 },
            ],
        }])
    })

    it('the sweep: SUCCESS, its message, the path of its files, and the ids in result.json', async () => {
        const id = addTest(agentA, example('test-config-voltage-sweep.json'))
        const from = Date.now()

        await startTest(agentA, id)
        const test = await recorded(agentA, id)

        const outputDir = join(agentA.resultsDir, `test-${id}`)
        expect(test).toMatchObject({
            testResultStatus: EpicSvtTestResultStatus.Success,
            resultMessage: 'VoltageSweep SUCCESS: 19 of 19 points',
            pathToResult: outputDir,
            startedAt: expect.any(String) as string,
            finishedAt: expect.any(String) as string,
        })
        const result = JSON.parse(readFileSync(join(outputDir, 'result.json'), 'utf8')) as Record<string, unknown>
        expect(result).toMatchObject({
            resultStatus: 'SUCCESS',
            finishedAt: test.finishedAt,
            dut: { name: 'CHIP-0001', entityName: 'Chip', id: 45, type: 'MOSAIX' },
            meta: { svtTestId: id, testSetupId: SETUP_A, testTypeConfigId: 8, testSetupConfigId: 3, userId: Number(USER) },
            files: ['instruments.log', 'result.json', 'sweep.csv'],
        })
        const progress = kafka.eventsOf(SETUP_A, from).map(({ value }) => value.data.state.current?.progress).filter((each) => each)
        expect(progress.at(-1)).toMatchObject({ step: 19, totalSteps: 19, percent: 100, message: '100 V' })
    })

    it('SelfCheck: SUCCESS', async () => {
        const id = addTest(agentA, example('test-config-self-check.json'), 'SelfCheck')

        await startTest(agentA, id)

        expect(await recorded(agentA, id)).toMatchObject({ testResultStatus: 'SUCCESS', resultMessage: 'SelfCheck SUCCESS: Both '
            + 'instruments answer' })
    })

    it('the failing sweep: FAILURE', async () => {
        const id = addTest(agentA, example('test-config-voltage-sweep-fails.json'))

        await startTest(agentA, id)

        expect(await recorded(agentA, id)).toMatchObject({
            testResultStatus: 'FAILURE',
            resultMessage: 'VoltageSweep FAILURE: Simulated: the device failed at step 7',
        })
    })

    it('the breaking sweep: ERROR through an exception, in a Success reply', async () => {
        const id = addTest(agentA, example('test-config-voltage-sweep-breaks.json'))

        await startTest(agentA, id)

        expect(await recorded(agentA, id)).toMatchObject({
            testResultStatus: 'ERROR',
            resultMessage: 'VoltageSweep ERROR: Simulated: the voltmeter at 192.0.2.20 does not answer',
        })
    })

    it('the partial sweep: PARTIAL_SUCCESS', async () => {
        const id = addTest(agentA, example('test-config-voltage-sweep-partial.json'))

        await startTest(agentA, id)

        expect(await recorded(agentA, id)).toMatchObject({ testResultStatus: 'PARTIAL_SUCCESS', resultMessage: 'VoltageSweep '
            + 'PARTIAL_SUCCESS: 17 of 19 points' })
    })

    it('the refused sweep: an Error reply, ERROR with its code and message; nothing ran', async () => {
        const id = addTest(agentA, example('test-config-voltage-sweep-refused.json'))

        await startTest(agentA, id)

        expect(await recorded(agentA, id)).toMatchObject({
            testResultStatus: 'ERROR',
            resultMessage: '400: testConfig: stopVoltage (500 V) is above the limit of the power supply, setupConfig: '
                + 'powerSupply.maxVoltage (120 V)',
        })
        expect(existsSync(join(agentA.resultsDir, `test-${id}`, 'result.json'))).toBe(false)
    })

    it('the crashing sweep: no reply at all, ERROR and the state of the setup unknown', async () => {
        const id = addTest(agentA, example('test-config-voltage-sweep-crashes.json'))

        await startTest(agentA, id)

        expect(await recorded(agentA, id)).toMatchObject({
            testResultStatus: 'ERROR',
            resultMessage: `The tool of family Dummy ended during test ${id} without a reply (exit code 3). ${UNKNOWN}`,
        })
    })

    it('the hanging sweep: no reply after the abort, the tool is ended after its grace time, ERROR', async () => {
        const id = addTest(agentA, example('test-config-voltage-sweep-hangs.json'))
        await startTest(agentA, id)
        const pid = await runs(agentA, 1)
        // hangAtStep 3: step 3 starts 0.4 s after step 1 (a settle time of 0.2 s each). The tool sends at most one progress
        // event per 0.5 s, so step 1 is the last one that comes.
        await new Promise((done) => setTimeout(done, 1000))

        const reply = await kafka.request(AbortTest, SETUP_A, { testId: id }, USER)
        expect(reply).toMatchObject({ status: 'Success', data: { testId: id, phase: 'aborting' } })

        expect(await recorded(agentA, id)).toMatchObject({
            testResultStatus: 'ERROR',
            resultMessage: `Test ${id} did not stop within 11 s after the abort and its tool was ended. ${UNKNOWN}`,
        })
        expect(isAlive(pid)).toBe(false)
    })

    it('an abort of a running sweep: CANCELLED, and the tool ends', async () => {
        const id = addTest(agentA, example('test-config-voltage-sweep.json'))
        await startTest(agentA, id)
        const pid = await runs(agentA, 3)

        const reply = await kafka.request(AbortTest, SETUP_A, { testId: id }, USER)

        expect(reply).toMatchObject({ status: 'Success', data: { testId: id, phase: 'aborting' } })
        expect(await recorded(agentA, id)).toMatchObject({
            testResultStatus: 'CANCELLED',
            resultMessage: expect.stringMatching(/^VoltageSweep CANCELLED: after step \d+ of 19$/) as string,
        })
        expect(readFileSync(join(agentA.resultsDir, `test-${id}`, 'instruments.log'), 'utf8')).toMatch(/OUTPUT OFF\n$/)
        await vi.waitFor(() => expect(isAlive(pid)).toBe(false), { timeout: 5000, interval: 50 })
    })

    it('a tool whose command carries --mock (before the mode that the agent appends): ok, and a sweep SUCCESS', async () => {
        expect(agentMock.state.current.tools).toMatchObject([{ family: 'Dummy', tool: 'dummy-tool', ok: true, error: null }])
        const id = addTest(agentMock, example('test-config-voltage-sweep.json'))

        await startTest(agentMock, id)

        expect(await recorded(agentMock, id)).toMatchObject({
            testResultStatus: EpicSvtTestResultStatus.Success,
            resultMessage: 'VoltageSweep SUCCESS: 19 of 19 points',
        })
    })

    it('two instances for two setups run a sweep each at the same time', async () => {
        const idA = addTest(agentA, example('test-config-voltage-sweep.json'))
        const idB = addTest(agentB, example('test-config-voltage-sweep.json'))

        await Promise.all([startTest(agentA, idA), startTest(agentB, idB)])
        await runs(agentA, 2)
        await runs(agentB, 2)
        expect([agentA.state.current.current?.phase, agentB.state.current.current?.phase]).toEqual(['running', 'running'])
        const [testA, testB] = await Promise.all([recorded(agentA, idA), recorded(agentB, idB)])

        expect([testA.testResultStatus, testB.testResultStatus]).toEqual(['SUCCESS', 'SUCCESS'])
        expect(testA.pathToResult).toBe(join(agentA.resultsDir, `test-${idA}`))
        expect(testB.pathToResult).toBe(join(agentB.resultsDir, `test-${idB}`))
        expect(Date.parse(testB.startedAt!)).toBeLessThan(Date.parse(testA.finishedAt!))
        expect(Date.parse(testA.startedAt!)).toBeLessThan(Date.parse(testB.finishedAt!))
    })

})
