// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'

import { SvtTestProcessingAgentConfig } from '../../config'
import { shapeOfState } from '../contract'
import { SvtTestProcessingAgentStateService } from '../state'
import { SVT_TEST_PROCESSING_AGENT_TOOL_DEFAULT_SETTINGS } from '../tool'

import { readSvtTestProcessingAgentToolDescribe, runSvtTestProcessingAgentToolDescribe } from './svt-test-processing-agent-tool-describe'
import { SVT_TEST_PROCESSING_AGENT_TOOL_NOT_ASKED, SvtTestProcessingAgentTools } from './svt-test-processing-agent-tools.service'


const FAKE = resolve(__dirname, '../../../test/fake-test-tool/fake-test-tool.mjs')
const fake = (...options: string[]) => [process.execPath, FAKE, ...options]
const COMMAND = (...options: string[]) => `${fake(...options).join(' ')} describe`

/** A command list of a test tool as `describe` prints it, the keys that the agent reads. */
function describeOf(changes: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        tool: 'dummy-tool',
        version: '0.1.0',
        contract: '0.2',
        profiles: ['test/0.1'],
        family: 'Dummy',
        commands: [],
        testTypes: [
            { name: 'SelfCheck', summary: 'Ask each instrument', abortGraceSeconds: 5, testConfig: {}, setupConfig: {} },
            { name: 'VoltageSweep', summary: 'Raise a voltage', abortGraceSeconds: 10, testConfig: {}, setupConfig: {} },
        ],
        ...changes,
    }
}

describe('readSvtTestProcessingAgentToolDescribe', () => {

    it('takes the tool, its version and its test types with name, summary and abortGraceSeconds', () => {
        expect(readSvtTestProcessingAgentToolDescribe('Dummy', describeOf())).toEqual({
            family: 'Dummy',
            tool: 'dummy-tool',
            version: '0.1.0',
            ok: true,
            error: null,
            testTypes: [
                { name: 'SelfCheck', summary: 'Ask each instrument', abortGraceSeconds: 5 },
                { name: 'VoltageSweep', summary: 'Raise a voltage', abortGraceSeconds: 10 },
            ],
        })
        expect(readSvtTestProcessingAgentToolDescribe('Dummy', describeOf({ testTypes: [], tool: 7, version: undefined })))
            .toEqual({ family: 'Dummy', tool: null, version: null, ok: true, error: null, testTypes: [] })
    })

    it('is not ok, with one sentence that says why, for each thing that a test tool must have', () => {
        const type = (changes: Record<string, unknown>) => ({
            testTypes: [{ name: 'Run', summary: 'x', abortGraceSeconds: 1, ...changes }],
        })
        const cases: [Record<string, unknown>, string][] = [
            [{ profiles: undefined }, 'The tool does not have the profile test/0.1 (its profiles: none)'],
            [{ profiles: ['test/0.2', 'wp/0.1'] }, 'The tool does not have the profile test/0.1 (its profiles: test/0.2, wp/0.1)'],
            [{ profiles: 'test/0.1' }, 'The tool does not have the profile test/0.1 (its profiles: none)'],
            [{ family: 'Dummy2' }, 'The tool reports the family "Dummy2", the configuration says "Dummy"'],
            [{ family: undefined }, 'The tool reports no family, the configuration says "Dummy"'],
            [{ testTypes: undefined }, 'The tool has no list of test types (testTypes)'],
            [{ testTypes: { VoltageSweep: {} } }, 'The tool has no list of test types (testTypes)'],
            [{ testTypes: ['VoltageSweep'] }, 'Test type 1 of the tool is not an object'],
            [type({ name: '' }), 'Test type 1 of the tool has no name'],
            [type({ name: undefined }), 'Test type 1 of the tool has no name'],
            [type({ summary: undefined }), 'The test type "Run" of the tool has no summary'],
            [type({ abortGraceSeconds: undefined }), 'The test type "Run" of the tool has no abortGraceSeconds that is a number of 0 or '
                + 'more'],
            [type({ abortGraceSeconds: -1 }), 'The test type "Run" of the tool has no abortGraceSeconds that is a number of 0 or more'],
            [type({ abortGraceSeconds: '10' }), 'The test type "Run" of the tool has no abortGraceSeconds that is a number of 0 or more'],
            [{ testTypes: [{ name: 'Run', summary: 'x', abortGraceSeconds: 1 }, { name: 'Run', summary: 'y', abortGraceSeconds: 2 }] },
                'The tool has the test type "Run" twice'],
        ]
        for (const [changes, error] of cases) {
            const tool = readSvtTestProcessingAgentToolDescribe('Dummy', describeOf(changes))
            expect(tool, error).toEqual({ family: 'Dummy', tool: 'dummy-tool', version: '0.1.0', ok: false, error, testTypes: [] })
        }
    })

})

