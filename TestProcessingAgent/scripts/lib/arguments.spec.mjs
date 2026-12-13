import { describe, expect, it } from 'vitest'

import {
    DEFAULT_BROKER,
    parseRunTestArgs,
    parseSeedDummyArgs,
    readBrokers,
    readDevice,
    readId,
    readTimeoutMs,
    RUN_TEST_HELP,
    ScriptArgumentsError,
    SEED_DUMMY_HELP,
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

describe('the common options', () => {

    it('reads an id: a whole number from 1 to 2147483647 in plain decimal form', () => {
        expect(readId('1', 'setup')).toBe(1)
        expect(readId('2147483647', 'setup')).toBe(2147483647)
        for (const value of ['0', '-1', '+1', '01', '1.5', '1e3', ' 1', 'x', '', '2147483648', '99999999999']) {
            expect(refusal(() => readId(value, 'setup'))).toBe(
                `--setup must be an id: a whole number from 1 to 2147483647, not "${value}"`,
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

    it('reads the wait for a reply in seconds, 15 s when none is given', () => {
        expect(readTimeoutMs(undefined)).toBe(15_000)
        expect(readTimeoutMs('1')).toBe(1000)
        expect(readTimeoutMs('600')).toBe(600_000)
        for (const value of ['0', '601', '1.5', 'x', '']) {
            expect(refusal(() => readTimeoutMs(value))).toBe(`--timeout must be a number of seconds from 1 to 600, not "${value}"`)
        }
    })

    it('reads a device as <kind>:<id>, the kind in any case', () => {
        expect(readDevice('Asic:1')).toEqual({ dutEntityName: 'Asic', dutId: 1 })
        expect(readDevice('chip:7')).toEqual({ dutEntityName: 'Chip', dutId: 7 })
        expect(readDevice('CHIPBLOCK:3')).toEqual({ dutEntityName: 'ChipBlock', dutId: 3 })
        for (const value of ['Wafer:1', 'Asic', '1', 'Asic-1', ':1']) {
            expect(refusal(() => readDevice(value))).toContain('--create-test must name a device as <kind>:<id>')
        }
        expect(refusal(() => readDevice('Asic:0'))).toBe(
            '--create-test: the id of the device must be a whole number from 1 to 2147483647, not "0"',
        )
    })

})

describe('seed-dummy.mjs', () => {

    it('has defaults for everything: one setup "Dummy bench 1" at CERN, the DUT type MOSAIX, the local broker', () => {
        expect(parseSeedDummyArgs([])).toEqual({
            help: false,
            brokers: ['localhost:9085'],
            userId: null,
            timeoutMs: 15_000,
            setups: 1,
            name: 'Dummy bench',
            location: 'CERN',
            dutType: 'MOSAIX',
            createTestOn: null,
            json: false,
        })
    })

    it('reads every option, as --name value and as --name=value', () => {
        expect(parseSeedDummyArgs([
            '--broker', 'kafka:9084', '--user=4', '--timeout', '30', '--setups', '2', '--name', ' Bench of the lab ',
            '--location=Prague', '--dut-type', 'BABYMOSAIX', '--create-test', 'Asic:12', '--json',
        ])).toEqual({
            help: false,
            brokers: ['kafka:9084'],
            userId: 4,
            timeoutMs: 30_000,
            setups: 2,
            name: 'Bench of the lab',
            location: 'Prague',
            dutType: 'BABYMOSAIX',
            createTestOn: { dutEntityName: 'Asic', dutId: 12 },
            json: true,
        })
    })

    it('gives the help for --help and -h, whatever else is there', () => {
        expect(parseSeedDummyArgs(['--help'])).toEqual({ help: true })
        expect(parseSeedDummyArgs(['--setups', '0', '-h'])).toEqual({ help: true })
        expect(SEED_DUMMY_HELP).toContain('--setups <n>')
        expect(SEED_DUMMY_HELP).toContain('--create-test <kind>:<id>')
    })

    it('takes 1 to 20 setups', () => {
        expect(parseSeedDummyArgs(['--setups', '20']).setups).toBe(20)
        for (const value of ['0', '21', '2.0', 'two', '']) {
            expect(refusal(() => parseSeedDummyArgs(['--setups', value]))).toBe(`--setups must be a whole number from 1 to 20, not "${value}"`)
        }
        expect(refusal(() => parseSeedDummyArgs(['--setups', '-1']))).toContain("Option '--setups' argument is ambiguous")
        expect(refusal(() => parseSeedDummyArgs(['--setups=-1']))).toBe('--setups must be a whole number from 1 to 20, not "-1"')
    })

    it('refuses a wrong command line with a message that names the option', () => {
        expect(refusal(() => parseSeedDummyArgs(['--setup', '2']))).toContain("Unknown option '--setup'")
        expect(refusal(() => parseSeedDummyArgs(['--setups']))).toContain("Option '--setups <value>' argument missing")
        expect(refusal(() => parseSeedDummyArgs(['--setups', '1', '--setups', '2']))).toBe('The option --setups is given twice: give it once')
        expect(refusal(() => parseSeedDummyArgs(['seed']))).toBe('seed-dummy.mjs takes no word without an option: "seed". See --help')
        expect(refusal(() => parseSeedDummyArgs(['--name', '  ']))).toBe('--name must not be empty')
        expect(refusal(() => parseSeedDummyArgs(['--location', 'CERN 2']))).toContain('--location must be one word')
        expect(refusal(() => parseSeedDummyArgs(['--user', 'admin']))).toContain('--user must be an id')
        expect(refusal(() => parseSeedDummyArgs(['--create-test', 'Wafer:1']))).toContain('--create-test must name a device')
    })

})

describe('run-test.mjs', () => {

    it('reads start and abort: the setup, the test and the user', () => {
        for (const command of ['start', 'abort']) {
            expect(parseRunTestArgs([command, '--setup', '7', '--test', '123', '--user', '4'])).toEqual({
                help: false,
                brokers: ['localhost:9085'],
                userId: 4,
                timeoutMs: 15_000,
                command,
                testSetupId: 7,
                testId: 123,
                json: false,
            })
        }
    })

    it('leaves the user out when none is given: the agent answers 401 then', () => {
        expect(parseRunTestArgs(['start', '--setup', '7', '--test', '123']).userId).toBeNull()
    })

    it('reads state and watch: the setup only; watch also --json', () => {
        expect(parseRunTestArgs(['state', '--setup', '7'])).toMatchObject({ command: 'state', testSetupId: 7, testId: null, json: false })
        expect(parseRunTestArgs(['--setup=7', 'watch', '--json', '--broker', 'kafka:9084'])).toMatchObject({
            command: 'watch', testSetupId: 7, testId: null, json: true, brokers: ['kafka:9084'],
        })
    })

    it('gives the help for --help, with or without a command', () => {
        expect(parseRunTestArgs(['--help'])).toEqual({ help: true })
        expect(parseRunTestArgs(['start', '-h'])).toEqual({ help: true })
        for (const command of ['start', 'abort', 'state', 'watch']) {
            expect(RUN_TEST_HELP).toContain(`run-test.mjs ${command} --setup <id>`)
        }
    })

    it('refuses a wrong command line with a message that says what to give', () => {
        expect(refusal(() => parseRunTestArgs([]))).toBe('Name a command: start, abort, state, watch. See node scripts/run-test.mjs --help')
        expect(refusal(() => parseRunTestArgs(['run', '--setup', '7']))).toBe(
            'Unknown command "run": it is one of start, abort, state, watch. See --help',
        )
        expect(refusal(() => parseRunTestArgs(['start', 'abort', '--setup', '7', '--test', '1']))).toBe(
            'run-test.mjs takes one command, and "abort" is a second word. See --help',
        )
        expect(refusal(() => parseRunTestArgs(['start', '--test', '1']))).toBe('start needs --setup <id>: the id of the test setup')
        expect(refusal(() => parseRunTestArgs(['abort', '--setup', '7']))).toBe('abort needs --test <id>: the id of the test')
        expect(refusal(() => parseRunTestArgs(['state', '--setup', '7', '--test', '1']))).toBe(
            'state takes no --test: it is about the whole setup',
        )
        expect(refusal(() => parseRunTestArgs(['start', '--setup', '7', '--test', '1', '--json']))).toBe(
            '--json is for watch only: start prints its reply as JSON always',
        )
        expect(refusal(() => parseRunTestArgs(['start', '--setup', '0', '--test', '1']))).toContain('--setup must be an id')
        expect(refusal(() => parseRunTestArgs(['start', '--setup', '7', '--test', '2147483648']))).toContain('--test must be an id')
        expect(refusal(() => parseRunTestArgs(['watch', '--setup', '7', '--setup', '8']))).toBe(
            'The option --setup is given twice: give it once',
        )
        expect(refusal(() => parseRunTestArgs(['watch', '--setup', '7', '--follow']))).toContain("Unknown option '--follow'")
    })

})
