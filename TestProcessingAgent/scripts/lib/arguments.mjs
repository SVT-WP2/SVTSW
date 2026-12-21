// The command lines of the scripts of a person without the UI (seed-dummy.mjs, run-test.mjs, #476; seed-its3.mjs, #499):
// their options, their checks and their help texts. Plain functions of the words of the command line, so that a unit
// spec can check them (arguments.spec.mjs). parseArgs of node:util reads the words: `--name value` and `--name=value`.

import { parseArgs } from 'node:util'


/** The broker of the local stack, as the host sees it (Dev/README.md, "Ports & addresses"). */
export const DEFAULT_BROKER = 'localhost:9085'

/** The largest id of a row: a PostgreSQL `integer`, as the agent and the DB agent take it. */
export const MAX_ID = 2147483647

/** The kinds of device that a test can run on (`dutEntityName` of the DB agent). */
export const DEVICE_KINDS = ['Asic', 'Chip', 'ChipBlock']

/** A command line that the script cannot run: its message says what is wrong and what to do. */
export class ScriptArgumentsError extends Error {

    constructor(message) {
        super(message)
        this.name = 'ScriptArgumentsError'
    }

}

const COMMON_OPTIONS = {
    broker: { type: 'string' },
    user: { type: 'string' },
    timeout: { type: 'string' },
    help: { type: 'boolean', short: 'h' },
}

/**
 * The words of a command line, read by parseArgs with the options of the script. An unknown option, an option without
 * its value and a value given twice are refused with a message that names the option.
 */
function read(argv, options, script) {
    let parsed
    try {
        parsed = parseArgs({ args: argv, options, allowPositionals: true, strict: true, tokens: true })
    }
    catch (error) {
        throw new ScriptArgumentsError(`${error.message.replace(/\.\s*$/, '')}. See node ${script} --help`)
    }
    const seen = new Set()
    for (const token of parsed.tokens) {
        if (token.kind === 'option') {
            if (seen.has(token.name)) {
                throw new ScriptArgumentsError(`The option --${token.name} is given twice: give it once`)
            }
            seen.add(token.name)
        }
    }
    return parsed
}

/** An id of a row: a whole number from 1 to 2147483647, in plain decimal form (no sign, no leading zero). */
export function readId(value, option) {
    if (!/^[1-9][0-9]{0,9}$/.test(value ?? '') || Number(value) > MAX_ID) {
        throw new ScriptArgumentsError(`--${option} must be an id: a whole number from 1 to ${MAX_ID}, not "${value ?? ''}"`)
    }
    return Number(value)
}

/** The brokers: `host:port`, or a list of them with commas. */
export function readBrokers(value) {
    const brokers = (value ?? DEFAULT_BROKER).split(',').map((broker) => broker.trim())
    for (const broker of brokers) {
        if (!/^[^\s:]+:[1-9][0-9]{0,4}$/.test(broker) || Number(broker.split(':').pop()) > 65535) {
            throw new ScriptArgumentsError(`--broker must be host:port (for example ${DEFAULT_BROKER}), not "${value}"`)
        }
    }
    return brokers
}

/** How long the script waits for each reply, in seconds: a whole number from 1 to 600; 15 when it is not given. */
export function readTimeoutMs(value) {
    if (value === undefined) {
        return 15_000
    }
    if (!/^[1-9][0-9]{0,2}$/.test(value) || Number(value) > 600) {
        throw new ScriptArgumentsError(`--timeout must be a number of seconds from 1 to 600, not "${value}"`)
    }
    return Number(value) * 1000
}

/** The options that both scripts take: the broker, the user of the header svt_userId, the wait for a reply. */
function readCommon(values) {
    return {
        brokers: readBrokers(values.broker),
        userId: values.user === undefined ? null : readId(values.user, 'user'),
        timeoutMs: readTimeoutMs(values.timeout),
    }
}

/** A device of `--create-test`: `<kind>:<id>`, the kind one of Asic, Chip, ChipBlock (any case). */
export function readDevice(value) {
    const match = /^([A-Za-z]+):(.*)$/.exec(value)
    const kind = match && DEVICE_KINDS.find((known) => known.toLowerCase() === match[1].toLowerCase())
    if (!kind) {
        throw new ScriptArgumentsError(
            `--create-test must name a device as <kind>:<id>, the kind one of ${DEVICE_KINDS.join(', ')} (for example Asic:1), `
            + `not "${value}"`,
        )
    }
    const id = match[2]
    if (!/^[1-9][0-9]{0,9}$/.test(id) || Number(id) > MAX_ID) {
        throw new ScriptArgumentsError(`--create-test: the id of the device must be a whole number from 1 to ${MAX_ID}, not "${id}"`)
    }
    return { dutEntityName: kind, dutId: Number(id) }
}

