// @vitest-environment node
import { createSvtSupervisorConfig, getSvtSupervisorLogLevels, validateSvtSupervisorEnv } from './svt-supervisor-config.factory'


const COMPLETE_ENV: Record<string, string> = {
    SVT_SUPERVISOR_KAFKA_BROKER: 'kafka.example:9085',
    SVT_SUPERVISOR_HTTP_PORT: '7777',
    SVT_SUPERVISOR_STATE_INTERVAL_MS: '2000',
    SVT_SUPERVISOR_DB_TIMEOUT_MS: '3000',
    SVT_SUPERVISOR_QUEUE_READ_MS: '15000',
    SVT_SUPERVISOR_LOGGER_TERM_VERBOSITY: 'VERBOSE',
    APP_VERSION: '0.1.0-test',
}

const REQUIRED_ENV: Record<string, string> = {
    SVT_SUPERVISOR_KAFKA_BROKER: 'localhost:9085',
}

const omit = (env: Record<string, string>, ...keys: string[]): Record<string, string> =>
    Object.fromEntries(Object.entries(env).filter(([key]) => !keys.includes(key)))

function errorOf(env: Record<string, string>): string {
    try {
        createSvtSupervisorConfig(env)
    }
    catch (error) {
        return (error as Error).message
    }
    return ''
}

