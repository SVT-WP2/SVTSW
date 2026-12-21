// @vitest-environment node
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { prepareSvtTestProcessingAgentResultsDir } from '../modules/run'
import { SVT_TEST_PROCESSING_AGENT_TOOL_DEFAULT_SETTINGS } from '../modules/tool'

import {
    createSvtTestProcessingAgentConfig,
    getSvtTestProcessingAgentLogLevels,
    validateSvtTestProcessingAgentEnv,
} from './svt-test-processing-agent-config.factory'
import { SVT_TEST_PROCESSING_AGENT_DEFAULT_DB_TIMEOUT_MS } from './svt-test-processing-agent-config.models'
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

/**
 * The files of `deploy/` (#500): the unit of the agent on the computer of a setup and the example of its environment
 * file. systemd reads that file by its own rules (EnvironmentFile=), which this spec does not copy: it reads only the
 * forms on which systemd and a shell agree (a plain value of letters, digits and _ . / : @ % + , = -; a value in single
 * quotes), refuses every other line (also a `$`, which systemd keeps and a shell expands), and passes what it read
 * through the agent's own reader of its variables. The proof with systemd itself is in
 * TestTools/ITS3/docs/poc/progress.md (#500). The longest stop of the agent is counted with the abortGraceSeconds of the
 * ITS3 tool, read from the tool (ABORT_GRACE_SECONDS of TestTools/ITS3/its3tool/steps.py): a change there fails this spec
 * until the unit waits long enough.
 */
