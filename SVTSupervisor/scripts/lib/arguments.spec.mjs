import { describe, expect, it } from 'vitest'

import {
    DEFAULT_BROKER,
    parseSupervisorArgs,
    readBrokers,
    readId,
    readTestIds,
    readTimeoutMs,
    ScriptArgumentsError,
    SUPERVISOR_HELP,
} from './arguments.mjs'


/** The message of the ScriptArgumentsError that `run` throws. */
function refusal(run) {
    try {
        run()
    }
    catch (error) {
        expect(error).toBeInstanceOf(ScriptArgumentsError)
        return error.message
    }
    throw new Error('no ScriptArgumentsError was thrown')
}

describe('the options of supervisor.mjs', () => {

    it('reads an id: a whole number from 1 to 2147483647 in plain decimal form', () => {
        expect(readId('1', 'user')).toBe(1)
        expect(readId('2147483647', 'user')).toBe(2147483647)
        for (const value of ['0', '-1', '+1', '01', '1.5', '1e3', ' 1', 'x', '', '2147483648', '99999999999']) {
            expect(refusal(() => readId(value, 'user'))).toBe(
                `--user must be an id: a whole number from 1 to 2147483647, not "${value}"`,
            )
        }
    })

    it('reads the broker, with localhost:9085 when none is given, and a list with commas', () => {
        expect(DEFAULT_BROKER).toBe('localhost:9085')
        expect(readBrokers(undefined)).toEqual(['localhost:9085'])
        expect(readBrokers('kafka:9084')).toEqual(['kafka:9084'])
        expect(readBrokers('192.0.2.10:9095, 192.0.2.11:9095')).toEqual(['192.0.2.10:9095', '192.0.2.11:9095'])
        for (const value of ['localhost', 'localhost:', ':9085', 'localhost:0', 'localhost:65536', 'local host:9085', '']) {
            expect(refusal(() => readBrokers(value))).toContain('--broker must be host:port')
        }
    })

    it('reads the wait for a reply in seconds, its default when none is given', () => {
        expect(readTimeoutMs(undefined, 40)).toBe(40_000)
        expect(readTimeoutMs('1', 40)).toBe(1000)
        expect(readTimeoutMs('600', 15)).toBe(600_000)
        for (const value of ['0', '601', '1.5', 'x', '']) {
            expect(refusal(() => readTimeoutMs(value, 15))).toBe(`--timeout must be a number of seconds from 1 to 600, not "${value}"`)
        }
    })

    it('reads the tests: 1 to 100 different ids with commas, in their order', () => {
        expect(readTestIds('96')).toEqual([96])
        expect(readTestIds('96,105,104')).toEqual([96, 105, 104])
        expect(readTestIds(' 96 , 105,2147483647 ')).toEqual([96, 105, 2147483647])
        const hundred = Array.from({ length: 100 }, (_, index) => index + 1)
        expect(readTestIds(hundred.join(','))).toEqual(hundred)
        for (const value of ['', '96,', ',96', '96,,97', '96;97', '0', '01', '96-100', 'x', '2147483648']) {
            expect(refusal(() => readTestIds(value))).toContain('--tests must be a list of test ids with commas')
        }
        expect(refusal(() => readTestIds('96,abc'))).toContain('not "abc"')
        expect(refusal(() => readTestIds([...hundred, 101].join(',')))).toBe(
            '--tests takes at most 100 test ids, not 101: send the rest in a second request',
        )
        expect(refusal(() => readTestIds('96,97,96'))).toBe('--tests names test 96 twice: name each test once')
    })

})