export const SEED_DUMMY_HELP = `Sets up the Dummy family in a database, through the DB agent, and prints the ids.

  node scripts/seed-dummy.mjs [options]

It makes what is missing, found by its name (safe to run twice):
  - the test setups "<name> 1", "<name> 2", ... (CreateSvtTestSetup), each with its first configuration
    "<name> <n> configuration": the text of TestTools/Dummy/examples/setup-config.json5;
  - the test types "Dummy voltage sweep" (family Dummy, VoltageSweep) and "Dummy self check" (Dummy, SelfCheck),
    with the example configurations of TestTools/Dummy/examples/ (the good sweep, a slow sweep, and one for each
    switch: partial, fails, breaks, hangs, crashes, refused) (CreateSvtTestType, CreateSvtTestTypeConfig);
  - an enabled template for the DUT type for each of these configurations (CreateSvtTestTemplate).

Options:
  --broker <host:port>      the Kafka broker of the DB agent (default ${DEFAULT_BROKER}, the local stack)
  --setups <n>              how many test setups, 1 to 20 (default 1)
  --name <text>             the name of the setups, without the number (default "Dummy bench")
  --location <value>        generalLocation of a new setup (default CERN)
  --dut-type <value>        the DUT type of the test types and the templates (default MOSAIX)
  --create-test <kind>:<id> also create one new test of every configuration on each setup, on this device
                            (Asic:1, Chip:7, ChipBlock:3): CreateSvtTest. New tests every time: a test runs once
  --user <id>               the user of the header svt_userId (the creator of the tests of --create-test)
  --json                    print the ids as one JSON object instead of the text
  --timeout <s>             how long to wait for each request: the start of the consumer of the script and the
                            reply of the DB agent (default 15)
  -h, --help                this text

Needs: the broker and the DB agent with migration 9 or later; npm ci in TestProcessingAgent/ (for kafkajs).
See TestProcessingAgent/docs/runtime-and-deployment.md.`

/** The command line of seed-dummy.mjs, as an object; `{ help: true }` for --help. */
export function parseSeedDummyArgs(argv) {
    const { values, positionals } = read(argv, {
        ...COMMON_OPTIONS,
        setups: { type: 'string' },
        name: { type: 'string' },
        location: { type: 'string' },
        'dut-type': { type: 'string' },
        'create-test': { type: 'string' },
        json: { type: 'boolean' },
    }, 'scripts/seed-dummy.mjs')
    if (values.help) {
        return { help: true }
    }
    if (positionals.length > 0) {
        throw new ScriptArgumentsError(`seed-dummy.mjs takes no word without an option: "${positionals[0]}". See --help`)
    }
    const setups = values.setups ?? '1'
    if (!/^[1-9][0-9]?$/.test(setups) || Number(setups) > 20) {
        throw new ScriptArgumentsError(`--setups must be a whole number from 1 to 20, not "${setups}"`)
    }
    const name = (values.name ?? 'Dummy bench').trim()
    if (name === '') {
        throw new ScriptArgumentsError('--name must not be empty')
    }
    for (const option of ['location', 'dut-type']) {
        if (values[option] !== undefined && !/^\S+$/.test(values[option])) {
            throw new ScriptArgumentsError(`--${option} must be one word, a value of its enum of the DB, not "${values[option]}"`)
        }
    }
    return {
        help: false,
        ...readCommon(values),
        setups: Number(setups),
        name,
        location: values.location ?? 'CERN',
        dutType: values['dut-type'] ?? 'MOSAIX',
        createTestOn: values['create-test'] === undefined ? null : readDevice(values['create-test']),
        json: values.json ?? false,
    }
}

/** The DUT types of the ITS3 seed when --dut-types is not given: today's script runs the same tests for both kinds of die. */
export const ITS3_DEFAULT_DUT_TYPES = ['MOSAIX', 'BABYMOSAIX']

