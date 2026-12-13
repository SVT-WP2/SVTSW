import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { EpicSvtTestProcessingData, SvtUserRole } from 'svt-ts-types'
import { EpicKafkaReplyStatus, SvtTestProcessingAgentKafka } from 'svt-ts-types/kafka'

import { dbReply, fakeProcessingData, fakeTestSetup, fakeUser, SvtTestProcessingAgentFakeDbClient } from '../../src/modules/db/testing'
import { SvtTestProcessingAgentToolSettings } from '../../src/modules/tool'
import { SvtTestProcessingAgentE2eKafka, SvtTestProcessingAgentTestAgent } from '../utils'


/**
 * The run of a test seen from Kafka (#475), with the fake test tool (`test/fake-test-tool/`) and the fake client of the DB
 * agent: `StartTest`, the state events of the run, the writes of the start and the finish, `AbortTest`, and a second
 * `StartTest` while a test runs. Set `SVT_TEST_PROCESSING_AGENT_E2E_KAFKA=1`, with the broker of `.env.test`. Every reply
 * and every state event is checked against the contract.
 */
const describeWithBroker = process.env.SVT_TEST_PROCESSING_AGENT_E2E_KAFKA === '1' ? describe : describe.skip

const FAKE = resolve(__dirname, '../../test/fake-test-tool/fake-test-tool.mjs')
const BASE = 1_000_000_000 + Math.floor(Math.random() * 1_000_000_000)
const SETUP = BASE
const USER = '21'
const { StartTest, AbortTest } = SvtTestProcessingAgentKafka.MessageType

const SETTINGS: SvtTestProcessingAgentToolSettings = {
    describeTimeoutMs: 10_000,
    readyTimeoutMs: 10_000,
    abortExtraMs: 500,
    endWaitMs: 500,
    stopWaitMs: 2000,
    termWaitMs: 2000,
    killWaitMs: 5000,
    dbRetryMs: 300,
    describeRefreshMs: 600_000,
}