describe('the commands of supervisor.mjs', () => {

    it('reads run and cancel: the tests and the user, 40 s for the reply', () => {
        for (const command of ['run', 'cancel']) {
            expect(parseSupervisorArgs([command, '--tests', '96,105', '--user', '2'])).toEqual({
                help: false,
                command,
                brokers: ['localhost:9085'],
                userId: 2,
                timeoutMs: 40_000,
                testIds: [96, 105],
                json: false,
            })
        }
    })

    it('leaves the user out when none is given: the Supervisor answers 401 then', () => {
        expect(parseSupervisorArgs(['run', '--tests', '96']).userId).toBeNull()
    })

    it('reads state and watch: no tests, no user, 15 s for the reply or the start of the watch; --json for every command', () => {
        expect(parseSupervisorArgs(['state'])).toEqual({
            help: false,
            command: 'state',
            brokers: ['localhost:9085'],
            userId: null,
            timeoutMs: 15_000,
            testIds: null,
            json: false,
        })
        expect(parseSupervisorArgs(['watch', '--json', '--broker=kafka:9084', '--timeout', '30'])).toMatchObject({
            command: 'watch', json: true, brokers: ['kafka:9084'], timeoutMs: 30_000,
        })
        expect(parseSupervisorArgs(['--json', 'cancel', '--tests=7']).json).toBe(true)
    })

    it('gives the help for --help, with or without a command', () => {
        expect(parseSupervisorArgs(['--help'])).toEqual({ help: true })
        expect(parseSupervisorArgs(['run', '-h'])).toEqual({ help: true })
        expect(parseSupervisorArgs(['run', '--tests', 'x', '--help'])).toEqual({ help: true })
        expect(SUPERVISOR_HELP).toContain('supervisor.mjs run --tests <id,id,...> --user <id>')
        expect(SUPERVISOR_HELP).toContain('supervisor.mjs cancel --tests <id,id,...> --user <id>')
        expect(SUPERVISOR_HELP).toContain('supervisor.mjs state')
        expect(SUPERVISOR_HELP).toContain('supervisor.mjs watch')
        expect(SUPERVISOR_HELP).toContain('The exit code is 0')
    })

    it('refuses a wrong command line with a message that says what to give', () => {
        expect(refusal(() => parseSupervisorArgs([]))).toBe('Name a command: run, cancel, state, watch. See node scripts/supervisor.mjs --help')
        expect(refusal(() => parseSupervisorArgs(['start', '--tests', '7']))).toBe(
            'Unknown command "start": it is one of run, cancel, state, watch. See --help',
        )
        expect(refusal(() => parseSupervisorArgs(['run', 'cancel', '--tests', '7']))).toBe(
            'supervisor.mjs takes one command, and "cancel" is a second word. See --help',
        )
        expect(refusal(() => parseSupervisorArgs(['run', '--user', '2']))).toBe('run needs --tests <id,id,...>: the ids of the tests')
        expect(refusal(() => parseSupervisorArgs(['cancel']))).toBe('cancel needs --tests <id,id,...>: the ids of the tests')
        expect(refusal(() => parseSupervisorArgs(['state', '--tests', '7']))).toBe('state takes no --tests: it is about all the queues')
        expect(refusal(() => parseSupervisorArgs(['watch', '--user', '2']))).toBe('watch takes no --user: it needs no user')
        expect(refusal(() => parseSupervisorArgs(['run', '--tests', '7', '--user', 'admin']))).toContain('--user must be an id')
        expect(refusal(() => parseSupervisorArgs(['run', '--tests', '7,7', '--user', '2']))).toBe(
            '--tests names test 7 twice: name each test once',
        )
        expect(refusal(() => parseSupervisorArgs(['run', '--tests', '7', '--tests', '8']))).toBe(
            'The option --tests is given twice: give it once',
        )
        expect(refusal(() => parseSupervisorArgs(['run', '--tests']))).toContain("Option '--tests <value>' argument missing")
        expect(refusal(() => parseSupervisorArgs(['watch', '--setup', '1']))).toContain("Unknown option '--setup'")
        expect(refusal(() => parseSupervisorArgs(['state', '--timeout', '0']))).toContain('--timeout must be a number of seconds')
    })

})
