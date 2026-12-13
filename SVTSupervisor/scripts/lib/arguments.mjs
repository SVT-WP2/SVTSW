// The command line of the script of a person without the UI (supervisor.mjs, #487): its options, their checks and its
// help text. Plain functions of the words of the command line, so that a unit spec can check them (arguments.spec.mjs).
// parseArgs of node:util reads the words: `--name value` and `--name=value`. The common options and their checks are
// those of TestProcessingAgent/scripts/lib/arguments.mjs (#476).

import { parseArgs } from 'node:util'


/** The broker of the local stack, as the host sees it (Dev/README.md, "Ports & addresses"). */
export const DEFAULT_BROKER = 'localhost:9085'

/** The largest id of a row: a PostgreSQL `integer`, as the Supervisor and the DB agent take it. */
export const MAX_ID = 2147483647

/** The most test ids of one RunTests or CancelTests (`SvtSupervisorKafka.MAX_TEST_IDS`). */
export const MAX_TEST_IDS = 100

/**
 * The default wait for a reply, in seconds. RunTests and CancelTests answer within about 25 s at most (a CancelTests
 * waits up to 10 s for a start and up to 10 s for its aborts: SVTSupervisor/docs/messages.md, §3); GetState and the start
 * of a watch are quick.
 */
export const DEFAULT_TIMEOUT_SECONDS = { run: 40, cancel: 40, state: 15, watch: 15 }

/** A command line that the script cannot run: its message says what is wrong and what to do. */
export class ScriptArgumentsError extends Error {

    constructor(message) {
        super(message)
        this.name = 'ScriptArgumentsError'
    }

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

/** How long the script waits for a reply, in seconds: a whole number from 1 to 600; `defaultSeconds` when it is not given. */
export function readTimeoutMs(value, defaultSeconds) {
    if (value === undefined) {
        return defaultSeconds * 1000
    }
    if (!/^[1-9][0-9]{0,2}$/.test(value) || Number(value) > 600) {
        throw new ScriptArgumentsError(`--timeout must be a number of seconds from 1 to 600, not "${value}"`)
    }
    return Number(value) * 1000
}

/** The tests of `--tests`: 1 to 100 different ids, with commas (spaces around them are fine), in their order. */
export function readTestIds(value) {
    const words = value.split(',').map((word) => word.trim())
    const ids = words.map((word) => {
        if (!/^[1-9][0-9]{0,9}$/.test(word) || Number(word) > MAX_ID) {
            throw new ScriptArgumentsError(
                `--tests must be a list of test ids with commas (for example 12,13,14), each a whole number from 1 to ${MAX_ID}, `
                + `not "${word}"`,
            )
        }
        return Number(word)
    })
    if (ids.length > MAX_TEST_IDS) {
        throw new ScriptArgumentsError(`--tests takes at most ${MAX_TEST_IDS} test ids, not ${ids.length}: send the rest in a second request`)
    }
    const twice = ids.find((id, index) => ids.indexOf(id) !== index)
    if (twice !== undefined) {
        throw new ScriptArgumentsError(`--tests names test ${twice} twice: name each test once`)
    }
    return ids
}

export const SUPERVISOR_COMMANDS = ['run', 'cancel', 'state', 'watch']

export const SUPERVISOR_HELP = `Talks to the Supervisor over Kafka, without the UI.

  node scripts/supervisor.mjs run --tests <id,id,...> --user <id>      RunTests: put tests into the queues of their setups
  node scripts/supervisor.mjs cancel --tests <id,id,...> --user <id>   CancelTests: end waiting tests, abort running ones
  node scripts/supervisor.mjs state                                    GetState: the state of the Supervisor now
  node scripts/supervisor.mjs watch                                    the state events, until Ctrl+C

run and cancel print one line per test (the outcome, and the message of a refused test); state prints the state of the
queues; watch prints one line per state event: for each test setup its phase, its test, the waiting tests and why the
queue waits.

Options:
  --tests <id,id,...>   run, cancel: 1 to ${MAX_TEST_IDS} different test ids (SvtTestList.id), with commas. The tests of a setup
                        run in the order of the queue: the order of their requests, then their ids
  --user <id>           run, cancel: the user of the header svt_userId; RunTests and CancelTests need a user with the
                        role User or above. A test starts with the user who queued it
  --json                print the reply whole as JSON (run, cancel, state), or every state event whole as one JSON
                        line (watch), instead of the lines of text
  --broker <host:port>  the Kafka broker of the Supervisor (default ${DEFAULT_BROKER}, the local stack)
  --timeout <s>         how long to wait for the start of the consumer of the script and the reply (default ${DEFAULT_TIMEOUT_SECONDS.run}
                        for run and cancel, ${DEFAULT_TIMEOUT_SECONDS.state} for state and watch). No reply: no Supervisor runs on
                        that broker now
  -h, --help            this text

The exit code is 0 for a reply with the status Success in which no test is refused, 1 for a refused test, another
status or no reply, 2 for a wrong command line. The script never sends a request twice: when run or cancel got no
reply, look with state, or at the list of the tests, before you send it again.
Needs: npm ci in SVTSupervisor/ (for kafkajs). See SVTSupervisor/docs/runtime-and-deployment.md.`

/** The command line of supervisor.mjs, as an object; `{ help: true }` for --help. */
export function parseSupervisorArgs(argv) {
    const { values, positionals } = read(argv, {
        broker: { type: 'string' },
        user: { type: 'string' },
        timeout: { type: 'string' },
        tests: { type: 'string' },
        json: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
    }, 'scripts/supervisor.mjs')
    if (values.help) {
        return { help: true }
    }
    const [command, ...rest] = positionals
    if (!SUPERVISOR_COMMANDS.includes(command)) {
        throw new ScriptArgumentsError(
            command === undefined
                ? `Name a command: ${SUPERVISOR_COMMANDS.join(', ')}. See node scripts/supervisor.mjs --help`
                : `Unknown command "${command}": it is one of ${SUPERVISOR_COMMANDS.join(', ')}. See --help`,
        )
    }
    if (rest.length > 0) {
        throw new ScriptArgumentsError(`supervisor.mjs takes one command, and "${rest[0]}" is a second word. See --help`)
    }
    const takesTests = command === 'run' || command === 'cancel'
    if (takesTests && values.tests === undefined) {
        throw new ScriptArgumentsError(`${command} needs --tests <id,id,...>: the ids of the tests`)
    }
    if (!takesTests && values.tests !== undefined) {
        throw new ScriptArgumentsError(`${command} takes no --tests: it is about all the queues`)
    }
    if (!takesTests && values.user !== undefined) {
        throw new ScriptArgumentsError(`${command} takes no --user: it needs no user`)
    }
    return {
        help: false,
        command,
        brokers: readBrokers(values.broker),
        userId: values.user === undefined ? null : readId(values.user, 'user'),
        timeoutMs: readTimeoutMs(values.timeout, DEFAULT_TIMEOUT_SECONDS[command]),
        testIds: takesTests ? readTestIds(values.tests) : null,
        json: values.json ?? false,
    }
}