describe('the files of deploy/ (the agent on the computer of a setup)', () => {

    const DEPLOY = resolve(__dirname, '..', '..', 'deploy')
    const ITS3_STEPS = resolve(__dirname, '..', '..', '..', 'TestTools', 'ITS3', 'its3tool', 'steps.py')
    const ENV_LINE = /^([A-Z_][A-Z0-9_]*)=(.*)$/
    /** A plain value that systemd and a shell read alike: no space, no quote, no backslash, no `$`, no `#`. */
    const PLAIN_VALUE = /^[A-Za-z0-9_./:@%+,=-]*$/

    /** NAME=value lines in the forms that systemd and a shell read alike; the error names the line that is not one. */
    function readEnvFile(text: string): Record<string, string> {
        const env: Record<string, string> = {}
        text.split('\n').forEach((line, index) => {
            if (line.trim() === '' || line.startsWith('#')) {
                return
            }
            const where = `line ${index + 1}: ${line}`
            const match = ENV_LINE.exec(line)
            if (!match) {
                throw new Error(`${where}: not NAME=value`)
            }
            const [, name, value] = match
            if (value.startsWith('"')) {
                throw new Error(`${where}: a value in double quotes (systemd takes the first two double quotes of the value away)`)
            }
            if (name in env) {
                throw new Error(`${where}: ${name} twice`)
            }
            const quoted = /^'([^']*)'$/.exec(value)
            if (quoted) {
                env[name] = quoted[1]
            }
            else if (PLAIN_VALUE.test(value)) {
                env[name] = value
            }
            else {
                throw new Error(`${where}: a value with a character that a shell reads otherwise than systemd (a space, a quote, a `
                    + 'backslash, $, or # : a comment after a value is a part of it)')
            }
        })
        return env
    }

    const unitLines = (): Map<string, string[]> => {
        const lines = new Map<string, string[]>()
        for (const line of readFileSync(join(DEPLOY, 'svt-test-processing-agent@.service'), 'utf8').split('\n')) {
            const match = /^([A-Za-z]+)=(.*)$/.exec(line)
            if (match) {
                lines.set(match[1], [...lines.get(match[1]) ?? [], match[2]])
            }
        }
        return lines
    }

    it('the example environment file has the forms of the reader, every required variable, and only variables of the agent', () => {
        const env = readEnvFile(readFileSync(join(DEPLOY, 'agent.env.example'), 'utf8'))

        expect(Object.keys(env)).toEqual(expect.arrayContaining(Object.keys(REQUIRED_ENV)))
        for (const name of Object.keys(env)) {
            expect(name.startsWith('SVT_TEST_PROCESSING_AGENT_') || name === 'APP_VERSION', name).toBe(true)
        }
        // The JSON of the tools stands in single quotes (the trap of systemd: the reader refuses double quotes).
        expect(readFileSync(join(DEPLOY, 'agent.env.example'), 'utf8'))
            .toMatch(/^SVT_TEST_PROCESSING_AGENT_TOOLS='\{"ITS3": \[.*\]\}'$/m)
    })

    it('the agent refuses the example as it is, for its empty setup id only', () => {
        const env = readEnvFile(readFileSync(join(DEPLOY, 'agent.env.example'), 'utf8'))

        expect(env.SVT_TEST_PROCESSING_AGENT_SETUP_ID).toBe('')
        const error = errorOf(env)
        expect(error).toContain('SVT_TEST_PROCESSING_AGENT_SETUP_ID')
        expect(error.split('\n').filter((line) => line.startsWith('  - '))).toHaveLength(1)
    })

    it('the agent reads the example with an example setup id without a complaint', () => {
        const env = readEnvFile(readFileSync(join(DEPLOY, 'agent.env.example'), 'utf8'))

        expect(createSvtTestProcessingAgentConfig({ ...env, SVT_TEST_PROCESSING_AGENT_SETUP_ID: '7', NODE_ENV: 'production' })).toEqual({
            testSetupId: 7,
            httpPort: 7696,
            stateIntervalMs: 5000,
            dbTimeoutMs: 5000,
            setupReadMs: 30000,
            tools: [{ family: 'ITS3', words: ['/opt/svt/its3tool/bin/its3tool', '--config', '/etc/svt/its3tool.yaml'] }],
            resultsDir: resolve('/var/lib/svt/test-results/its3-prober'),
            toolLogLevel: 'INFO',
            logLevels: ['error', 'warn', 'log'],
            kafka: { brokers: ['192.0.2.10:9096'] },
            version: '0.1.0',
        })
    })

    it('the reader refuses the forms that systemd reads otherwise than a shell', () => {
        const tools = '{"ITS3": ["its3tool", "--mock"]}'
        expect(() => readEnvFile(`SVT_TEST_PROCESSING_AGENT_TOOLS="${tools}"`)).toThrow(/double quotes/)
        expect(() => readEnvFile('SVT_TEST_PROCESSING_AGENT_KAFKA_BROKER=192.0.2.10:9096 # the broker')).toThrow(/a comment after a value/)
        expect(() => readEnvFile('export SVT_TEST_PROCESSING_AGENT_SETUP_ID=1')).toThrow(/not NAME=value/)
        expect(() => readEnvFile('SVT_TEST_PROCESSING_AGENT_RESULTS_DIR=$HOME/results')).toThrow(/backslash, \$, or #/)
        expect(() => readEnvFile('SVT_TEST_PROCESSING_AGENT_RESULTS_DIR=/var/lib/svt;x')).toThrow(/a shell reads otherwise/)
        expect(readEnvFile('SVT_TEST_PROCESSING_AGENT_RESULTS_DIR=\'$HOME/results\''))
            .toEqual({ SVT_TEST_PROCESSING_AGENT_RESULTS_DIR: '$HOME/results' })
        expect(readEnvFile(`# a comment\n\nSVT_TEST_PROCESSING_AGENT_TOOLS='${tools}'\nSVT_TEST_PROCESSING_AGENT_SETUP_ID=1\n`))
            .toEqual({ SVT_TEST_PROCESSING_AGENT_TOOLS: tools, SVT_TEST_PROCESSING_AGENT_SETUP_ID: '1' })
    })

    it('the unit runs node as its main process, stops it with SIGTERM alone, and waits longer than the longest stop', () => {
        const unit = unitLines()

        expect(unit.get('EnvironmentFile')).toEqual(['/etc/svt/test-processing-agent/%i.env'])
        expect(unit.get('Environment')).toContain('NODE_ENV=production')
        expect(unit.get('ExecStart')).toHaveLength(1)
        expect(unit.get('ExecStart')?.[0]).toMatch(/^\/\S*\/node dist\/main\.js$/)
        expect(unit.get('KillMode')).toEqual(['mixed'])
        expect(unit.get('KillSignal')).toEqual(['SIGTERM'])
        expect(unit.get('Restart')).toEqual(['on-failure'])
        expect(unit.get('RestartSec')?.[0]).toMatch(/^[1-9][0-9]*s$/)
        expect(unit.get('User')).toHaveLength(1)
        expect(unit.get('User')?.[0]).not.toBe('root')
        for (const sandbox of ['PrivateTmp', 'ProtectHome', 'ProtectSystem', 'PrivateDevices', 'NoNewPrivileges']) {
            expect(unit.has(sandbox), sandbox).toBe(false)
        }
        // "The stop" of docs/runtime-and-deployment.md: the abortGraceSeconds of the ITS3 tool (read from the tool),
        // abortExtraMs, the stop of a tool that does not end, one try of the finish.
        const grace = /^ABORT_GRACE_SECONDS = (\d+)$/m.exec(readFileSync(ITS3_STEPS, 'utf8'))
        expect(grace, `ABORT_GRACE_SECONDS in ${ITS3_STEPS}`).not.toBeNull()
        const settings = SVT_TEST_PROCESSING_AGENT_TOOL_DEFAULT_SETTINGS
        const longestStopMs = Number(grace![1]) * 1000 + settings.abortExtraMs + settings.stopWaitMs + settings.termWaitMs
            + settings.killWaitMs + SVT_TEST_PROCESSING_AGENT_DEFAULT_DB_TIMEOUT_MS
        expect(longestStopMs).toBe(230_000)
        const [timeoutStop] = unit.get('TimeoutStopSec') ?? []
        expect(timeoutStop).toMatch(/^[0-9]+s$/)
        expect(Number.parseInt(timeoutStop, 10) * 1000).toBeGreaterThanOrEqual(longestStopMs + 30_000)
    })

})