describe('runSvtTestProcessingAgentToolDescribe', () => {

    it('gives the one JSON object that describe prints', async () => {
        const result = await runSvtTestProcessingAgentToolDescribe(fake('--family=Dummy'), process.env, 5000).result

        expect(result).toMatchObject({ document: { tool: 'fake-test-tool', family: 'Dummy', profiles: ['test/0.1'] } })
    })

    it('says why there is none: the exit code and the last line of its error output, the time, not one object, no program', async () => {
        const cases: [string[], string][] = [
            [fake('--describe=fail'), `${COMMAND('--describe=fail')} ended with exit code 1: fake-test-tool: describe failed on purpose`],
            [fake('--describe=slow'), `${COMMAND('--describe=slow')} did not end within 0.5 s`],
            [fake('--describe=garbage'), `${COMMAND('--describe=garbage')} printed something that is not one JSON object`],
            [fake('--describe=two'), `${COMMAND('--describe=two')} printed something that is not one JSON object`],
            [['/nonexistent/tool'], '/nonexistent/tool describe could not be started: the program /nonexistent/tool was not found: check '
                + 'SVT_TEST_PROCESSING_AGENT_TOOLS'],
        ]
        for (const [words, error] of cases) {
            expect(await runSvtTestProcessingAgentToolDescribe(words, process.env, 500).result, error).toEqual({ error })
        }
    })

    it('ends early when it is stopped', async () => {
        const run = runSvtTestProcessingAgentToolDescribe(fake('--describe=slow'), process.env, 10_000)

        run.cancel()

        expect(await run.result).toEqual({ error: `${COMMAND('--describe=slow')} was stopped: the agent stops` })
    })

})