describeWithBroker('the run of a test (e2e: the fake test tool, a real broker)', () => {

    let kafka: SvtTestProcessingAgentE2eKafka
    let agent: SvtTestProcessingAgentTestAgent
    let db: SvtTestProcessingAgentFakeDbClient

    /** Test `id` of this setup, with this test configuration (the fake reads it). */
    function addTest(id: number, config: Record<string, unknown>): void {
        const base = fakeProcessingData()
        const data: EpicSvtTestProcessingData = {
            ...base,
            test: { ...base.test, id },
            testTypeConfig: { ...base.testTypeConfig, configBody: JSON.stringify(config) },
            testSetupConfig: { ...base.testSetupConfig, setupId: SETUP },
            testSetup: { ...base.testSetup, id: SETUP },
        }
        db.setTest(data)
    }

    async function lastIs(testId: number): Promise<void> {
        await vi.waitFor(() => expect(kafka.eventsOf(SETUP).at(-1)?.value.data.state.last?.testId).toBe(testId), {
            timeout: 30_000,
            interval: 50,
        })
    }

    beforeAll(async () => {
        db = new SvtTestProcessingAgentFakeDbClient()
        db.setSetup(fakeTestSetup({ id: SETUP, name: 'Fake bench' }))
        db.setUser(fakeUser({ id: Number(USER), role: SvtUserRole.User }))
        // The finish takes a moment, as the DB agent does: the phase recording is seen.
        db.answer('UpdateSvtTestFinish', async (request) => {
            await new Promise((done) => setTimeout(done, 300))
            const id = request.data['id'] as number
            const update = request.data['update'] as Record<string, unknown>
            const data = db.test(id)
            if (data) {
                db.setTest({ ...data, test: { ...data.test, ...update, testResultStatus: update['testResultStatus'] as never } })
            }
            return dbReply('UpdateSvtTestFinishReply', EpicKafkaReplyStatus.Success, { entity: { id } })
        })
        agent = await SvtTestProcessingAgentTestAgent.start(SETUP, db, {
            SVT_TEST_PROCESSING_AGENT_TOOLS: JSON.stringify({ Fake: [process.execPath, FAKE, '--grace=0.5'] }),
        }, SETTINGS)
        kafka = await SvtTestProcessingAgentE2eKafka.connect(String(BASE))
        await kafka.waitUntilAnswered(SETUP)
        await vi.waitFor(() => expect(agent.state.current.tools[0]?.ok).toBe(true), { timeout: 15_000, interval: 50 })
    }, 120_000)

    afterAll(async () => {
        await agent?.stop()
        await kafka?.close()
    })

    it('runs a whole test: the reply, the events of each phase and then last, the writes in their order', async () => {
        const id = BASE + 1
        addTest(id, { steps: 4, stepMs: 250, message: 'four steps' })
        const from = Date.now()

        const reply = await kafka.request(StartTest, SETUP, { testId: id }, USER)

        expect(reply).toEqual({
            type: 'StartTestReply',
            status: 'Success',
            data: { testId: id, acceptedAt: expect.any(String) as string },
            error: { code: 0, message: '' },
        })
        const { acceptedAt } = reply.data as SvtTestProcessingAgentKafka.StartTestReplyMessageData
        await lastIs(id)

        const events = kafka.eventsOf(SETUP, from).map(({ value }) => value.data.state)
        const phases = events.map(({ current }) => current?.phase ?? null)
            .filter((phase, index, all) => index === 0 || phase !== all[index - 1])
        expect(phases).toEqual(['starting', 'running', 'recording', null])
        const running = events.filter(({ current }) => current?.phase === 'running' && current.progress !== null)
        expect(running.length).toBeGreaterThanOrEqual(2)
        expect(running.at(-1)?.current).toEqual({
            testId: id,
            userId: Number(USER),
            family: 'Fake',
            testType: 'Run',
            phase: 'running',
            acceptedAt,
            progress: {
                step: expect.any(Number) as number,
                totalSteps: 4,
                percent: expect.any(Number) as number,
                message: expect.stringMatching(/^step \d$/) as string,
                at: expect.any(String) as string,
            },
        })
        // last only once the finish is in the DB: never while the test is in recording.
        expect(events.filter(({ current, last }) => current !== null && last?.testId === id)).toEqual([])
        expect(events.at(-1)?.last).toEqual({
            testId: id,
            resultStatus: 'SUCCESS',
            message: 'Run SUCCESS: four steps',
            finishedAt: expect.any(String) as string,
        })
        const outputDir = join(agent.resultsDir, `test-${id}`)
        expect(db.writes.filter(([, data]) => data['id'] === id)).toEqual([
            ['UpdateSvtTestStart', { id, update: { startedAt: acceptedAt } }],
            ['UpdateSvtTestFinish', {
                id,
                update: {
                    finishedAt: expect.any(String) as string,
                    pathToResult: outputDir,
                    testResultStatus: 'SUCCESS',
                    resultMessage: 'Run SUCCESS: four steps',
                },
            }],
        ])
        expect(existsSync(join(outputDir, 'result.json'))).toBe(true)
        expect(existsSync(join(agent.resultsDir, 'current.json'))).toBe(false)
        const state = await kafka.request('GetState', SETUP)
        expect((state.data as SvtTestProcessingAgentKafka.GetStateReplyMessageData).state).toMatchObject({
            tools: [{ family: 'Fake', ok: true, testTypes: [{ name: 'Other' }, { name: 'Run' }] }],
            current: null,
            last: { testId: id, resultStatus: 'SUCCESS' },
        })
    })

    it('aborts a running test: the reply says aborting, and the test ends CANCELLED', async () => {
        const id = BASE + 2
        addTest(id, { steps: 200, stepMs: 50 })
        const from = Date.now()
        await kafka.request(StartTest, SETUP, { testId: id }, USER)
        await vi.waitFor(() => expect(kafka.eventsOf(SETUP, from).at(-1)?.value.data.state.current?.phase).toBe('running'), {
            timeout: 15_000,
            interval: 20,
        })

        const reply = await kafka.request(AbortTest, SETUP, { testId: id }, USER)

        expect(reply).toEqual({
            type: 'AbortTestReply',
            status: 'Success',
            data: { testId: id, phase: 'aborting' },
            error: { code: 0, message: '' },
        })
        await lastIs(id)
        expect(kafka.eventsOf(SETUP, from).map(({ value }) => value.data.state.current?.phase)).toContain('aborting')
        expect(db.test(id)?.test).toMatchObject({
            testResultStatus: 'CANCELLED',
            resultMessage: expect.stringMatching(/^Run CANCELLED: after step \d+ of 200$/) as string,
        })
    })

    it('refuses a second StartTest while a test runs (423), an AbortTest of another test (409), no user (401)', async () => {
        const id = BASE + 3
        addTest(id, { steps: 200, stepMs: 50 })
        addTest(BASE + 4, {})
        await kafka.request(StartTest, SETUP, { testId: id }, USER)

        expect(await kafka.request(StartTest, SETUP, { testId: BASE + 4 }, USER)).toEqual({
            type: 'StartTestReply',
            status: 'Locked',
            data: null,
            error: { code: 423, message: `Test setup ${SETUP} runs test ${id}: wait until it has ended, or abort it` },
        })
        expect(await kafka.request(AbortTest, SETUP, { testId: BASE + 4 }, USER)).toMatchObject({
            status: 'Conflict',
            error: {
                code: 409,
                message: `Test ${BASE + 4} does not run on test setup ${SETUP}: it has ended, or it was never started here. `
                    + 'See the state of the setup',
            },
        })
        expect(await kafka.request(StartTest, SETUP, { testId: BASE + 4 })).toMatchObject({
            status: 'Unauthorized',
            error: { code: 401, message: 'StartTest needs a user: send the header svt_userId' },
        })
        expect(db.test(BASE + 4)?.test.startedAt).toBeNull()
        await kafka.request(AbortTest, SETUP, { testId: id }, USER)
        await lastIs(id)
    })

})
