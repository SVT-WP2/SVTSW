// What the two seed scripts share (seed-dummy.mjs, #476; seed-its3.mjs, #499): the client of the DB agent, the error of
// a refusal, and the frame of a run (the command line, --help, the broker, the seed, the output, the exit code).

import { ScriptArgumentsError } from './arguments.mjs'
import { DB_AGENT_REQUEST_TOPIC, ScriptKafka, ScriptKafkaError } from './kafka.mjs'


/** A request that the DB agent refused, a reply that the script cannot use, or a file that the script cannot use. */
export class SeedError extends Error {

    constructor(message) {
        super(message)
        this.name = 'SeedError'
    }

}

export const NO_DB_AGENT = 'start the DB agent (Dev/README.md), and check --broker'

/** The topics that a seed needs on the broker: the request topic of the DB agent and its reply topic. */
export const DB_AGENT_TOPICS = [
    { topic: DB_AGENT_REQUEST_TOPIC, missing: NO_DB_AGENT },
    { topic: `${DB_AGENT_REQUEST_TOPIC}.reply`, missing: NO_DB_AGENT },
]

/**
 * The client of the DB agent: `db(type, data, userId)` sends one request and resolves with its data on Success, else
 * rejects with a SeedError that quotes the refusal. `kafka` is a ScriptKafka (or anything with its `request`).
 */
export function dbAgent(kafka, options) {
    return async (type, data, userId = null) => {
        const reply = await kafka.request(
            DB_AGENT_REQUEST_TOPIC,
            { type, data },
            { userId, timeoutMs: options.timeoutMs, noReply: `the DB agent does not answer: ${NO_DB_AGENT}` },
        )
        if (reply.status !== 'Success') {
            throw new SeedError(`The DB agent refused ${type} (${reply.status}: ${reply.error?.message})`)
        }
        return reply.data
    }
}

/** The word of a line of the output: whether the script made a row or found it by its name. */
export function made(created) {
    return created ? 'created' : 'found'
}

/**
 * The run of a seed script, its exit code: 0 when it is done, 1 when the DB agent refused a request, a file cannot be
 * used or the broker does not answer, 2 for a wrong command line.
 *
 * - `parse(argv)`: the options (it throws a ScriptArgumentsError), `{ help: true }` for --help;
 * - `prepare(options)`: what the script reads before it connects (the files of the configurations): a missing file
 *   ends the script before it sends anything;
 * - `seed(db, options, prepared)`: the requests, through the client of the DB agent; its result is printed as JSON with
 *   --json, else by `print(result)`.
 *
 * `connect` is ScriptKafka.connect; a spec gives a fake one.
 */
export async function runSeed(argv, { parse, help, prepare, seed, print, connect = ScriptKafka.connect.bind(ScriptKafka) }) {
    let options
    try {
        options = parse(argv)
    }
    catch (error) {
        if (error instanceof ScriptArgumentsError) {
            console.error(error.message)
            return 2
        }
        throw error
    }
    if (options.help) {
        console.log(help)
        return 0
    }
    let prepared
    try {
        prepared = prepare(options)
    }
    catch (error) {
        if (error instanceof SeedError) {
            console.error(error.message)
            return 1
        }
        throw error
    }
    const kafka = await connect(options.brokers, DB_AGENT_TOPICS)
    try {
        const result = await seed(dbAgent(kafka, options), options, prepared)
        if (options.json) {
            console.log(JSON.stringify(result, null, 2))
        }
        else {
            print(result)
        }
        return 0
    }
    catch (error) {
        // Said at once: the close below may take a few seconds when the broker is slow or gone.
        if (error instanceof SeedError || error instanceof ScriptKafkaError) {
            console.error(error.message)
            return 1
        }
        throw error
    }
    finally {
        await kafka.close()
    }
}

/** Ends the process with the exit code of a run; an error that is not one of the script's own is printed whole. */
export function exitWith(run) {
    run.then(
        (code) => process.exit(code),
        (error) => {
            console.error(error instanceof SeedError || error instanceof ScriptKafkaError ? error.message : error)
            process.exit(1)
        },
    )
}