/** A list of DUT types with commas: each one word (a value of the enum of the DB), each once. */
export function readDutTypes(value) {
    if (value === undefined) {
        return [...ITS3_DEFAULT_DUT_TYPES]
    }
    const dutTypes = value.split(',').map((dutType) => dutType.trim())
    if (dutTypes.some((dutType) => !/^[^\s,]+$/.test(dutType))) {
        throw new ScriptArgumentsError(
            '--dut-types must be DUT types with commas, each one word of its enum of the DB (for example MOSAIX,BABYMOSAIX), '
            + `not "${value}"`,
        )
    }
    const twice = dutTypes.find((dutType, index) => dutTypes.indexOf(dutType) !== index)
    if (twice !== undefined) {
        throw new ScriptArgumentsError(`--dut-types names ${twice} twice: name each DUT type once`)
    }
    return dutTypes
}

export const SEED_ITS3_HELP = `Sets up the ITS3 family in a database from a catalogue, through the DB agent, and prints the ids.

  node scripts/seed-its3.mjs [options]

It reads the catalogue (default: TestTools/ITS3/examples/catalogue.json, every test of today's ITS3 script on the
simulated setup) and every file that it names, and makes what is missing, found by its name (safe to run twice):
  - the test setup "<name>" with its default configuration (CreateSvtTestSetup) and its other configurations
    (CreateSvtTestSetupConfig), each named "<name>: <configuration>" (configurationName of the catalogue);
  - each test type of the catalogue, of the family ITS3 and the test type of the tool (Sequence or SingleTest), with
    its first configuration (CreateSvtTestType), and its other configurations (CreateSvtTestTypeConfig);
  - an enabled template of every configuration for every DUT type of --dut-types (CreateSvtTestTemplate).
The body of each configuration is the text of its file, as it is. Nothing can change a configuration: one that is
there with another text, or a test type that is there with another family, is left as it is, with a warning.
A file that the catalogue names and that is missing ends the script before it sends anything.

Options:
  --broker <host:port>      the Kafka broker of the DB agent (default ${DEFAULT_BROKER}, the local stack)
  --catalogue <file>        the catalogue (default: the one of TestTools/ITS3/examples/). A real setup is seeded from
                            the copy of the ITS3 team, with its real values, kept outside this repository
  --name <text>             the name of the test setup (default: setup.name of the catalogue, "ITS3 simulated setup")
  --location <value>        generalLocation of a new setup (default CERN)
  --dut-types <list>        the DUT types of the test types and the templates, with commas
                            (default ${ITS3_DEFAULT_DUT_TYPES.join(',')})
  --no-setup                only the test types, their configurations and the templates: no test setup
  --with-standin-cases      ONLY FOR A SIMULATED SETUP (its3tool --mock): also the test type "ITS3 stand-in cases",
                            one configuration for each case of the stand-in of the tool (fails, partly good, breaks,
                            hangs, ignores the interrupt, crashes, no result line), from the block standinCases of the
                            catalogue. A real tree has none of these sequences: never for a real setup
  --create-test <kind>:<id> also create one new test of every configuration on this device (Asic:1, Chip:7,
                            ChipBlock:3), each with the setup configuration that the catalogue names for it:
                            CreateSvtTest. New tests every time: a test runs once. Not with --no-setup
  --user <id>               the user of the header svt_userId (the creator of the tests of --create-test)
  --json                    print the ids as one JSON object instead of the text
  --timeout <s>             how long to wait for each request: the start of the consumer of the script and the
                            reply of the DB agent (default 15)
  -h, --help                this text

With the catalogue of this repository it prints the id of the setup as the line for Dev/.env:
SVT_TEST_SETUP_ID_ITS3_SIM=<id> (the service svt-test-processing-agent-its3-sim, which runs its3tool --mock). With
another catalogue (a real setup) it prints the id only: never give it to the simulated setup, whose tests run on the
stand-in; the agent of a real setup gets it in its own environment file (#500).
Needs: the broker and the DB agent with migration 9 or later; npm ci in TestProcessingAgent/ (for kafkajs).
See TestProcessingAgent/docs/runtime-and-deployment.md, "A simulated ITS3 setup".`