describe('SvtTestProcessingAgentTools', () => {

    let state: SvtTestProcessingAgentStateService
    let tools: SvtTestProcessingAgentTools
    let folder: string

    function make(entries: Record<string, string[]>): SvtTestProcessingAgentTools {
        const config = new ConfigService<SvtTestProcessingAgentConfig, true>({
            testSetupId: 7,
            version: '0.1.0',
            tools: Object.entries(entries).map(([family, words]) => ({ family, words })).sort((a, b) => a.family < b.family ? -1 : 1),
        })
        state = new SvtTestProcessingAgentStateService(config)
        const settings = { ...SVT_TEST_PROCESSING_AGENT_TOOL_DEFAULT_SETTINGS, describeTimeoutMs: 3000 }
        tools = new SvtTestProcessingAgentTools(config, state, settings)
        return tools
    }

    beforeEach(() => {
        folder = mkdtempSync(join(tmpdir(), 'svt-tpa-tools-'))
        vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
        vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    })

    afterEach(() => {
        tools.stop()
        rmSync(folder, { recursive: true, force: true })
        vi.restoreAllMocks()
    })

    it('shows every family of the configuration in the state, sorted, not ok until its describe has ended', () => {
        make({ Zeta: fake('--family=Zeta'), Alpha: fake('--family=Alpha') })

        expect(state.current.tools).toEqual(['Alpha', 'Zeta'].map((family) => ({
            family, tool: null, version: null, ok: false, error: SVT_TEST_PROCESSING_AGENT_TOOL_NOT_ASKED, testTypes: [],
        })))
        expect(tools.families).toEqual(['Alpha', 'Zeta'])
    })

    it('asks each tool at the start and shows what it said, ok or with the reason; the state fits the contract', async () => {
        make({ Fake: fake('--grace=2.5'), Broken: fake('--family=Other'), Gone: ['/nonexistent/tool'] })

        tools.start()
        await tools.described()

        expect(state.current.tools).toEqual([
            {
                family: 'Broken', tool: 'fake-test-tool', version: '9.9.9', ok: false,
                error: 'The tool reports the family "Other", the configuration says "Broken"', testTypes: [],
            },
            {
                family: 'Fake', tool: 'fake-test-tool', version: '9.9.9', ok: true, error: null,
                testTypes: [
                    { name: 'Other', summary: 'Another test type', abortGraceSeconds: 2.5 },
                    { name: 'Run', summary: 'Runs as its test configuration says', abortGraceSeconds: 2.5 },
                ],
            },
            {
                family: 'Gone', tool: null, version: null, ok: false, testTypes: [],
                error: '/nonexistent/tool describe could not be started: the program /nonexistent/tool was not found: check '
                    + 'SVT_TEST_PROCESSING_AGENT_TOOLS',
            },
        ])
        expect(shapeOfState.problems(state.snapshot(), 'state')).toEqual([])
        expect(tools.longestAbortGraceSeconds).toBe(2.5)
        expect(tools.words('Fake')).toEqual(fake('--grace=2.5'))
        expect(tools.words('Nope')).toBeNull()
    })

    it('has nothing to ask without tools: the state shows none, and described() resolves at once', async () => {
        make({})

        await tools.described()

        expect(state.current.tools).toEqual([])
        expect(tools.longestAbortGraceSeconds).toBe(0)
        expect(await tools.ensure('Dummy')).toBeNull()
    })

    it('asks a tool that is not ok again for a StartTest (ensure), and not a tool that is ok', async () => {
        const answer = join(folder, 'describe')
        writeFileSync(answer, 'no-profile')
        make({ Fake: fake(`--describe-from=${answer}`) })
        tools.start()
        await tools.described()
        expect(state.current.tools[0]).toMatchObject({ ok: false, error: 'The tool does not have the profile test/0.1 (its profiles: '
            + 'none)' })

        writeFileSync(answer, '')
        expect(await tools.ensure('Fake')).toMatchObject({ ok: true, error: null })
        expect(state.current.tools[0]).toMatchObject({ ok: true })

        writeFileSync(answer, 'fail')
        expect(await tools.ensure('Fake')).toMatchObject({ ok: true })
    })

    it('shares one run of describe between two that ask at the same time', async () => {
        const answer = join(folder, 'describe')
        writeFileSync(answer, 'garbage')
        make({ Fake: fake(`--describe-from=${answer}`) })
        tools.start()
        await tools.described()
        writeFileSync(answer, '')

        const [first, second] = await Promise.all([tools.ensure('Fake'), tools.ensure('Fake')])

        expect(first).toEqual(second)
        expect(first).toMatchObject({ ok: true })
    })

    it('asks every tool again every describeRefreshMs, and the state follows', async () => {
        const answer = join(folder, 'describe')
        writeFileSync(answer, '')
        const config = new ConfigService<SvtTestProcessingAgentConfig, true>({
            testSetupId: 7, version: '0.1.0', tools: [{ family: 'Fake', words: fake(`--describe-from=${answer}`) }],
        })
        state = new SvtTestProcessingAgentStateService(config)
        const settings = { ...SVT_TEST_PROCESSING_AGENT_TOOL_DEFAULT_SETTINGS, describeRefreshMs: 200 }
        tools = new SvtTestProcessingAgentTools(config, state, settings)
        tools.start()
        await tools.described()
        expect(state.current.tools[0].ok).toBe(true)

        writeFileSync(answer, 'fail')

        await vi.waitFor(() => expect(state.current.tools[0]).toMatchObject({ ok: false }), { timeout: 3000, interval: 20 })
    })

    it('stops a describe that is on its way, and asks nothing after the stop', async () => {
        make({ Fake: fake('--describe=slow') })
        tools.start()

        tools.stop()
        await tools.described()

        expect(state.current.tools[0]).toMatchObject({ ok: false, error: `${COMMAND('--describe=slow')} was stopped: the agent stops` })
        expect(await tools.ensure('Fake')).toMatchObject({ ok: false })
    })

})
