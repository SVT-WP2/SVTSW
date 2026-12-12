// @vitest-environment node
import { chmodSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { prepareSvtTestProcessingAgentResultsDir } from '../modules/run'

import {
    createSvtTestProcessingAgentConfig,
    getSvtTestProcessingAgentLogLevels,
    validateSvtTestProcessingAgentEnv,
} from './svt-test-processing-agent-config.factory'
import { svtTestProcessingAgentToolsOf } from './svt-test-processing-agent-env.models'


const COMPLETE_ENV: Record<string, string> = {
    SVT_TEST_PROCESSING_AGENT_SETUP_ID: '7',
    SVT_TEST_PROCESSING_AGENT_KAFKA_BROKER: 'kafka.example:9085',
    SVT_TEST_PROCESSING_AGENT_HTTP_PORT: '7777',
    SVT_TEST_PROCESSING_AGENT_STATE_INTERVAL_MS: '2000',
    SVT_TEST_PROCESSING_AGENT_DB_TIMEOUT_MS: '3000',
    SVT_TEST_PROCESSING_AGENT_SETUP_READ_MS: '2500',
    SVT_TEST_PROCESSING_AGENT_LOGGER_TERM_VERBOSITY: 'VERBOSE',
    SVT_TEST_PROCESSING_AGENT_TOOLS: '{"Dummy": ["dummytool"], "Alpha": ["python", "-m", "alphatool"]}',
    SVT_TEST_PROCESSING_AGENT_RESULTS_DIR: '/var/lib/svt-tests/results/',
    SVT_TEST_PROCESSING_AGENT_TOOL_LOG_LEVEL: 'DEBUG',
    APP_VERSION: '0.1.0-test',
}

const REQUIRED_ENV: Record<string, string> = {
    SVT_TEST_PROCESSING_AGENT_SETUP_ID: '1',
    SVT_TEST_PROCESSING_AGENT_KAFKA_BROKER: 'localhost:9085',
    SVT_TEST_PROCESSING_AGENT_TOOLS: '{}',
    SVT_TEST_PROCESSING_AGENT_RESULTS_DIR: '/data/results',
}

const omit = (env: Record<string, string>, ...keys: string[]): Record<string, string> =>
    Object.fromEntries(Object.entries(env).filter(([key]) => !keys.includes(key)))

function errorOf(env: Record<string, string>): string {
    try {
        createSvtTestProcessingAgentConfig(env)
    }
    catch (error) {
        return (error as Error).message
    }
    return ''
}

describe('createSvtTestProcessingAgentConfig', () => {

    it('maps a complete environment onto the typed configuration', () => {
        expect(createSvtTestProcessingAgentConfig(COMPLETE_ENV)).toEqual({
            testSetupId: 7,
            httpPort: 7777,
            stateIntervalMs: 2000,
            dbTimeoutMs: 3000,
            setupReadMs: 2500,
            tools: [
                { family: 'Alpha', words: ['python', '-m', 'alphatool'] },
                { family: 'Dummy', words: ['dummytool'] },
            ],
            // Resolved: on Windows an absolute path without a drive gets the drive of the working directory.
            resultsDir: resolve('/var/lib/svt-tests/results'),
            toolLogLevel: 'DEBUG',
            logLevels: ['error', 'warn', 'log', 'verbose'],
            kafka: { brokers: ['kafka.example:9085'] },
            version: '0.1.0-test',
        })
    })

    it('applies the defaults of the optional variables', () => {
        const config = createSvtTestProcessingAgentConfig(REQUIRED_ENV)

        expect(config).toEqual({
            testSetupId: 1,
            httpPort: 7696,
            stateIntervalMs: 5000,
            dbTimeoutMs: 5000,
            setupReadMs: 30000,
            tools: [],
            resultsDir: resolve('/data/results'),
            toolLogLevel: 'INFO',
            logLevels: ['error', 'warn', 'log'],
            kafka: { brokers: ['localhost:9085'] },
            version: 'local',
        })
    })

    it('takes each variable with a range at both of its ends', () => {
        const ends: [string, string, keyof ReturnType<typeof createSvtTestProcessingAgentConfig>][] = [
            ['SVT_TEST_PROCESSING_AGENT_SETUP_ID', '1', 'testSetupId'],
            ['SVT_TEST_PROCESSING_AGENT_SETUP_ID', '2147483647', 'testSetupId'],
            ['SVT_TEST_PROCESSING_AGENT_HTTP_PORT', '1', 'httpPort'],
            ['SVT_TEST_PROCESSING_AGENT_HTTP_PORT', '65535', 'httpPort'],
            ['SVT_TEST_PROCESSING_AGENT_STATE_INTERVAL_MS', '1000', 'stateIntervalMs'],
            ['SVT_TEST_PROCESSING_AGENT_STATE_INTERVAL_MS', '10000', 'stateIntervalMs'],
            ['SVT_TEST_PROCESSING_AGENT_DB_TIMEOUT_MS', '100', 'dbTimeoutMs'],
            ['SVT_TEST_PROCESSING_AGENT_DB_TIMEOUT_MS', '60000', 'dbTimeoutMs'],
            ['SVT_TEST_PROCESSING_AGENT_SETUP_READ_MS', '1000', 'setupReadMs'],
            ['SVT_TEST_PROCESSING_AGENT_SETUP_READ_MS', '600000', 'setupReadMs'],
        ]
        for (const [key, value, field] of ends) {
            expect(createSvtTestProcessingAgentConfig({ ...COMPLETE_ENV, [key]: value })[field], `${key}=${value}`).toBe(Number(value))
        }
    })

    it('trims the setup id and the broker', () => {
        const config = createSvtTestProcessingAgentConfig({
            ...COMPLETE_ENV,
            SVT_TEST_PROCESSING_AGENT_SETUP_ID: ' 12 ',
            SVT_TEST_PROCESSING_AGENT_KAFKA_BROKER: ' k:1 ',
        })

        expect(config.testSetupId).toBe(12)
        expect(config.kafka.brokers).toEqual(['k:1'])
    })

    it('takes the version of npm when APP_VERSION is not set', () => {
        expect(createSvtTestProcessingAgentConfig({ ...omit(COMPLETE_ENV, 'APP_VERSION'), npm_package_version: '0.1.0' }).version)
            .toBe('0.1.0')
    })

    it('refuses each wrong value and names its variable', () => {
        const wrong: [string, string | undefined][] = [
            ['SVT_TEST_PROCESSING_AGENT_SETUP_ID', undefined],
            ['SVT_TEST_PROCESSING_AGENT_SETUP_ID', ''],
            ['SVT_TEST_PROCESSING_AGENT_SETUP_ID', '   '],
            ['SVT_TEST_PROCESSING_AGENT_SETUP_ID', '0'],
            ['SVT_TEST_PROCESSING_AGENT_SETUP_ID', '-1'],
            ['SVT_TEST_PROCESSING_AGENT_SETUP_ID', '2147483648'],
            ['SVT_TEST_PROCESSING_AGENT_SETUP_ID', '07'],
            ['SVT_TEST_PROCESSING_AGENT_SETUP_ID', '7.0'],
            ['SVT_TEST_PROCESSING_AGENT_SETUP_ID', '1e3'],
            ['SVT_TEST_PROCESSING_AGENT_SETUP_ID', '0x10'],
            ['SVT_TEST_PROCESSING_AGENT_SETUP_ID', 'bench'],
            ['SVT_TEST_PROCESSING_AGENT_KAFKA_BROKER', undefined],
            ['SVT_TEST_PROCESSING_AGENT_KAFKA_BROKER', 'localhost'],
            ['SVT_TEST_PROCESSING_AGENT_KAFKA_BROKER', 'localhost:0'],
            ['SVT_TEST_PROCESSING_AGENT_KAFKA_BROKER', 'localhost:99999'],
            ['SVT_TEST_PROCESSING_AGENT_KAFKA_BROKER', 'a:1,b:2'],
            ['SVT_TEST_PROCESSING_AGENT_HTTP_PORT', 'eighty'],
            ['SVT_TEST_PROCESSING_AGENT_HTTP_PORT', '0'],
            ['SVT_TEST_PROCESSING_AGENT_HTTP_PORT', '70000'],
            ['SVT_TEST_PROCESSING_AGENT_STATE_INTERVAL_MS', '999'],
            ['SVT_TEST_PROCESSING_AGENT_STATE_INTERVAL_MS', '10001'],
            ['SVT_TEST_PROCESSING_AGENT_STATE_INTERVAL_MS', '1500.5'],
            ['SVT_TEST_PROCESSING_AGENT_DB_TIMEOUT_MS', '99'],
            ['SVT_TEST_PROCESSING_AGENT_DB_TIMEOUT_MS', '60001'],
            ['SVT_TEST_PROCESSING_AGENT_DB_TIMEOUT_MS', 'soon'],
            ['SVT_TEST_PROCESSING_AGENT_SETUP_READ_MS', '999'],
            ['SVT_TEST_PROCESSING_AGENT_SETUP_READ_MS', '600001'],
            ['SVT_TEST_PROCESSING_AGENT_SETUP_READ_MS', 'often'],
            ['SVT_TEST_PROCESSING_AGENT_LOGGER_TERM_VERBOSITY', 'LOUD'],
            ['SVT_TEST_PROCESSING_AGENT_TOOLS', undefined],
            ['SVT_TEST_PROCESSING_AGENT_TOOLS', ''],
            ['SVT_TEST_PROCESSING_AGENT_RESULTS_DIR', undefined],
            ['SVT_TEST_PROCESSING_AGENT_RESULTS_DIR', ''],
            ['SVT_TEST_PROCESSING_AGENT_RESULTS_DIR', 'results'],
            ['SVT_TEST_PROCESSING_AGENT_RESULTS_DIR', './results'],
            ['SVT_TEST_PROCESSING_AGENT_TOOL_LOG_LEVEL', 'TRACE'],
            ['SVT_TEST_PROCESSING_AGENT_TOOL_LOG_LEVEL', 'info'],
        ]
        for (const [key, value] of wrong) {
            const env = value === undefined ? omit(COMPLETE_ENV, key) : { ...COMPLETE_ENV, [key]: value }
            expect(errorOf(env), `${key}=${String(value)}`).toContain(key)
        }
    })

    it('takes an empty object of tools: the instance runs no test', () => {
        expect(createSvtTestProcessingAgentConfig({ ...COMPLETE_ENV, SVT_TEST_PROCESSING_AGENT_TOOLS: '{}' }).tools).toEqual([])
    })

    it('refuses tools that are not JSON, not an object, a command that is not a list of words, or a wrong family', () => {
        const rule = 'SVT_TEST_PROCESSING_AGENT_TOOLS must be a JSON object from a test family to the command line of its tool, '
            + 'as a list of words, for example {"Dummy": ["dummytool"]}'
        const cases: [string, string][] = [
            ['dummytool', 'it is not JSON'],
            ['{"Dummy": "dummytool"', 'it is not JSON'],
            ['["dummytool"]', 'it is not a JSON object'],
            ['null', 'it is not a JSON object'],
            ['"dummytool"', 'it is not a JSON object'],
            ['{"Dummy": "dummytool"}', 'the command of "Dummy" is not a list of words, each a text that is not empty'],
            ['{"Dummy": []}', 'the command of "Dummy" is not a list of words, each a text that is not empty'],
            ['{"Dummy": ["python", 3]}', 'the command of "Dummy" is not a list of words, each a text that is not empty'],
            ['{"Dummy": ["python", ""]}', 'the command of "Dummy" is not a list of words, each a text that is not empty'],
            ['{"Dummy": [["dummytool"]]}', 'the command of "Dummy" is not a list of words, each a text that is not empty'],
            ['{"": ["dummytool"]}', 'the family "" must be 1 to 100 characters long, without spaces at its start or end'],
            ['{" Dummy": ["dummytool"]}', 'the family " Dummy" must be 1 to 100 characters long, without spaces at its start or end'],
            [`{"${'F'.repeat(101)}": ["x"]}`, `the family "${'F'.repeat(101)}" must be 1 to 100 characters long`],
        ]
        for (const [value, why] of cases) {
            expect(errorOf({ ...COMPLETE_ENV, SVT_TEST_PROCESSING_AGENT_TOOLS: value }), value).toContain(`${rule}: ${why}`)
        }
    })

    it('keeps the words of a command as they are, and sorts the tools by family', () => {
        const config = createSvtTestProcessingAgentConfig({
            ...COMPLETE_ENV,
            SVT_TEST_PROCESSING_AGENT_TOOLS: '{"b": ["C:\\\\Program Files\\\\tool.exe", " --a b "], "B": ["x"], "a": ["y"]}',
        })

        expect(config.tools).toEqual([
            { family: 'B', words: ['x'] },
            { family: 'a', words: ['y'] },
            { family: 'b', words: ['C:\\Program Files\\tool.exe', ' --a b '] },
        ])
    })

    it('resolves a program given by a relative path against the working directory; a bare name and an absolute path stay', () => {
        const AGENT_FOLDER = resolve('/opt/svt/agent')
        const toolsOf = (words: string[]) => {
            const read = svtTestProcessingAgentToolsOf(JSON.stringify({ Dummy: words }), AGENT_FOLDER)
            return 'tools' in read ? read.tools[0].words : read.error
        }

        expect(toolsOf(['../TestTools/Dummy/.venv/bin/dummytool', 'x/y']))
            .toEqual([resolve(AGENT_FOLDER, '../TestTools/Dummy/.venv/bin/dummytool'), 'x/y'])
        expect(toolsOf(['./bin/dummytool'])).toEqual([resolve(AGENT_FOLDER, 'bin', 'dummytool')])
        expect(toolsOf(['dummytool', '../not-the-program'])).toEqual(['dummytool', '../not-the-program'])
        expect(toolsOf(['/usr/local/bin/python3.12', '-m', 'dummytool'])).toEqual(['/usr/local/bin/python3.12', '-m', 'dummytool'])
        const tools = '{"Dummy": ["venv/bin/dummytool"]}'
        const config = createSvtTestProcessingAgentConfig({ ...COMPLETE_ENV, SVT_TEST_PROCESSING_AGENT_TOOLS: tools })
        expect(config.tools)
            .toEqual([{ family: 'Dummy', words: [join(process.cwd(), 'venv', 'bin', 'dummytool')] }])
    })

    it('says what the results folder must be', () => {
        expect(errorOf({ ...COMPLETE_ENV, SVT_TEST_PROCESSING_AGENT_RESULTS_DIR: 'results' }))
            .toContain('SVT_TEST_PROCESSING_AGENT_RESULTS_DIR must be an absolute path')
    })

    it('says what a setup id must be', () => {
        expect(errorOf({ ...COMPLETE_ENV, SVT_TEST_PROCESSING_AGENT_SETUP_ID: 'bench' }))
            .toContain('SVT_TEST_PROCESSING_AGENT_SETUP_ID must be the id of a test setup: an integer from 1 to 2147483647')
    })

    it('lists every wrong variable in one error', () => {
        const message = errorOf(omit(COMPLETE_ENV, 'SVT_TEST_PROCESSING_AGENT_SETUP_ID', 'SVT_TEST_PROCESSING_AGENT_KAFKA_BROKER'))

        expect(message).toContain('SVT_TEST_PROCESSING_AGENT_SETUP_ID')
        expect(message).toContain('SVT_TEST_PROCESSING_AGENT_KAFKA_BROKER')
    })

    it('ignores variables it does not know', () => {
        expect(() => createSvtTestProcessingAgentConfig({ ...COMPLETE_ENV, PATH: '/usr/bin', NODE_ENV: 'test' })).not.toThrow()
    })

})

describe('prepareSvtTestProcessingAgentResultsDir', () => {

    let root: string

    beforeEach(() => {
        root = mkdtempSync(join(tmpdir(), 'svt-tpa-config-'))
    })

    afterEach(() => {
        chmodSync(root, 0o700)
        rmSync(root, { recursive: true, force: true })
    })

    it('makes a missing folder with its parents, and leaves nothing in it', () => {
        const folder = join(root, 'a', 'b', 'results')

        prepareSvtTestProcessingAgentResultsDir(folder)

        expect(existsSync(folder)).toBe(true)
        expect(readdirSync(folder)).toEqual([])
    })

    it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
        'ends the start with a message that names the variable when the folder cannot be written',
        () => {
            chmodSync(root, 0o500)

            expect(() => prepareSvtTestProcessingAgentResultsDir(root))
                .toThrow(new RegExp(`^SVT_TEST_PROCESSING_AGENT_RESULTS_DIR: the agent cannot write the folder ${root} \\(EACCES`))
            expect(() => prepareSvtTestProcessingAgentResultsDir(join(root, 'results')))
                .toThrow(/^SVT_TEST_PROCESSING_AGENT_RESULTS_DIR: the agent cannot write the folder .*results \(EACCES/)
        },
    )

    it('ends the start when the path is a file', () => {
        const file = join(root, 'file')
        writeFileSync(file, 'x')

        expect(() => prepareSvtTestProcessingAgentResultsDir(file))
            .toThrow(/^SVT_TEST_PROCESSING_AGENT_RESULTS_DIR: the agent cannot write/)
    })

})

describe('validateSvtTestProcessingAgentEnv', () => {

    it('returns the same object when the environment is valid, and throws when it is not', () => {
        expect(validateSvtTestProcessingAgentEnv(COMPLETE_ENV)).toBe(COMPLETE_ENV)
        expect(() => validateSvtTestProcessingAgentEnv(omit(COMPLETE_ENV, 'SVT_TEST_PROCESSING_AGENT_KAFKA_BROKER')))
            .toThrow(/SVT_TEST_PROCESSING_AGENT_KAFKA_BROKER/)
    })

})

describe('getSvtTestProcessingAgentLogLevels', () => {

    it('maps each verbosity onto an ascending set of Nest levels, STANDARD for a missing or unknown one', () => {
        expect(getSvtTestProcessingAgentLogLevels('PRODUCTION')).toEqual(['error', 'warn'])
        expect(getSvtTestProcessingAgentLogLevels('DEBUG')).toEqual(['error', 'warn', 'log', 'verbose', 'debug'])
        expect(getSvtTestProcessingAgentLogLevels(undefined)).toEqual(['error', 'warn', 'log'])
        expect(getSvtTestProcessingAgentLogLevels('LOUD')).toEqual(['error', 'warn', 'log'])
    })

})
