// @vitest-environment node
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    statSync,
    symlinkSync,
    utimesSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { EpicSvtTestProcessingData, EpicTestProcessingCurrentTest, EpicTestProcessingPhase } from 'svt-ts-types'
import { EpicKafkaReplyStatus } from 'svt-ts-types/kafka'

import { SvtTestProcessingAgentConfig, SvtTestProcessingAgentToolLogLevel } from '../../config'
import { shapeOfState } from '../contract'
import { SVT_TEST_PROCESSING_AGENT_DB_NOT_READY } from '../db'
import { dbReply, fakeProcessingData, fakeTestSetup, SvtTestProcessingAgentFakeDbClient } from '../db/testing'
import { SvtTestProcessingAgentRequestError } from '../dispatch'
import { SvtTestProcessingAgentInstanceService } from '../kafka'
import { SvtTestProcessingAgentStateService } from '../state'
import { SvtTestProcessingAgentToolClient, SvtTestProcessingAgentToolSettings } from '../tool'
import { SvtTestProcessingAgentTools } from '../tools'

import { SvtTestProcessingAgentRuns } from './svt-test-processing-agent-runs.service'


const FAKE = resolve(__dirname, '../../../test/fake-test-tool/fake-test-tool.mjs')
const SETUP = 7
const TEST = 123
const USER = 12
const START = 'UpdateSvtTestStart'
const FINISH = 'UpdateSvtTestFinish'
const UNKNOWN = 'The state of the setup is unknown: a person must look at it'
const BUSY = { status: 'Locked', message: `Test setup ${SETUP} runs test ${TEST}: wait until it has ended, or abort it` }
const STOPPING = { status: 'Unavailable', message: `The agent of test setup ${SETUP} is stopping: send the test again when it runs` }