describe('createSvtSupervisorConfig', () => {

    it('maps a complete environment onto the typed configuration', () => {
        expect(createSvtSupervisorConfig(COMPLETE_ENV)).toEqual({
            httpPort: 7777,
            stateIntervalMs: 2000,
            dbTimeoutMs: 3000,
            queueReadMs: 15000,
            logLevels: ['error', 'warn', 'log', 'verbose'],
            kafka: { brokers: ['kafka.example:9085'] },
            version: '0.1.0-test',
        })
    })

    it('applies the defaults of the optional variables', () => {
        expect(createSvtSupervisorConfig(REQUIRED_ENV)).toEqual({
            httpPort: 7698,
            stateIntervalMs: 5000,
            dbTimeoutMs: 5000,
            queueReadMs: 30000,
            logLevels: ['error', 'warn', 'log'],
            kafka: { brokers: ['localhost:9085'] },
            version: 'local',
        })
    })

    it('takes each variable with a range at both of its ends', () => {
        const ends: [string, string, keyof ReturnType<typeof createSvtSupervisorConfig>][] = [
            ['SVT_SUPERVISOR_HTTP_PORT', '1', 'httpPort'],
            ['SVT_SUPERVISOR_HTTP_PORT', '65535', 'httpPort'],
            ['SVT_SUPERVISOR_STATE_INTERVAL_MS', '1000', 'stateIntervalMs'],
            ['SVT_SUPERVISOR_STATE_INTERVAL_MS', '10000', 'stateIntervalMs'],
            ['SVT_SUPERVISOR_DB_TIMEOUT_MS', '100', 'dbTimeoutMs'],
            ['SVT_SUPERVISOR_DB_TIMEOUT_MS', '60000', 'dbTimeoutMs'],
            ['SVT_SUPERVISOR_QUEUE_READ_MS', '1000', 'queueReadMs'],
            ['SVT_SUPERVISOR_QUEUE_READ_MS', '600000', 'queueReadMs'],
        ]
        for (const [key, value, field] of ends) {
            expect(createSvtSupervisorConfig({ ...COMPLETE_ENV, [key]: value })[field], `${key}=${value}`).toBe(Number(value))
        }
    })

    it('trims the broker', () => {
        expect(createSvtSupervisorConfig({ ...COMPLETE_ENV, SVT_SUPERVISOR_KAFKA_BROKER: ' k:1 ' }).kafka.brokers).toEqual(['k:1'])
    })

    it('takes the version of npm when APP_VERSION is not set', () => {
        expect(createSvtSupervisorConfig({ ...omit(COMPLETE_ENV, 'APP_VERSION'), npm_package_version: '0.1.0' }).version).toBe('0.1.0')
    })

    it('refuses each wrong value and names its variable', () => {
        const wrong: [string, string | undefined][] = [
            ['SVT_SUPERVISOR_KAFKA_BROKER', undefined],
            ['SVT_SUPERVISOR_KAFKA_BROKER', ''],
            ['SVT_SUPERVISOR_KAFKA_BROKER', 'localhost'],
            ['SVT_SUPERVISOR_KAFKA_BROKER', 'localhost:0'],
            ['SVT_SUPERVISOR_KAFKA_BROKER', 'localhost:99999'],
            ['SVT_SUPERVISOR_KAFKA_BROKER', 'a:1,b:2'],
            ['SVT_SUPERVISOR_HTTP_PORT', 'eighty'],
            ['SVT_SUPERVISOR_HTTP_PORT', '0'],
            ['SVT_SUPERVISOR_HTTP_PORT', '70000'],
            ['SVT_SUPERVISOR_STATE_INTERVAL_MS', '999'],
            ['SVT_SUPERVISOR_STATE_INTERVAL_MS', '10001'],
            ['SVT_SUPERVISOR_STATE_INTERVAL_MS', '1500.5'],
            ['SVT_SUPERVISOR_DB_TIMEOUT_MS', '99'],
            ['SVT_SUPERVISOR_DB_TIMEOUT_MS', '60001'],
            ['SVT_SUPERVISOR_DB_TIMEOUT_MS', 'soon'],
            ['SVT_SUPERVISOR_QUEUE_READ_MS', '999'],
            ['SVT_SUPERVISOR_QUEUE_READ_MS', '600001'],
            ['SVT_SUPERVISOR_QUEUE_READ_MS', '2500.5'],
            ['SVT_SUPERVISOR_LOGGER_TERM_VERBOSITY', 'LOUD'],
        ]
        for (const [key, value] of wrong) {
            const env = value === undefined ? omit(COMPLETE_ENV, key) : { ...COMPLETE_ENV, [key]: value }
            expect(errorOf(env), `${key}=${String(value)}`).toContain(key)
        }
    })

    it('says what the broker must be', () => {
        expect(errorOf({ ...COMPLETE_ENV, SVT_SUPERVISOR_KAFKA_BROKER: 'kafka' }))
            .toContain('SVT_SUPERVISOR_KAFKA_BROKER must be host:port, for example localhost:9085')
    })

    it('lists every wrong variable in one error', () => {
        const message = errorOf({ ...omit(COMPLETE_ENV, 'SVT_SUPERVISOR_KAFKA_BROKER'), SVT_SUPERVISOR_HTTP_PORT: '0' })

        expect(message).toContain('SVT_SUPERVISOR_KAFKA_BROKER')
        expect(message).toContain('SVT_SUPERVISOR_HTTP_PORT')
    })

    it('ignores variables it does not know, also those of the agent of a test setup', () => {
        expect(() => createSvtSupervisorConfig({
            ...COMPLETE_ENV,
            PATH: '/usr/bin',
            NODE_ENV: 'test',
            SVT_TEST_PROCESSING_AGENT_SETUP_ID: 'x',
        })).not.toThrow()
    })

})

describe('validateSvtSupervisorEnv', () => {

    it('returns the same object when the environment is valid, and throws when it is not', () => {
        expect(validateSvtSupervisorEnv(COMPLETE_ENV)).toBe(COMPLETE_ENV)
        expect(() => validateSvtSupervisorEnv(omit(COMPLETE_ENV, 'SVT_SUPERVISOR_KAFKA_BROKER'))).toThrow(/SVT_SUPERVISOR_KAFKA_BROKER/)
    })

})

describe('getSvtSupervisorLogLevels', () => {

    it('maps each verbosity onto an ascending set of Nest levels, STANDARD for a missing or unknown one', () => {
        expect(getSvtSupervisorLogLevels('PRODUCTION')).toEqual(['error', 'warn'])
        expect(getSvtSupervisorLogLevels('DEBUG')).toEqual(['error', 'warn', 'log', 'verbose', 'debug'])
        expect(getSvtSupervisorLogLevels(undefined)).toEqual(['error', 'warn', 'log'])
        expect(getSvtSupervisorLogLevels('LOUD')).toEqual(['error', 'warn', 'log'])
    })

})