/** The command line of seed-its3.mjs, as an object; `{ help: true }` for --help. `catalogue` null: the one of the repository. */
export function parseSeedIts3Args(argv) {
    const { values, positionals } = read(argv, {
        ...COMMON_OPTIONS,
        catalogue: { type: 'string' },
        name: { type: 'string' },
        location: { type: 'string' },
        'dut-types': { type: 'string' },
        'no-setup': { type: 'boolean' },
        'with-standin-cases': { type: 'boolean' },
        'create-test': { type: 'string' },
        json: { type: 'boolean' },
    }, 'scripts/seed-its3.mjs')
    if (values.help) {
        return { help: true }
    }
    if (positionals.length > 0) {
        throw new ScriptArgumentsError(`seed-its3.mjs takes no word without an option: "${positionals[0]}". See --help`)
    }
    if (values.catalogue !== undefined && values.catalogue.trim() === '') {
        throw new ScriptArgumentsError('--catalogue must name a file')
    }
    const name = values.name === undefined ? null : values.name.trim()
    if (name === '') {
        throw new ScriptArgumentsError('--name must not be empty')
    }
    if (values.location !== undefined && !/^\S+$/.test(values.location)) {
        throw new ScriptArgumentsError(`--location must be one word, a value of its enum of the DB, not "${values.location}"`)
    }
    const noSetup = values['no-setup'] ?? false
    if (noSetup && values['create-test'] !== undefined) {
        throw new ScriptArgumentsError('--create-test needs the setup configurations of the catalogue: it cannot go with --no-setup')
    }
    return {
        help: false,
        ...readCommon(values),
        catalogue: values.catalogue ?? null,
        name,
        location: values.location ?? 'CERN',
        dutTypes: readDutTypes(values['dut-types']),
        noSetup,
        withStandinCases: values['with-standin-cases'] ?? false,
        createTestOn: values['create-test'] === undefined ? null : readDevice(values['create-test']),
        json: values.json ?? false,
    }
}

export const RUN_TEST_HELP = `Talks to the agent of a test setup over Kafka, without the UI, and prints its reply as JSON.

  node scripts/run-test.mjs start --setup <id> --test <id> --user <id>   StartTest: run a test
  node scripts/run-test.mjs abort --setup <id> --test <id> --user <id>   AbortTest: abort the test that runs
  node scripts/run-test.mjs state --setup <id>                           GetState: the state of the setup now
  node scripts/run-test.mjs watch --setup <id> [--json]                  the state events, until Ctrl+C

Options:
  --setup <id>          the id of the test setup (SvtTestSetup.id): the agent of that setup answers
  --test <id>           the id of the test (SvtTestList.id)
  --user <id>           the user of the header svt_userId: StartTest and AbortTest need a user with the role User
                        or above
  --broker <host:port>  the Kafka broker of the agent (default ${DEFAULT_BROKER}, the local stack)
  --timeout <s>         how long to wait for the start of the consumer of the script and the reply (default 15). No
                        reply: no agent serves that setup now
  --json                watch: print every state event whole, as one JSON line, instead of one line of text
  -h, --help            this text

The exit code is 0 for a reply with the status Success, 1 for another status or no reply, 2 for a wrong command line.
Needs: npm ci in TestProcessingAgent/ (for kafkajs). See TestProcessingAgent/docs/runtime-and-deployment.md.`

export const RUN_TEST_COMMANDS = ['start', 'abort', 'state', 'watch']

/** The command line of run-test.mjs, as an object; `{ help: true }` for --help. */
export function parseRunTestArgs(argv) {
    const { values, positionals } = read(argv, {
        ...COMMON_OPTIONS,
        setup: { type: 'string' },
        test: { type: 'string' },
        json: { type: 'boolean' },
    }, 'scripts/run-test.mjs')
    if (values.help) {
        return { help: true }
    }
    const [command, ...rest] = positionals
    if (!RUN_TEST_COMMANDS.includes(command)) {
        throw new ScriptArgumentsError(
            command === undefined
                ? `Name a command: ${RUN_TEST_COMMANDS.join(', ')}. See node scripts/run-test.mjs --help`
                : `Unknown command "${command}": it is one of ${RUN_TEST_COMMANDS.join(', ')}. See --help`,
        )
    }
    if (rest.length > 0) {
        throw new ScriptArgumentsError(`run-test.mjs takes one command, and "${rest[0]}" is a second word. See --help`)
    }
    if (values.setup === undefined) {
        throw new ScriptArgumentsError(`${command} needs --setup <id>: the id of the test setup`)
    }
    const takesTest = command === 'start' || command === 'abort'
    if (takesTest && values.test === undefined) {
        throw new ScriptArgumentsError(`${command} needs --test <id>: the id of the test`)
    }
    if (!takesTest && values.test !== undefined) {
        throw new ScriptArgumentsError(`${command} takes no --test: it is about the whole setup`)
    }
    if (values.json && command !== 'watch') {
        throw new ScriptArgumentsError(`--json is for watch only: ${command} prints its reply as JSON always`)
    }
    return {
        help: false,
        ...readCommon(values),
        command,
        testSetupId: readId(values.setup, 'setup'),
        testId: takesTest ? readId(values.test, 'test') : null,
        json: values.json ?? false,
    }
}