/** Short waits: the fake tool answers at once. The grace of its test types is 0.2 s (`--grace=0.2`): an abort has 0.5 s. */
const SETTINGS: SvtTestProcessingAgentToolSettings = {
    describeTimeoutMs: 5000,
    readyTimeoutMs: 2000,
    abortExtraMs: 300,
    endWaitMs: 300,
    stopWaitMs: 800,
    termWaitMs: 800,
    killWaitMs: 2000,
    dbRetryMs: 100,
    describeRefreshMs: 600_000,
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

function isAlive(pid: number): boolean {
    try {
        process.kill(pid, 0)
        return true
    }
    catch {
        return false
    }
}

type StartResult = { data: { testId: number; acceptedAt: string } } | { status: string; message: string }

describe('SvtTestProcessingAgentRuns', () => {

    let resultsDir: string
    let state: SvtTestProcessingAgentStateService
    let db: SvtTestProcessingAgentFakeDbClient
    let instance: SvtTestProcessingAgentInstanceService
    let tools: SvtTestProcessingAgentTools
    let runs: SvtTestProcessingAgentRuns
    /** `current` of every change of the state, and the phases in their order (one per change of the phase). */
    let currents: (EpicTestProcessingCurrentTest | null)[]
    let log: string[]
    const made: {
        runs: SvtTestProcessingAgentRuns
        tools: SvtTestProcessingAgentTools
        instance: SvtTestProcessingAgentInstanceService
    }[] = []

    /** The words of the fake tool with its options. */
    const fake = (...options: string[]) => [process.execPath, FAKE, '--grace=0.2', ...options]

    /**
     * Makes the service as the app does: the state, the fake DB with setup 7, the user and test 123 of `Fake`/`Run`, the
     * instance (active unless said otherwise), the tools (asked once), and the record of the setup in the state.
     */
    async function make(options: {
        tools?: Record<string, string[]>
        active?: boolean
        setupRead?: boolean
        settings?: Partial<SvtTestProcessingAgentToolSettings>
        keepDb?: boolean
    } = {}): Promise<void> {
        const settings = { ...SETTINGS, ...options.settings }
        const toolsConfig = Object.entries(options.tools ?? { Fake: fake() })
            .map(([family, words]) => ({ family, words }))
            .sort((a, b) => a.family < b.family ? -1 : 1)
        const config = new ConfigService<SvtTestProcessingAgentConfig, true>({
            testSetupId: SETUP,
            version: '0.1.0-test',
            resultsDir,
            toolLogLevel: SvtTestProcessingAgentToolLogLevel.INFO,
            tools: toolsConfig,
        })
        state = new SvtTestProcessingAgentStateService(config)
        currents = []
        state.onChange(() => currents.push(state.current.current))
        if (!options.keepDb) {
            db = new SvtTestProcessingAgentFakeDbClient()
            db.setSetup(fakeTestSetup())
            db.setTest(fakeProcessingData())
        }
        instance = new SvtTestProcessingAgentInstanceService(config)
        tools = new SvtTestProcessingAgentTools(config, state, settings)
        tools.start()
        await tools.described()
        runs = new SvtTestProcessingAgentRuns(config, state, db, instance, tools, settings)
        runs.onModuleInit()
        made.push({ runs, tools, instance })
        if (options.active ?? true) {
            instance.assigned([0])
        }
        if (options.setupRead ?? true) {
            state.update({ setup: { found: true, name: 'Dummy bench 1', generalLocation: 'CERN', readAt: new Date().toISOString() } })
        }
    }

    /** Test 123 with this test configuration (the text of the DB) and other changes of its data. */
    function testWith(config: Record<string, unknown> | string, changes: Partial<EpicSvtTestProcessingData> = {}): void {
        const data = fakeProcessingData(changes)
        data.testTypeConfig.configBody = typeof config === 'string' ? config : JSON.stringify(config)
        db.setTest(data)
    }

    async function start(testId = TEST): Promise<StartResult> {
        try {
            return { data: await runs.startTest(testId, USER) }
        }
        catch (error) {
            if (error instanceof SvtTestProcessingAgentRequestError) {
                return { status: error.status, message: error.message }
            }
            throw error
        }
    }

    function abort(testId = TEST): { data: { testId: number; phase: string } } | { status: string; message: string } {
        try {
            return { data: runs.abortTest(testId) }
        }
        catch (error) {
            if (error instanceof SvtTestProcessingAgentRequestError) {
                return { status: error.status, message: error.message }
            }
            throw error
        }
    }

    /** The phases that `current` had, in their order, one per change; `null` when the setup was free. */
    function phases(): (string | null)[] {
        const seen = currents.map((current) => current?.phase ?? null)
        const first = seen.findIndex((phase) => phase !== null)
        return seen.slice(first).filter((phase, index, all) => index === 0 || phase !== all[index - 1])
    }

    async function freed(timeout = 10_000): Promise<void> {
        await vi.waitFor(() => {
            expect(runs.inSlot).toBeNull()
            expect(state.current.current).toBeNull()
        }, { timeout, interval: 20 })
    }

    function finishes(): Record<string, unknown>[] {
        return db.writes.filter(([type]) => type === FINISH).map(([, data]) => data)
    }

    function outputDir(testId = TEST): string {
        return join(resultsDir, `test-${testId}`)
    }

    function toolStart(testId = TEST): { args: string[]; cwd: string; pid: number } {
        return JSON.parse(readFileSync(join(outputDir(testId), 'fake-start.json'), 'utf8')) as { args: string[]; cwd: string; pid: number }
    }

    function checkState(): void {
        expect(shapeOfState.problems(state.snapshot(), 'state')).toEqual([])
    }

    beforeEach(() => {
        resultsDir = mkdtempSync(join(tmpdir(), 'svt-tpa-runs-'))
        log = []
        for (const level of ['log', 'warn', 'error', 'debug'] as const) {
            vi.spyOn(Logger.prototype, level).mockImplementation((message: unknown) => {
                log.push(`${level} ${String(message)}`)
            })
        }
    })

    afterEach(async () => {
        for (const each of made.splice(0)) {
            await each.runs.stop()
            each.tools.stop()
            each.instance.onApplicationShutdown()
        }
        chmodSync(resultsDir, 0o700)
        rmSync(resultsDir, { recursive: true, force: true })
        vi.restoreAllMocks()
    })

    // A WHOLE RUN

    describe('a test that runs', () => {

        it('accepts the test, records its start, runs the tool, shows the phases and progress, records the finish', async () => {
            await make()
            testWith({ steps: 3, stepMs: 30, message: 'All three steps', finishedAt: '2026-12-12T10:00:05.000Z' })

            const result = await start()

            expect(result).toEqual({ data: { testId: TEST, acceptedAt: expect.any(String) as string } })
            const { acceptedAt } = (result as { data: { acceptedAt: string } }).data
            expect(state.current.current).toEqual({
                testId: TEST, userId: USER, family: 'Fake', testType: 'Run', phase: 'starting', acceptedAt, progress: null,
            })
            expect(db.writes).toEqual([[START, { id: TEST, update: { startedAt: acceptedAt } }]])
            // abortLimitMs: the grace of the fake, 0.2 s, plus abortExtraMs, 0.3 s.
            expect(JSON.parse(readFileSync(join(resultsDir, 'current.json'), 'utf8'))).toEqual({
                testId: TEST, family: 'Fake', testType: 'Run', outputDir: outputDir(), acceptedAt, userId: USER, abortLimitMs: 500,
            })
            await vi.waitFor(() => expect(state.current.current?.progress?.step).toBe(2), { timeout: 5000, interval: 5 })
            checkState()
            expect(state.current.current).toMatchObject({
                phase: 'running',
                progress: { step: 2, totalSteps: 3, percent: 66.7, message: 'step 2', at: expect.any(String) as string },
            })

            await freed()

            expect(phases()).toEqual(['starting', 'running', 'recording', null])
            expect(db.writes).toEqual([
                [START, { id: TEST, update: { startedAt: acceptedAt } }],
                [FINISH, {
                    id: TEST,
                    update: {
                        finishedAt: '2026-12-12T10:00:05.000Z',
                        pathToResult: outputDir(),
                        testResultStatus: 'SUCCESS',
                        resultMessage: 'Run SUCCESS: All three steps',
                    },
                }],
            ])
            expect(state.current.last).toEqual({
                testId: TEST, resultStatus: 'SUCCESS', message: 'Run SUCCESS: All three steps', finishedAt: '2026-12-12T10:00:05.000Z',
            })
            checkState()
            expect(existsSync(join(resultsDir, 'current.json'))).toBe(false)
            const started = toolStart()
            expect(started.args).toEqual(['--grace=0.2', 'serve', '--no-log-file', '--log-level', 'INFO', '--abort-at-end-of-input'])
            expect(started.cwd).toBe(outputDir())
            expect(isAlive(started.pid)).toBe(false)
            expect(log).toContainEqual(expect.stringMatching(/^log \[Fake] .* INFO fake-test-tool: RunTest test-123$/))
        })

        it('passes the two bodies byte for byte, the device, the folder, the test type and the ids in RunTest', async () => {
            await make()
            const testConfig = '// JSON5, as the DB may hold it\r\n{steps: 1, "name": "Prüfung ✅", tail: "  ",}\n\t'
            const setupConfig = '{ "powerSupply": { "address": "192.0.2.21" } }   '
            testWith(testConfig, {
                testSetupConfig: { ...fakeProcessingData().testSetupConfig, id: 31, configBody: setupConfig },
                testTypeConfig: { ...fakeProcessingData().testTypeConfig, id: 81 },
            })

            await start()
            await freed()

            const params = JSON.parse(readFileSync(join(outputDir(), 'fake-request.json'), 'utf8')) as Record<string, unknown>
            expect(params).toEqual({
                testType: 'Run',
                testConfig,
                setupConfig,
                dut: { name: 'CHIP-0001', entityName: 'Chip', id: 45, type: 'MOSAIX' },
                outputDir: outputDir(),
                meta: { svtTestId: TEST, testSetupId: SETUP, testTypeConfigId: 81, testSetupConfigId: 31, userId: USER },
            })
            expect(Object.keys(params)).toEqual(['testType', 'testConfig', 'setupConfig', 'dut', 'outputDir', 'meta'])
        })

        it('sends Shutdown and waits for its reply before it closes the input, so that the tool never drops it', async () => {
            // The tool takes the next request only 300 ms after its reply: Shutdown waits in its pipe meanwhile.
            await make({ tools: { Fake: fake('--busy-after-reply=300') } })

            await start()
            await freed()

            expect(log).toContainEqual(expect.stringMatching(/^log \[Fake] .* INFO fake-test-tool: Shutdown /))
            expect(log).toContainEqual(expect.stringMatching(/^debug \[Fake] ← Shutdown \S+ Success$/))
            expect(log.filter((line) => line.includes('a request waited; it is not run'))).toEqual([])
            expect(isAlive(toolStart().pid)).toBe(false)
        })

        it('names a device without a serial number <entityName>-<id>, and one without its rows test-<id>-device', async () => {
            await make()
            const cases: [EpicSvtTestProcessingData['dut'], string][] = [
                [{ entityName: null, id: null, serialNumber: null, type: null }, `test-${TEST}-device`],
                [{ entityName: 'ChipBlock' as never, id: 9, serialNumber: '  ', type: 'MOSAIX' }, 'ChipBlock-9'],
                [{ entityName: 'Asic' as never, id: 3, serialNumber: null, type: null }, 'Asic-3'],
            ]
            for (const [index, [dut, name]] of cases.entries()) {
                const testId = TEST + index
                const base = fakeProcessingData({ dut })
                db.setTest({ ...base, test: { ...base.test, id: testId } })
                await start(testId)
                await freed()
                const params = JSON.parse(readFileSync(join(outputDir(testId), 'fake-request.json'), 'utf8')) as { dut: unknown }
                expect(params.dut, name).toEqual({ name, entityName: dut.entityName, id: dut.id, type: dut.type })
            }
        })

    })

    // THE OUTCOME TABLE

    describe('the outcome (the table of D9)', () => {

        it('records resultStatus and message of a Success reply: each status the tool can give', async () => {
            await make()
            for (const [index, result] of ['SUCCESS', 'PARTIAL_SUCCESS', 'FAILURE', 'ERROR', 'CANCELLED'].entries()) {
                const testId = TEST + index
                const base = fakeProcessingData()
                const configBody = JSON.stringify({ result, message: `as ${result}` })
                db.setTest({ ...base, test: { ...base.test, id: testId }, testTypeConfig: { ...base.testTypeConfig, configBody } })
                await start(testId)
                await freed()
                expect(finishes().at(-1), result).toMatchObject({
                    id: testId,
                    update: { testResultStatus: result, resultMessage: `Run ${result}: as ${result}` },
                })
                expect(state.current.last).toMatchObject({ testId, resultStatus: result, message: `Run ${result}: as ${result}` })
            }
        })

        it('records ERROR and <code>: <message> of an Error reply: nothing ran', async () => {
            await make()
            testWith({ reply: 'error', code: 400, errorMessage: 'testConfig: stopVoltage is above maxVoltage' })

            await start()
            await freed()

            expect(finishes()).toEqual([{
                id: TEST,
                update: {
                    finishedAt: expect.any(String) as string,
                    pathToResult: outputDir(),
                    testResultStatus: 'ERROR',
                    resultMessage: '400: testConfig: stopVoltage is above maxVoltage',
                },
            }])
        })

        it('records ERROR, what happened and that the state is unknown when the tool ends without a reply', async () => {
            await make()
            testWith({ reply: 'exit', exitAtStep: 2, exitCode: 3, steps: 4 })

            await start()
            await freed()

            expect(finishes()[0]).toMatchObject({
                update: {
                    testResultStatus: 'ERROR',
                    resultMessage: `The tool of family Fake ended during test ${TEST} without a reply (exit code 3). ${UNKNOWN}`,
                },
            })
            expect(phases()).toEqual(['starting', 'running', 'recording', null])
        })

        it('records ERROR when the agent had to end the tool after an abort, and ends it', async () => {
            await make()
            testWith({ steps: 50, stepMs: 50, onAbort: 'hang' })
            await start()
            await vi.waitFor(() => expect(state.current.current?.phase).toBe('running'), { timeout: 5000, interval: 5 })

            expect(abort()).toEqual({ data: { testId: TEST, phase: 'aborting' } })
            await freed()

            expect(finishes()[0]).toMatchObject({
                update: {
                    testResultStatus: 'ERROR',
                    resultMessage: `Test ${TEST} did not stop within 0.5 s after the abort and its tool was ended. ${UNKNOWN}`,
                },
            })
            expect(isAlive(toolStart().pid)).toBe(false)
            expect(log).toContainEqual(`warn The tool of test ${TEST} did not end within 0.8 s`)
        })

        for (const [option, reason] of [
            ['--ready=none', 'it sent no ready event within 2 s'],
            ['--ready=no-profile', 'its ready event does not name the profile test/0.1 (it names none)'],
            ['--ready=exit', 'it ended before it was ready (exit code 4): its lines in the log of the agent ([Fake]) say why'],
        ]) {
            it(`records ERROR when the tool did not start (${option}), and leaves no process of it`, async () => {
                await make({ tools: { Fake: fake(option) } })

                await start()
                await freed()

                expect(finishes()[0]).toMatchObject({
                    update: { testResultStatus: 'ERROR', resultMessage: `The tool of family Fake did not start: ${reason}` },
                })
                expect(phases()).toEqual(['starting', 'recording', null])
                expect(existsSync(join(outputDir(), 'fake-request.json'))).toBe(false)
                expect(isAlive(toolStart().pid)).toBe(false)
            })
        }

        // Windows makes a link only for an administrator or in Developer Mode (else EPERM): the spec runs on Linux.
        it.skipIf(process.platform === 'win32')('records ERROR, the folder cannot be made, when it cannot be made', async () => {
            await make()
            // A link to nowhere: step 11 finds no folder there, and the folder cannot be made.
            symlinkSync(join(resultsDir, 'nowhere', 'test'), outputDir())

            await start()
            await freed()

            expect(finishes()[0]).toMatchObject({
                update: {
                    testResultStatus: 'ERROR',
                    resultMessage: expect.stringMatching(new RegExp(`^The tool of family Fake did not start: the folder ${outputDir()} `
                        + 'cannot be made \\(ENOENT')) as string,
                },
            })
            expect(phases()).toEqual(['starting', 'recording', null])
        })

        it('records ERROR, the agent failed, for a fault of the agent in the run, and still ends the tool and frees the slot', async () => {
            await make()
            vi.spyOn(SvtTestProcessingAgentToolClient.prototype, 'request').mockImplementationOnce(() => {
                throw new Error('a fault of the agent')
            })

            await start()
            await freed()

            expect(finishes()[0]).toMatchObject({
                update: {
                    testResultStatus: 'ERROR',
                    resultMessage: `The agent failed during test ${TEST} (a fault of the agent). ${UNKNOWN}`,
                },
            })
            expect(isAlive(toolStart().pid)).toBe(false)
        })

        it('records a finishedAt of the tool in the form of toISOString, and now for one that is no real time', async () => {
            await make()
            const cases: [string, string | null][] = [
                ['2026-12-12T10:00:05Z', '2026-12-12T10:00:05.000Z'],
                ['2026-02-30T00:00:00.000Z', null],
                ['2026-12-12T24:00:00.000Z', null],
            ]
            for (const [index, [finishedAt, recorded]] of cases.entries()) {
                const testId = TEST + index
                const base = fakeProcessingData()
                const configBody = JSON.stringify({ finishedAt })
                db.setTest({ ...base, test: { ...base.test, id: testId }, testTypeConfig: { ...base.testTypeConfig, configBody } })
                const before = Date.now()
                await start(testId)
                await freed()
                const update = finishes().at(-1)!['update'] as { finishedAt: string }
                if (recorded) {
                    expect(update.finishedAt, finishedAt).toBe(recorded)
                }
                else {
                    expect(Date.parse(update.finishedAt), finishedAt).toBeGreaterThanOrEqual(before)
                }
            }
        })

        it('records a message without NUL and without half characters, which a PostgreSQL text cannot hold', async () => {
            await make()
            testWith({ message: 'a\u0000b \ud800c' })

            await start()
            await freed()

            expect(finishes()[0]).toMatchObject({ update: { resultMessage: 'Run SUCCESS: ab \ufffdc' } })
        })

        it('records ERROR for a resultStatus that the DB does not know', async () => {
            await make()
            testWith({ result: 'GREAT', message: 'all fine' })

            await start()
            await freed()

            expect(finishes()[0]).toMatchObject({
                update: {
                    testResultStatus: 'ERROR',
                    resultMessage: 'The tool replied with a result status that the agent does not know ("GREAT"): Run GREAT: all fine. '
                        + UNKNOWN,
                },
            })
        })

        it('cuts the message to 2000 characters, never in the middle of a character, and takes now without finishedAt', async () => {
            await make()
            testWith({ message: `${'x'.repeat(1980)}${'🙂'.repeat(6)}`, finishedAt: 'yesterday' })
            const before = Date.now()

            await start()
            await freed()

            const update = finishes()[0]['update'] as { resultMessage: string; finishedAt: string }
            // "Run SUCCESS: " is 13 units and each smiley 2: the cut at 2000 would take half of the fourth one, so it ends before it.
            expect(update.resultMessage).toBe(`Run SUCCESS: ${'x'.repeat(1980)}${'🙂'.repeat(3)}`)
            expect(update.resultMessage).toHaveLength(1999)
            expect(Date.parse(update.finishedAt)).toBeGreaterThanOrEqual(before)
        })

    })

    // THE REFUSALS OF START TEST, IN THEIR ORDER

    describe('StartTest from step 3: each refusal in its order, and the slot given back', () => {

        /** After a refusal the slot is free: no test in it, and a good test is accepted next. */
        function slotIsFree(): void {
            expect(runs.inSlot).toBeNull()
            expect(state.current.current).toBeNull()
            expect(existsSync(join(resultsDir, 'current.json'))).toBe(false)
        }

        it('3: 503 while the setup was never read, and when it is not in the DB, before the slot', async () => {
            await make({ setupRead: false })
            state.update({ db: { reachable: false, checkedAt: new Date().toISOString(), lastError: 'The DB agent did not answer within '
                + '5000 ms' } })

            expect(await start()).toEqual({
                status: 'Unavailable',
                message: `Test setup ${SETUP} cannot be checked: the agent has not read it from the database yet (The DB agent did `
                    + 'not answer within 5000 ms). Try again when the DB agent answers',
            })
            state.update({ setup: { found: false, name: null, generalLocation: null, readAt: new Date().toISOString() } })
            expect(await start()).toEqual({
                status: 'Unavailable',
                message: `Test setup ${SETUP} is not in the database: create it, or give its agent the id of a test setup that is there `
                    + '(SVT_TEST_PROCESSING_AGENT_SETUP_ID)',
            })
            slotIsFree()
            expect(db.requests.filter(({ type }) => type !== 'GetAllUsers')).toEqual([])
        })

        it('4: 423 while a test runs, and two StartTest that come together: one is accepted, one is refused', async () => {
            await make()
            testWith({ steps: 20, stepMs: 30 })
            const other = fakeProcessingData()
            db.setTest({ ...other, test: { ...other.test, id: TEST + 1 } })

            const [first, second] = await Promise.all([start(), start(TEST + 1)])

            expect(first).toMatchObject({ data: { testId: TEST } })
            expect(second).toEqual(BUSY)
            expect(await start(TEST + 1)).toMatchObject({ status: 'Locked' })
            expect(db.requests.filter(({ type }) => type === 'GetSvtTestProcessingData')).toHaveLength(1)
            abort()
            await freed()
            expect(await start(TEST + 1)).toMatchObject({ data: { testId: TEST + 1 } })
        })

        it('4: 423 also while the first StartTest still checks its test, before its start is recorded', async () => {
            await make()
            let answer!: () => void
            db.answer('GetSvtTestProcessingData', () => new Promise((done) => {
                answer = () => done(dbReply('GetSvtTestProcessingDataReply', EpicKafkaReplyStatus.NotFound, null, 'Test 123 not found'))
            }))

            const first = start()
            await sleep(10)
            expect(await start(TEST + 1)).toEqual(BUSY)
            expect(state.current.current).toBeNull()
            answer()
            expect(await first).toMatchObject({ status: 'NotFound' })
            slotIsFree()
        })

        it('4: 503 when the instance does not serve the setup, or the agent stops', async () => {
            await make({ active: false })
            expect(await start()).toEqual({
                status: 'Unavailable',
                message: `This instance does not serve test setup ${SETUP} now: send the test again`,
            })
            instance.assigned([0])
            await runs.stop()
            expect(await start()).toEqual(STOPPING)
            slotIsFree()
        })

        it('5: 404 for a test that is not in the DB; 503 when the DB agent does not answer, answers another status, or sends what cannot '
            + 'be read', async () => {
            await make()
            expect(await start(999)).toEqual({ status: 'NotFound', message: 'Test 999 is not in the database: check the id of the test' })
            slotIsFree()

            db.answer('GetSvtTestProcessingData', () => Promise.reject(new Error('The DB agent did not answer within 5000 ms')))
            expect(await start()).toEqual({
                status: 'Unavailable',
                message: `Test ${TEST} cannot be read: the DB agent does not answer. Try again later`,
            })
            slotIsFree()

            db.answer('GetSvtTestProcessingData', () => dbReply('x', EpicKafkaReplyStatus.UnexpectedError, null, 'The database is away'))
            expect(await start()).toEqual({
                status: 'Unavailable',
                message: `Test ${TEST} cannot be read: the DB agent answered UnexpectedError: The database is away. Try again later`,
            })
            db.answer('GetSvtTestProcessingData', () => dbReply('x', EpicKafkaReplyStatus.Success, { entity: { test: { id: TEST } } }))
            expect(await start()).toEqual({
                status: 'Unavailable',
                message: `Test ${TEST} cannot be read: the DB agent sent data that the agent cannot read. Try again later`,
            })
            slotIsFree()
        })

        it('6: 409 for a test of another setup, before its start and its family are looked at', async () => {
            await make()
            const base = fakeProcessingData()
            testWith({}, {
                testSetup: { ...base.testSetup, id: 8 },
                test: { ...base.test, startedAt: '2026-12-12T09:00:00.000Z' },
                testType: { ...base.testType, family: null, familyTestType: null },
            })

            expect(await start()).toEqual({
                status: 'Conflict',
                message: `Test ${TEST} belongs to test setup 8: send it to the agent of test setup 8`,
            })
            slotIsFree()
        })

        it('7: 409 for a test that was started, or has a result, before its family is looked at', async () => {
            await make()
            const base = fakeProcessingData()
            const noFamily = { ...base.testType, family: null, familyTestType: null }
            const started = { ...base.test, startedAt: '2026-12-12T09:00:00.000Z', testResultStatus: 'ERROR' as never }
            testWith({}, { test: started, testType: noFamily })
            expect(await start()).toEqual({
                status: 'Conflict',
                message: `Test ${TEST} was started already: a test runs once; create a new test to run it again`,
            })
            testWith({}, { test: { ...base.test, testResultStatus: 'SUCCESS' as never }, testType: noFamily })
            expect(await start()).toEqual({
                status: 'Conflict',
                message: `Test ${TEST} has a result already: a test runs once; create a new test to run it again`,
            })
            slotIsFree()
        })

        it('8: 409 for a test type without a family, before the tools are looked at', async () => {
            await make({ tools: {} })
            const base = fakeProcessingData()
            for (const testType of [
                { ...base.testType, family: null, familyTestType: null },
                { ...base.testType, family: 'Fake', familyTestType: null },
                { ...base.testType, family: '', familyTestType: 'Run' },
            ]) {
                testWith({}, { testType })
                expect(await start()).toEqual({
                    status: 'Conflict',
                    message: 'The test type "Sweep" has no family: no tool can run it. Set its family and familyTestType',
                })
            }
            slotIsFree()
        })

        it('9: 503 (later: a person corrects it at the setup) when the instance has no tool of the family, or the tool does not '
            + 'work, with its error', async () => {
            await make({ tools: { Other: fake('--family=Other') } })
            expect(await start()).toEqual({
                status: 'Unavailable',
                message: `Test setup ${SETUP} has no tool of the family "Fake": add it to SVT_TEST_PROCESSING_AGENT_TOOLS of its agent`,
            })
            slotIsFree()
            await runs.stop()

            await make({ tools: { Fake: fake('--family=Fake2') } })
            expect(await start()).toEqual({
                status: 'Unavailable',
                message: 'The tool of the family "Fake" cannot run tests: The tool reports the family "Fake2", the configuration says '
                    + '"Fake". Correct the tool or SVT_TEST_PROCESSING_AGENT_TOOLS, then start the test again',
            })
            slotIsFree()
        })

        it('9: asks a tool that is not ok again before it refuses, and runs the test when the tool works now', async () => {
            const answer = join(resultsDir, '..', `describe-${Date.now()}-${Math.random()}`)
            writeFileSync(answer, 'fail')
            await make({ tools: { Fake: fake(`--describe-from=${answer}`) } })
            expect(state.current.tools[0]).toMatchObject({
                family: 'Fake',
                ok: false,
                error: expect.stringMatching(/describe ended with exit code 1: fake-test-tool: describe failed on purpose$/) as string,
            })

            expect(await start()).toMatchObject({ status: 'Unavailable', message: expect.stringContaining('describe ended with exit '
                + 'code 1') as string })
            writeFileSync(answer, '')
            expect(await start()).toMatchObject({ data: { testId: TEST } })
            expect(state.current.tools[0]).toMatchObject({ family: 'Fake', ok: true, error: null })
            await freed()
            rmSync(answer, { force: true })
        })

        it('10: 409 when the tool does not have the test type, with the list of its test types', async () => {
            await make()
            const base = fakeProcessingData()
            testWith({}, { testType: { ...base.testType, familyTestType: 'Sweep' } })

            expect(await start()).toEqual({
                status: 'Conflict',
                message: 'The tool of the family "Fake" has no test type "Sweep" (it has Other, Run): correct familyTestType of the test '
                    + 'type "Sweep"',
            })
            slotIsFree()
        })

        it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
            '11: 503 when the output folder cannot be looked at',
            async () => {
                await make()
                // No search right on the results folder: the output folder in it cannot be looked at.
                chmodSync(resultsDir, 0o600)

                const result = await start()
                chmodSync(resultsDir, 0o700)

                expect(result).toEqual({
                    status: 'Unavailable',
                    message: expect.stringMatching(new RegExp(`^The folder of test ${TEST} cannot be checked: ${outputDir()} `
                        + '\\(EACCES.*\\)\\. '
                        + 'Check SVT_TEST_PROCESSING_AGENT_RESULTS_DIR of the agent$')) as string,
                })
                slotIsFree()
                expect(db.writes).toEqual([])
            },
        )

        it('11: 503 (later: a person moves it away) when the output folder of the test exists and is not empty, or is a file; an '
            + 'empty one is taken', async () => {
            await make()
            mkdirSync(outputDir())
            writeFileSync(join(outputDir(), 'sweep.csv'), 'step\n')
            const exists = {
                status: 'Unavailable',
                message: `The folder of test ${TEST} exists already: ${outputDir()}. Move it away, then start the test again`,
            }
            expect(await start()).toEqual(exists)
            rmSync(outputDir(), { recursive: true })
            writeFileSync(outputDir(), 'a file')
            expect(await start()).toEqual(exists)
            slotIsFree()
            rmSync(outputDir())
            mkdirSync(outputDir())
            expect(await start()).toMatchObject({ data: { testId: TEST } })
            await freed()
        })

        it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
            '12: 503 when current.json cannot be written: no start is recorded',
            async () => {
                await make()
                chmodSync(resultsDir, 0o500)

                expect(await start()).toEqual({
                    status: 'Unavailable',
                    message: expect.stringMatching(new RegExp(`^The agent cannot write ${join(resultsDir, 'current.json')} `
                        + '\\(EACCES.*\\): the test does not run. Check SVT_TEST_PROCESSING_AGENT_RESULTS_DIR of the agent$')) as string,
                })
                expect(db.writes).toEqual([])
                chmodSync(resultsDir, 0o700)
                slotIsFree()
            },
        )

        it('12: 503 when the start cannot be sent (the DB client is not ready): nothing is in the DB, the slot is given back', async () => {
            await make()
            const notSent = {
                status: 'Unavailable',
                message: `The DB agent cannot be reached now: the start of test ${TEST} was not sent, and the test does not run. `
                    + 'Send it again',
            }
            // The client goes away during the checks: no current.json is written (an entry made or removed in the results
            // folder would change its time) ...
            const old = new Date('2026-01-01T00:00:00Z')
            utimesSync(resultsDir, old, old)
            db.answer('GetSvtTestProcessingData', () => {
                db.ready = false
                return dbReply('GetSvtTestProcessingDataReply', EpicKafkaReplyStatus.Success, { entity: fakeProcessingData() })
            })
            expect(await start()).toEqual(notSent)
            slotIsFree()
            expect(db.writes).toEqual([])
            expect(statSync(resultsDir).mtimeMs).toBe(old.getTime())
            // ... or it goes away after current.json is written, just before the send: the check there ...
            db.ready = true
            db.answerByRules('GetSvtTestProcessingData')
            const readyChecks = vi.spyOn(db, 'isReady', 'get')
            readyChecks.mockReturnValueOnce(true).mockReturnValueOnce(false)
            expect(await start()).toEqual(notSent)
            readyChecks.mockRestore()
            slotIsFree()
            expect(db.writes).toEqual([])
            // ... or the request is refused by the client, as the real one does when it cannot send.
            db.ready = true
            db.answerByRules('GetSvtTestProcessingData')
            db.answer(START, () => Promise.reject(new Error(SVT_TEST_PROCESSING_AGENT_DB_NOT_READY)))
            expect(await start()).toEqual(notSent)
            slotIsFree()
            expect(finishes()).toEqual([])
            expect(existsSync(outputDir())).toBe(false)
            db.answerByRules(START)
            expect(await start()).toMatchObject({ data: { testId: TEST } })
            await freed()
        })

        it('12: 503 when the DB agent refuses the start: current.json is removed, the slot given back, nothing runs', async () => {
            await make()
            db.answer(START, () => dbReply('UpdateSvtTestStartReply', EpicKafkaReplyStatus.BadRequest, null, 'data.update: startedAt is '
                + 'wrong'))

            expect(await start()).toEqual({
                status: 'Unavailable',
                message: `The DB agent refused the start of test ${TEST} (BadRequest: data.update: startedAt is wrong): the test `
                    + 'does not run',
            })
            slotIsFree()
            expect(finishes()).toEqual([])
            expect(existsSync(outputDir())).toBe(false)
        })

        it('12: 503 when no answer comes: the slot is kept until the finish ERROR is recorded, and nothing runs', async () => {
            await make()
            db.answer(START, () => Promise.reject(new Error('The DB agent did not answer within 5000 ms')))
            let fails = 3
            db.answer(FINISH, (request) => fails-- > 0
                ? Promise.reject(new Error('no answer'))
                : dbReply('UpdateSvtTestFinishReply', EpicKafkaReplyStatus.Success, { entity: { id: request.data['id'] } }))
            const message = `The start of test ${TEST} could not be confirmed: the test does not run`

            expect(await start()).toEqual({ status: 'Unavailable', message })

            expect(state.current.current).toMatchObject({ testId: TEST, phase: 'recording' })
            expect(state.current.last).toBeNull()
            expect(await start(TEST + 1)).toMatchObject({ status: 'Locked' })
            expect(existsSync(join(resultsDir, 'current.json'))).toBe(true)
            await freed()
            expect(finishes()).toHaveLength(4)
            expect(finishes()[3]).toEqual({
                id: TEST,
                update: {
                    finishedAt: expect.any(String) as string,
                    pathToResult: outputDir(),
                    testResultStatus: 'ERROR',
                    resultMessage: message,
                },
            })
            expect(state.current.last).toMatchObject({ testId: TEST, resultStatus: 'ERROR', message })
            expect(existsSync(join(resultsDir, 'current.json'))).toBe(false)
            expect(existsSync(outputDir())).toBe(false)
        })

    })

    // THE RECORD OF THE FINISH

    describe('the record of the finish', () => {

        it('tries again every dbRetryMs; the test stays in recording, the slot taken and last unchanged until it is written', async () => {
            await make()
            let written = false
            db.answer(FINISH, (request) => written
                ? dbReply('UpdateSvtTestFinishReply', EpicKafkaReplyStatus.Success, { entity: { id: request.data['id'] } })
                : dbReply('UpdateSvtTestFinishReply', EpicKafkaReplyStatus.UnexpectedError, null, 'The database is away'))

            await start()
            await vi.waitFor(() => expect(finishes().length).toBeGreaterThanOrEqual(3), { timeout: 5000, interval: 10 })

            expect(state.current.current?.phase).toBe('recording')
            expect(state.current.last).toBeNull()
            expect(await start(TEST + 1)).toMatchObject({ status: 'Locked' })
            // current.json has the outcome since it is known: an agent that dies now records it at its next start.
            expect(JSON.parse(readFileSync(join(resultsDir, 'current.json'), 'utf8'))).toMatchObject({
                testId: TEST,
                outcome: { resultStatus: 'SUCCESS', message: 'Run SUCCESS', finishedAt: expect.any(String) as string },
            })
            expect(log).toContainEqual(`warn The finish of test ${TEST} could not be recorded (the DB agent answered UnexpectedError: `
                + 'The database is away): it is tried again in 0.1 s')
            written = true
            await freed()
            expect(state.current.last).toMatchObject({ testId: TEST, resultStatus: 'SUCCESS' })
        })

        it('records an outcome of the agent once when the DB agent refuses the finish of the tool (BadRequest)', async () => {
            await make()
            db.answer(FINISH, (request) => (request.data['update'] as { testResultStatus: string }).testResultStatus === 'SUCCESS'
                ? dbReply('UpdateSvtTestFinishReply', EpicKafkaReplyStatus.BadRequest, null, 'data.update: finishedAt is wrong')
                : dbReply('UpdateSvtTestFinishReply', EpicKafkaReplyStatus.Success, { entity: { id: request.data['id'] } }))

            await start()
            await freed()

            const message = `The outcome of test ${TEST} could not be stored (the DB agent answered BadRequest: data.update: finishedAt is `
                + `wrong): its files are in ${outputDir()}, and a person must look at them. It was SUCCESS: Run SUCCESS`
            expect(finishes()).toEqual([
                expect.objectContaining({ update: expect.objectContaining({ testResultStatus: 'SUCCESS' }) as unknown }),
                {
                    id: TEST,
                    update: {
                        finishedAt: expect.any(String) as string,
                        pathToResult: outputDir(),
                        testResultStatus: 'ERROR',
                        resultMessage: message,
                    },
                },
            ])
            expect(state.current.last).toMatchObject({ testId: TEST, resultStatus: 'ERROR', message })
            expect(existsSync(join(resultsDir, 'current.json'))).toBe(false)
        })

        it('ends the tries, frees the slot and keeps last when the DB agent refuses that outcome too', async () => {
            await make()
            db.answer(FINISH, () => dbReply('UpdateSvtTestFinishReply', EpicKafkaReplyStatus.BadRequest, null, 'no'))

            await start()
            await freed()
            await sleep(300)

            const statuses = finishes().map((data) => (data['update'] as { testResultStatus: string }).testResultStatus)
            expect(statuses).toEqual(['SUCCESS', 'ERROR'])
            expect(state.current.last).toBeNull()
            expect(existsSync(join(resultsDir, 'current.json'))).toBe(false)
            expect(log).toContainEqual(
                expect.stringMatching(/^error The finish of test 123 \(ERROR\) cannot be recorded: the DB agent answered BadRequest/),
            )
            expect(await start(TEST + 1)).toMatchObject({ status: 'NotFound' })
        })

        it('frees the slot without last when the test is not in the DB any more', async () => {
            await make()
            db.answer(FINISH, () => dbReply('UpdateSvtTestFinishReply', EpicKafkaReplyStatus.NotFound, null, 'Test 123 not found'))

            await start()
            await freed()

            expect(finishes()).toHaveLength(1)
            expect(state.current.last).toBeNull()
            expect(log).toContainEqual(
                expect.stringMatching(/^error The finish of test 123 \(SUCCESS\) cannot be recorded: the DB agent answered NotFound/),
            )
        })

    })

    // ABORT TEST

    describe('AbortTest', () => {

        it('2: 409 when the test does not run here: no test, another test, a test whose StartTest still checks', async () => {
            await make()
            const notRunning = (testId: number) => ({
                status: 'Conflict',
                message: `Test ${testId} does not run on test setup ${SETUP}: it has ended, or it was never started here. See the state `
                    + 'of the setup',
            })
            expect(abort()).toEqual(notRunning(TEST))
            let answer!: () => void
            db.answer('GetSvtTestProcessingData', () => new Promise((done) => {
                answer = () => done(dbReply('GetSvtTestProcessingDataReply', EpicKafkaReplyStatus.NotFound, null, 'Test 123 not found'))
            }))
            const pending = start()
            await sleep(10)
            expect(abort()).toEqual(notRunning(TEST))
            expect(abort(TEST + 1)).toEqual(notRunning(TEST + 1))
            answer()
            await pending
        })

        it('starting: cancels the test before the tool is ready, ends the tool, sends no RunTest', async () => {
            await make({ tools: { Fake: fake('--ready-delay=1500') } })

            await start()
            await vi.waitFor(() => expect(existsSync(join(outputDir(), 'fake-start.json'))).toBe(true), { timeout: 5000, interval: 5 })
            expect(abort()).toEqual({ data: { testId: TEST, phase: 'recording' } })
            await freed()

            expect(finishes()[0]).toMatchObject({ update: { testResultStatus: 'CANCELLED', resultMessage: 'Cancelled before the test '
                + 'started' } })
            expect(existsSync(join(outputDir(), 'fake-request.json'))).toBe(false)
            expect(isAlive(toolStart().pid)).toBe(false)
            expect(phases()).toEqual(['starting', 'recording', null])
        })

        it('starting: cancels a test that is aborted at once after its start, while its tool comes up', async () => {
            await make()

            await start()
            expect(abort()).toEqual({ data: { testId: TEST, phase: 'recording' } })
            await freed()

            expect(finishes()[0]).toMatchObject({ update: { testResultStatus: 'CANCELLED', resultMessage: 'Cancelled before the test '
                + 'started' } })
            expect(existsSync(join(outputDir(), 'fake-request.json'))).toBe(false)
            expect(isAlive(toolStart().pid)).toBe(false)
        })

        it('running: sends the abort, the phase is aborting, and the reply of the tool in time is the outcome', async () => {
            await make()
            testWith({ steps: 50, stepMs: 30 })
            await start()
            await vi.waitFor(() => expect(state.current.current?.progress?.step).toBeGreaterThanOrEqual(2), { timeout: 5000, interval: 5 })

            expect(abort()).toEqual({ data: { testId: TEST, phase: 'aborting' } })
            expect(state.current.current?.phase).toBe('aborting')
            await freed()

            expect(finishes()[0]).toMatchObject({
                update: {
                    testResultStatus: 'CANCELLED',
                    resultMessage: expect.stringMatching(/^Run CANCELLED: after step \d+ of 50$/) as string,
                },
            })
            expect(phases()).toEqual(['starting', 'running', 'aborting', 'recording', null])
            expect(log).toContainEqual('log [Fake] 2026-12-12 10:00:00,000 INFO fake-test-tool: abort of test-123')
        })

        it('running: a reply that comes late but within the time of the abort is the outcome', async () => {
            await make()
            testWith({ steps: 50, stepMs: 30, onAbort: 'slow', abortMs: 200 })
            await start()
            await vi.waitFor(() => expect(state.current.current?.phase).toBe('running'), { timeout: 5000, interval: 5 })

            abort()
            await freed()

            expect(finishes()[0]).toMatchObject({ update: { testResultStatus: 'CANCELLED' } })
        })

        it('running: a tool that ignores the abort is ended after the time of the abort, also when it ignores SIGTERM; its late end '
            + 'changes nothing', async () => {
            await make()
            testWith({ steps: 500, stepMs: 20, onAbort: 'ignore', ignoreTerm: true })
            await start()
            await vi.waitFor(() => expect(state.current.current?.phase).toBe('running'), { timeout: 5000, interval: 5 })

            const from = Date.now()
            abort()
            await vi.waitFor(() => expect(state.current.current?.phase).toBe('recording'), { timeout: 5000, interval: 5 })
            expect(Date.now() - from).toBeGreaterThanOrEqual(450)
            await freed()

            expect(finishes()).toHaveLength(1)
            expect(finishes()[0]).toMatchObject({ update: { testResultStatus: 'ERROR', resultMessage: expect.stringContaining('did not '
                + 'stop within 0.5 s') as string } })
            expect(isAlive(toolStart().pid)).toBe(false)
            expect(log).toContainEqual(expect.stringMatching(/^warn The tool of test 123 is killed \(process \d+ and what it started\)$/))
        })

        it('aborting: a second abort changes nothing; the tool that ends by itself meanwhile gives its outcome', async () => {
            await make()
            testWith({ steps: 8, stepMs: 40, onAbort: 'ignore', reply: 'exit', exitAtStep: 4 })
            await start()
            await vi.waitFor(() => expect(state.current.current?.progress?.step).toBe(1), { timeout: 5000, interval: 5 })

            expect(abort()).toEqual({ data: { testId: TEST, phase: 'aborting' } })
            expect(abort()).toEqual({ data: { testId: TEST, phase: 'aborting' } })
            await freed()

            expect(finishes()).toEqual([expect.objectContaining({
                update: expect.objectContaining({
                    testResultStatus: 'ERROR',
                    resultMessage: `The tool of family Fake ended during test ${TEST} without a reply (exit code 3). ${UNKNOWN}`,
                }) as unknown,
            })])
            expect(log.filter((line) => line.includes('is aborted: the tool has'))).toHaveLength(1)
        })

        it('recording: nothing more to do', async () => {
            await make()
            let answer!: () => void
            db.answer(FINISH, () => new Promise((done) => {
                answer = () => done(dbReply('UpdateSvtTestFinishReply', EpicKafkaReplyStatus.Success, { entity: {} }))
            }))
            await start()
            await vi.waitFor(() => expect(state.current.current?.phase).toBe('recording'), { timeout: 5000, interval: 5 })

            expect(abort()).toEqual({ data: { testId: TEST, phase: 'recording' } })
            expect(abort()).toEqual({ data: { testId: TEST, phase: 'recording' } })
            expect(state.current.current?.phase).toBe('recording')
            answer()
            await freed()
            expect(finishes()).toHaveLength(1)
            expect(state.current.last).toMatchObject({ resultStatus: 'SUCCESS' })
        })

    })

    // THE STOP, THE RELEASE

    describe('the stop of the agent and the release of the setup', () => {

        it('the stop aborts the running test, waits for its outcome and records it, then resolves', async () => {
            await make()
            testWith({ steps: 100, stepMs: 30 })
            await start()
            await vi.waitFor(() => expect(state.current.current?.phase).toBe('running'), { timeout: 5000, interval: 5 })

            await runs.stop()

            expect(runs.inSlot).toBeNull()
            expect(finishes()[0]).toMatchObject({ update: { testResultStatus: 'CANCELLED' } })
            expect(state.current.last).toMatchObject({ testId: TEST, resultStatus: 'CANCELLED' })
            expect(isAlive(toolStart().pid)).toBe(false)
            expect(existsSync(join(resultsDir, 'current.json'))).toBe(false)
        })

        it('the stop tries the finish once; when it fails, current.json keeps the outcome and the slot stays', async () => {
            await make()
            testWith({ steps: 100, stepMs: 30 })
            db.answer(FINISH, () => Promise.reject(new Error('The DB agent did not answer within 5000 ms')))
            await start()
            await vi.waitFor(() => expect(state.current.current?.phase).toBe('running'), { timeout: 5000, interval: 5 })

            await runs.stop()

            expect(finishes()).toHaveLength(1)
            expect(runs.inSlot?.testId).toBe(TEST)
            expect(state.current.current?.phase).toBe('recording')
            expect(JSON.parse(readFileSync(join(resultsDir, 'current.json'), 'utf8'))).toMatchObject({
                testId: TEST,
                outcome: { resultStatus: 'CANCELLED', message: expect.stringMatching(/^Run CANCELLED: after step/) as string },
            })
            expect(isAlive(toolStart().pid)).toBe(false)
        })

        it('the stop while the finish is retried: one more try, and no more', async () => {
            await make()
            db.answer(FINISH, () => Promise.reject(new Error('no answer')))
            await start()
            await vi.waitFor(() => expect(finishes().length).toBeGreaterThanOrEqual(2), { timeout: 5000, interval: 5 })

            const before = finishes().length
            await runs.stop()
            await sleep(300)

            expect(finishes().length).toBe(before + 1)
            expect(runs.inSlot?.outcome).toMatchObject({ resultStatus: 'SUCCESS' })
        })

        it('the stop while a StartTest checks its test: it is refused and records no start', async () => {
            await make()
            let answer!: () => void
            db.answer('GetSvtTestProcessingData', () => new Promise((done) => {
                const entity = fakeProcessingData()
                answer = () => done(dbReply('GetSvtTestProcessingDataReply', EpicKafkaReplyStatus.Success, { entity }))
            }))
            const pending = start()
            await sleep(10)

            const stopped = runs.stop()
            answer()

            expect(await pending).toEqual(STOPPING)
            await stopped
            expect(db.writes).toEqual([])
            expect(runs.inSlot).toBeNull()
        })

        it('the stop while the start is being recorded: the test is cancelled before it starts, and recorded', async () => {
            await make()
            let answer!: () => void
            db.answer(START, () => new Promise((done) => {
                answer = () => done(dbReply('UpdateSvtTestStartReply', EpicKafkaReplyStatus.Success, { entity: {} }))
            }))
            const pending = start()
            await vi.waitFor(() => expect(db.writes).toHaveLength(1), { timeout: 2000, interval: 5 })

            const stopped = runs.stop()
            answer()

            expect(await pending).toMatchObject({ data: { testId: TEST } })
            await stopped
            expect(finishes()[0]).toMatchObject({ update: { testResultStatus: 'CANCELLED', resultMessage: 'Cancelled before the test '
                + 'started' } })
            expect(runs.inSlot).toBeNull()
        })

        it('active again while the one try after a release is on its way: when it fails, the finish is tried again at once', async () => {
            await make()
            testWith({ steps: 100, stepMs: 30 })
            let fail!: () => void
            db.answer(FINISH, (request) => finishes().length === 1
                ? new Promise((_, reject) => {
                    fail = () => reject(new Error('The DB agent did not answer within 5000 ms'))
                })
                : dbReply('UpdateSvtTestFinishReply', EpicKafkaReplyStatus.Success, { entity: { id: request.data['id'] } }))
            await start()
            await vi.waitFor(() => expect(state.current.current?.phase).toBe('running'), { timeout: 5000, interval: 5 })

            instance.assigned([])
            await vi.waitFor(() => expect(finishes()).toHaveLength(1), { timeout: 5000, interval: 5 })
            // Active again while the try is on its way: onActive finds the test busy.
            instance.assigned([0])
            expect(runs.inSlot?.working).toBe(true)
            fail()

            await freed()
            expect(finishes()).toHaveLength(2)
            expect(state.current.last).toMatchObject({ testId: TEST, resultStatus: 'CANCELLED' })
            expect(await start(TEST + 1)).toMatchObject({ status: 'NotFound' })
        })

        it('an instance that gives the setup up aborts its test and records it; failed, it keeps it until it is active again', async () => {
            await make()
            testWith({ steps: 100, stepMs: 30 })
            let up = false
            db.answer(FINISH, (request) => up
                ? dbReply('UpdateSvtTestFinishReply', EpicKafkaReplyStatus.Success, { entity: { id: request.data['id'] } })
                : Promise.reject(new Error('no answer')))
            await start()
            await vi.waitFor(() => expect(state.current.current?.phase).toBe('running'), { timeout: 5000, interval: 5 })

            // Another instance takes the partition: this one becomes standby and gives the setup up.
            instance.assigned([])
            await vi.waitFor(() => expect(runs.inSlot?.working).toBe(false), { timeout: 5000, interval: 10 })

            expect(finishes()).toHaveLength(1)
            expect(runs.inSlot?.outcome?.resultStatus).toBe('CANCELLED')
            expect(isAlive(toolStart().pid)).toBe(false)
            expect(JSON.parse(readFileSync(join(resultsDir, 'current.json'), 'utf8')))
                .toMatchObject({ outcome: { resultStatus: 'CANCELLED' } })

            up = true
            instance.assigned([0])
            await freed()
            expect(finishes()).toHaveLength(2)
            expect(state.current.last).toMatchObject({ testId: TEST, resultStatus: 'CANCELLED' })
            expect(existsSync(join(resultsDir, 'current.json'))).toBe(false)
        })

    })

    // THE START WITH current.json

    describe('the start with current.json', () => {

        const LEFT = {
            testId: 77,
            family: 'Fake',
            testType: 'Run',
            outputDir: '',
            acceptedAt: '2026-12-12T09:00:00.000Z',
            userId: 4,
        }

        /** The fake DB of a start: the setup, and test 77 that was left. */
        function dbWithLeftTest(): SvtTestProcessingAgentFakeDbClient {
            const client = new SvtTestProcessingAgentFakeDbClient()
            client.setSetup(fakeTestSetup())
            const base = fakeProcessingData()
            client.setTest({ ...base, test: { ...base.test, id: 77, startedAt: LEFT.acceptedAt } })
            return client
        }

        function leave(file: Record<string, unknown>, result?: Record<string, unknown>): void {
            const dir = join(resultsDir, 'test-77')
            mkdirSync(dir, { recursive: true })
            writeFileSync(join(resultsDir, 'current.json'), JSON.stringify({ ...LEFT, outputDir: dir, ...file }))
            if (result) {
                writeFileSync(join(dir, 'result.json'), JSON.stringify(result))
            }
        }

        it('takes the slot with the test in recording, and records the outcome of result.json once active with the DB ready', async () => {
            leave({}, { resultStatus: 'CANCELLED', message: 'Run CANCELLED: after step 2 of 9', finishedAt: '2026-12-12T09:00:03.000Z' })
            db = dbWithLeftTest()
            db.ready = false
            await make({ active: false, keepDb: true })

            expect(state.current.current).toEqual({
                testId: 77, userId: 4, family: 'Fake', testType: 'Run', phase: 'recording', acceptedAt: LEFT.acceptedAt, progress: null,
            })
            expect(await start()).toMatchObject({ status: 'Unavailable' })
            instance.assigned([0])
            expect(await start()).toEqual({ ...BUSY, message: `Test setup ${SETUP} runs test 77: wait until it has ended, or abort it` })
            await sleep(100)
            expect(db.writes).toEqual([])

            db.ready = true
            await freed()

            expect(db.writes).toEqual([[FINISH, {
                id: 77,
                update: {
                    finishedAt: '2026-12-12T09:00:03.000Z',
                    pathToResult: join(resultsDir, 'test-77'),
                    testResultStatus: 'CANCELLED',
                    resultMessage: 'Run CANCELLED: after step 2 of 9',
                },
            }]])
            expect(state.current.last).toEqual({
                testId: 77,
                resultStatus: 'CANCELLED',
                message: 'Run CANCELLED: after step 2 of 9',
                finishedAt: '2026-12-12T09:00:03.000Z',
            })
            expect(existsSync(join(resultsDir, 'current.json'))).toBe(false)
        })

        it('waits for result.json at most the longest grace time plus abortExtraMs, then records ERROR: the agent stopped', async () => {
            leave({})
            db = dbWithLeftTest()
            await make({ keepDb: true, active: false })
            const from = Date.now()
            instance.assigned([0])

            await freed()

            // The grace of the fake is 0.2 s, abortExtraMs 0.3 s.
            expect(Date.now() - from).toBeGreaterThanOrEqual(450)
            expect(db.writes).toEqual([[FINISH, {
                id: 77,
                update: {
                    finishedAt: expect.any(String) as string,
                    pathToResult: join(resultsDir, 'test-77'),
                    testResultStatus: 'ERROR',
                    resultMessage: `The agent stopped during test 77. ${UNKNOWN}`,
                },
            }]])
        })

        it('waits at least the abort time that current.json keeps, when it is longer than that of the tools now', async () => {
            leave({ abortLimitMs: 1200 })
            db = dbWithLeftTest()
            await make({ keepDb: true, active: false })
            const from = Date.now()
            instance.assigned([0])

            await freed()

            expect(Date.now() - from).toBeGreaterThanOrEqual(1150)
            const resultMessage = `The agent stopped during test 77. ${UNKNOWN}`
            expect(db.writes).toEqual([[FINISH, expect.objectContaining({
                update: expect.objectContaining({ testResultStatus: 'ERROR', resultMessage }) as unknown,
            }) as unknown]])
        })

        it('released while it waits for result.json and active again at once: it waits again, and records', async () => {
            leave({})
            db = dbWithLeftTest()
            await make({ keepDb: true, active: false, settings: { abortExtraMs: 3000 } })
            instance.assigned([0])
            await sleep(100)

            instance.assigned([])
            instance.assigned([0])
            await sleep(100)

            expect(runs.inSlot?.working).toBe(true)
            writeFileSync(join(resultsDir, 'test-77', 'result.json'), JSON.stringify({ resultStatus: 'CANCELLED', message: 'later' }))
            await freed()
            const update = expect.objectContaining({ resultMessage: 'later' }) as unknown
            expect(db.writes).toEqual([[FINISH, expect.objectContaining({ update }) as unknown]])
        })

        it('released while it waits for result.json, active again later: it waits again from then on, and records', async () => {
            leave({})
            db = dbWithLeftTest()
            await make({ keepDb: true, active: false, settings: { abortExtraMs: 3000 } })
            instance.assigned([0])
            await sleep(100)

            instance.assigned([])
            await vi.waitFor(() => expect(runs.inSlot?.working).toBe(false), { timeout: 2000, interval: 5 })
            instance.assigned([0])

            expect(runs.inSlot?.working).toBe(true)
            writeFileSync(join(resultsDir, 'test-77', 'result.json'), JSON.stringify({ resultStatus: 'CANCELLED', message: 'later' }))
            await freed()
            expect(db.writes).toHaveLength(1)
        })

        it('takes a result.json that comes while it waits', async () => {
            leave({})
            db = dbWithLeftTest()
            await make({ keepDb: true, active: false, settings: { abortExtraMs: 3000 } })
            const from = Date.now()
            instance.assigned([0])
            await sleep(300)
            writeFileSync(join(resultsDir, 'test-77', 'result.json'), JSON.stringify({ resultStatus: 'CANCELLED', message: 'late' }))

            await freed()

            expect(Date.now() - from).toBeLessThan(2000)
            expect(db.writes[0][1]).toMatchObject({ update: { testResultStatus: 'CANCELLED', resultMessage: 'late' } })
        })

        it('records the outcome that current.json keeps, without waiting', async () => {
            const message = 'The start of test 77 could not be confirmed: the test does not run'
            leave({ outcome: { resultStatus: 'ERROR', message, finishedAt: '2026-12-12T09:00:01.000Z' } })
            db = dbWithLeftTest()
            await make({ keepDb: true })

            await freed()

            expect(db.writes).toEqual([[FINISH, {
                id: 77,
                update: {
                    finishedAt: '2026-12-12T09:00:01.000Z',
                    pathToResult: join(resultsDir, 'test-77'),
                    testResultStatus: 'ERROR',
                    resultMessage: 'The start of test 77 could not be confirmed: the test does not run',
                },
            }]])
        })

        it('renames a current.json that cannot be read, and the setup is free', async () => {
            for (const text of ['{"testId": 77', '{"testId": "77"}', '[]']) {
                writeFileSync(join(resultsDir, 'current.json'), text)
                await make()
                expect(runs.inSlot, text).toBeNull()
                expect(state.current.current).toBeNull()
                const names = readdirSync(resultsDir)
                expect(names.filter((name) => name === 'current.json')).toEqual([])
                const broken = /^current\.broken-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.json$/
                expect(names.filter((name) => broken.test(name)).length).toBeGreaterThan(0)
                expect(log).toContainEqual(
                    expect.stringMatching(/^error current\.json cannot be read \(.*\): it is renamed to current\.broken-.*\.json/),
                )
                await runs.stop()
                for (const name of names) {
                    rmSync(join(resultsDir, name), { recursive: true, force: true })
                }
                await sleep(2)
            }
            await make()
            expect(await start()).toMatchObject({ data: { testId: TEST } })
            await freed()
        })

    })

    it('every state of a run fits the contract', async () => {
        await make()
        testWith({ steps: 3, stepMs: 20 })
        const problems: string[] = []
        state.onChange(() => problems.push(...shapeOfState.problems(state.snapshot(), 'state')))

        await start()
        await freed()

        expect(problems).toEqual([])
        expect(currents.length).toBeGreaterThan(4)
        expect(EpicTestProcessingPhase.Recording).toBe('recording')
    })

})
