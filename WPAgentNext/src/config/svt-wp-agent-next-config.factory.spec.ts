// @vitest-environment node
import {
    createSvtWpAgentNextConfig,
    getSvtWpAgentNextLogLevels,
    validateSvtWpAgentNextEnv,
} from './svt-wp-agent-next-config.factory'


const COMPLETE_ENV: Record<string, string> = {
    SVT_WP_AGENT_NEXT_MACHINE_NAME: 'WPSIM',
    SVT_WP_AGENT_NEXT_KAFKA_BROKER: 'kafka.example:9085',
    SVT_WP_AGENT_NEXT_HTTP_PORT: '7777',
    SVT_WP_AGENT_NEXT_STATE_INTERVAL_MS: '2000',
    SVT_WP_AGENT_NEXT_DB_TIMEOUT_MS: '3000',
    SVT_WP_AGENT_NEXT_MACHINE_READ_MS: '2500',
    SVT_WP_AGENT_NEXT_LOGGER_TERM_VERBOSITY: 'VERBOSE',
    SVT_WP_AGENT_NEXT_TOOL_MOCK: 'true',
    SVT_WP_AGENT_NEXT_TOOL_COMMAND: ' ["C:\\\\Program Files\\\\Python\\\\python.exe", "-m", "wptool"] ',
    SVT_WP_AGENT_NEXT_TOOL_LOG_LEVEL: 'debug',
    SVT_WP_AGENT_NEXT_TOOL_TESTING: '1',
    APP_VERSION: '0.1.0-test',
}

const omit = (env: Record<string, string>, ...keys: string[]): Record<string, string> =>
    Object.fromEntries(Object.entries(env).filter(([key]) => !keys.includes(key)))

function errorOf(env: Record<string, string>): string {
    try {
        createSvtWpAgentNextConfig(env)
    }
    catch (error) {
        return (error as Error).message
    }
    return ''
}

describe('createSvtWpAgentNextConfig', () => {

    it('maps a complete environment onto the typed configuration', () => {
        expect(createSvtWpAgentNextConfig(COMPLETE_ENV)).toEqual({
            machineName: 'WPSIM',
            httpPort: 7777,
            stateIntervalMs: 2000,
            dbTimeoutMs: 3000,
            machineReadMs: 2500,
            logLevels: ['error', 'warn', 'log', 'verbose'],
            kafka: { brokers: ['kafka.example:9085'] },
            toolMock: true,
            toolCommand: ['C:\\Program Files\\Python\\python.exe', '-m', 'wptool'],
            toolLogLevel: 'DEBUG',
            toolTesting: true,
            version: '0.1.0-test',
        })
    })

    it('applies the defaults of the optional variables', () => {
        const config = createSvtWpAgentNextConfig({
            SVT_WP_AGENT_NEXT_MACHINE_NAME: 'WPSIM',
            SVT_WP_AGENT_NEXT_KAFKA_BROKER: 'localhost:9085',
        })

        expect(config).toEqual({
            machineName: 'WPSIM',
            httpPort: 7686,
            stateIntervalMs: 5000,
            dbTimeoutMs: 5000,
            machineReadMs: 5000,
            logLevels: ['error', 'warn', 'log'],
            kafka: { brokers: ['localhost:9085'] },
            toolMock: false,
            toolCommand: ['python3', '-m', 'wptool'],
            toolLogLevel: 'INFO',
            toolTesting: false,
            version: 'local',
        })
    })

    it('takes the period of the read during a session from 1000 to 600000 ms', () => {
        for (const value of ['1000', '600000']) {
            const config = createSvtWpAgentNextConfig({ ...COMPLETE_ENV, SVT_WP_AGENT_NEXT_MACHINE_READ_MS: value })
            expect(config.machineReadMs).toBe(Number(value))
        }
    })

    it('trims the machine name and the broker, and keeps the case of the name', () => {
        const config = createSvtWpAgentNextConfig({
            ...COMPLETE_ENV,
            SVT_WP_AGENT_NEXT_MACHINE_NAME: '  WpSim ',
            SVT_WP_AGENT_NEXT_KAFKA_BROKER: ' k:1 ',
        })

        expect(config.machineName).toBe('WpSim')
        expect(config.kafka.brokers).toEqual(['k:1'])
    })

    it('takes the version of npm when APP_VERSION is not set', () => {
        expect(createSvtWpAgentNextConfig({ ...omit(COMPLETE_ENV, 'APP_VERSION'), npm_package_version: '0.1.0' }).version).toBe('0.1.0')
    })

    it('reads the mock flag as true or 1 only', () => {
        const mock = (value: string) => createSvtWpAgentNextConfig({ ...COMPLETE_ENV, SVT_WP_AGENT_NEXT_TOOL_MOCK: value }).toolMock
        expect([mock('true'), mock('1'), mock('false'), mock('0')]).toEqual([true, true, false, false])
    })

    it('splits a tool command at spaces, reads one that starts with [ as a JSON list, and takes the default when blank', () => {
        const words = (value: string) => createSvtWpAgentNextConfig({ ...COMPLETE_ENV, SVT_WP_AGENT_NEXT_TOOL_COMMAND: value }).toolCommand
        expect(words(' /opt/venv/bin/python  -m wptool ')).toEqual(['/opt/venv/bin/python', '-m', 'wptool'])
        expect(words('wptool')).toEqual(['wptool'])
        expect(words('["python", "-m", "wptool"]')).toEqual(['python', '-m', 'wptool'])
        expect(words('   ')).toEqual(['python3', '-m', 'wptool'])
    })

    it('reads the testing flag as true or 1 only', () => {
        const testing = (value: string) =>
            createSvtWpAgentNextConfig({ ...COMPLETE_ENV, SVT_WP_AGENT_NEXT_TOOL_TESTING: value }).toolTesting
        expect([testing('true'), testing('1'), testing('false'), testing('0')]).toEqual([true, true, false, false])
    })

    it('refuses each wrong value and names its variable', () => {
        const wrong: [string, string | undefined][] = [
            ['SVT_WP_AGENT_NEXT_MACHINE_NAME', undefined],
            ['SVT_WP_AGENT_NEXT_MACHINE_NAME', ''],
            ['SVT_WP_AGENT_NEXT_MACHINE_NAME', '   '],
            ['SVT_WP_AGENT_NEXT_MACHINE_NAME', 'X'.repeat(51)],
            ['SVT_WP_AGENT_NEXT_KAFKA_BROKER', undefined],
            ['SVT_WP_AGENT_NEXT_KAFKA_BROKER', 'localhost'],
            ['SVT_WP_AGENT_NEXT_KAFKA_BROKER', 'localhost:0'],
            ['SVT_WP_AGENT_NEXT_KAFKA_BROKER', 'localhost:99999'],
            ['SVT_WP_AGENT_NEXT_KAFKA_BROKER', 'a:1,b:2'],
            ['SVT_WP_AGENT_NEXT_HTTP_PORT', 'eighty'],
            ['SVT_WP_AGENT_NEXT_HTTP_PORT', '70000'],
            ['SVT_WP_AGENT_NEXT_STATE_INTERVAL_MS', '999'],
            ['SVT_WP_AGENT_NEXT_STATE_INTERVAL_MS', '10001'],
            ['SVT_WP_AGENT_NEXT_STATE_INTERVAL_MS', '1500.5'],
            ['SVT_WP_AGENT_NEXT_DB_TIMEOUT_MS', '99'],
            ['SVT_WP_AGENT_NEXT_DB_TIMEOUT_MS', 'soon'],
            ['SVT_WP_AGENT_NEXT_MACHINE_READ_MS', '999'],
            ['SVT_WP_AGENT_NEXT_MACHINE_READ_MS', '600001'],
            ['SVT_WP_AGENT_NEXT_MACHINE_READ_MS', 'often'],
            ['SVT_WP_AGENT_NEXT_LOGGER_TERM_VERBOSITY', 'LOUD'],
            ['SVT_WP_AGENT_NEXT_TOOL_MOCK', 'yes'],
            ['SVT_WP_AGENT_NEXT_TOOL_COMMAND', '[python, -m, wptool]'],
            ['SVT_WP_AGENT_NEXT_TOOL_COMMAND', '[]'],
            ['SVT_WP_AGENT_NEXT_TOOL_COMMAND', '["python", 3]'],
            ['SVT_WP_AGENT_NEXT_TOOL_COMMAND', '["", "-m", "wptool"]'],
            ['SVT_WP_AGENT_NEXT_TOOL_LOG_LEVEL', 'LOUD'],
            ['SVT_WP_AGENT_NEXT_TOOL_TESTING', 'yes'],
        ]
        for (const [key, value] of wrong) {
            const env = value === undefined ? omit(COMPLETE_ENV, key) : { ...COMPLETE_ENV, [key]: value }
            expect(errorOf(env), `${key}=${String(value)}`).toContain(key)
        }
    })

    it('lists every wrong variable in one error', () => {
        const message = errorOf(omit(COMPLETE_ENV, 'SVT_WP_AGENT_NEXT_MACHINE_NAME', 'SVT_WP_AGENT_NEXT_KAFKA_BROKER'))

        expect(message).toContain('SVT_WP_AGENT_NEXT_MACHINE_NAME')
        expect(message).toContain('SVT_WP_AGENT_NEXT_KAFKA_BROKER')
    })

    it('ignores variables it does not know', () => {
        expect(() => createSvtWpAgentNextConfig({ ...COMPLETE_ENV, PATH: '/usr/bin', NODE_ENV: 'test' })).not.toThrow()
    })

})

describe('validateSvtWpAgentNextEnv', () => {

    it('returns the same object when the environment is valid, and throws when it is not', () => {
        expect(validateSvtWpAgentNextEnv(COMPLETE_ENV)).toBe(COMPLETE_ENV)
        expect(() => validateSvtWpAgentNextEnv(omit(COMPLETE_ENV, 'SVT_WP_AGENT_NEXT_KAFKA_BROKER')))
            .toThrow(/SVT_WP_AGENT_NEXT_KAFKA_BROKER/)
    })

})

describe('getSvtWpAgentNextLogLevels', () => {

    it('maps each verbosity onto an ascending set of Nest levels, STANDARD for a missing or unknown one', () => {
        expect(getSvtWpAgentNextLogLevels('PRODUCTION')).toEqual(['error', 'warn'])
        expect(getSvtWpAgentNextLogLevels('DEBUG')).toEqual(['error', 'warn', 'log', 'verbose', 'debug'])
        expect(getSvtWpAgentNextLogLevels(undefined)).toEqual(['error', 'warn', 'log'])
        expect(getSvtWpAgentNextLogLevels('LOUD')).toEqual(['error', 'warn', 'log'])
    })

})
