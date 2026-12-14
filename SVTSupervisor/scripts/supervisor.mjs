#!/usr/bin/env node
// supervisor.mjs: RunTests, CancelTests, GetState and the state events of the Supervisor, without the UI (#487). A tool
// for a person: node scripts/supervisor.mjs --help. How to use it with the services of the local stack:
// SVTSupervisor/docs/runtime-and-deployment.md, "The script". Not in the image.

import { parseSupervisorArgs, ScriptArgumentsError, SUPERVISOR_HELP } from './lib/arguments.mjs'
import { ScriptKafka, ScriptKafkaError, SUPERVISOR_REQUEST_TOPIC, SUPERVISOR_STATE_KEY, SUPERVISOR_STATE_TOPIC } from './lib/kafka.mjs'
import { exitCodeOf, replyLines, stateLine, supervisorLine } from './lib/lines.mjs'


const NO_SUPERVISOR = 'no Supervisor has run on this broker yet: start one (docs/runtime-and-deployment.md), and check --broker'

const REQUEST_TYPES = { run: 'RunTests', cancel: 'CancelTests', state: 'GetState' }

/** run, cancel, state: one request; its lines (or the reply as JSON); the exit code says whether all went well. */
async function request(kafka, options) {
    const type = REQUEST_TYPES[options.command]
    const data = options.command === 'state' ? {} : { testIds: options.testIds }
    const reply = await kafka.request(SUPERVISOR_REQUEST_TOPIC, { type, data }, {
        userId: options.userId,
        timeoutMs: options.timeoutMs,
        noReply: `no Supervisor answers on ${options.brokers.join(',')} now. Check that its service runs (docker compose ps, `
            + 'docker logs svt.supervisor)'
            + (options.command === 'state' ? '' : `. ${type} may still have been served: look with state, or at the list of the `
                + 'tests, before you send it again'),
    })
    if (options.json) {
        console.log(JSON.stringify(reply, null, 2))
    }
    else if (options.command === 'state' && reply.status === 'Success') {
        console.log(supervisorLine(reply.data.state))
        console.log(stateLine(reply.data.state))
    }
    else {
        for (const line of replyLines(reply)) {
            console.log(line)
        }
    }
    return exitCodeOf(reply)
}

/** watch: the state events of the Supervisor, until Ctrl+C. */
async function watch(kafka, options) {
    let lastSupervisorLine = null
    await kafka.watch(SUPERVISOR_STATE_TOPIC, ({ key, value }) => {
        if (key !== SUPERVISOR_STATE_KEY) {
            return
        }
        if (options.json) {
            console.log(JSON.stringify(value))
            return
        }
        const state = value?.data?.state
        if (!state) {
            console.log(`An event that is not a state: ${JSON.stringify(value)}`)
            return
        }
        const line = supervisorLine(state)
        if (line !== lastSupervisorLine) {
            console.log(line)
            lastSupervisorLine = line
        }
        console.log(stateLine(state))
    }, options.timeoutMs)
    console.error('Watching the state events of the Supervisor (one every 5 s and after every change). Ctrl+C ends it.')
    await new Promise((resolve) => {
        process.once('SIGINT', resolve)
        process.once('SIGTERM', resolve)
    })
    return 0
}

async function main(argv) {
    let options
    try {
        options = parseSupervisorArgs(argv)
    }
    catch (error) {
        if (error instanceof ScriptArgumentsError) {
            console.error(error.message)
            return 2
        }
        throw error
    }
    if (options.help) {
        console.log(SUPERVISOR_HELP)
        return 0
    }
    // The script creates no topic: a consumer of a topic that is not there would make the broker create it with its
    // defaults (CLAUDE.md, "Gotchas"), so it refuses at once when the Supervisor has not made its topics yet.
    const topics = options.command === 'watch'
        ? [{ topic: SUPERVISOR_STATE_TOPIC, missing: NO_SUPERVISOR }]
        : [{ topic: SUPERVISOR_REQUEST_TOPIC, missing: NO_SUPERVISOR }, { topic: `${SUPERVISOR_REQUEST_TOPIC}.reply`, missing: NO_SUPERVISOR }]
    const kafka = await ScriptKafka.connect(options.brokers, topics)
    try {
        return options.command === 'watch' ? await watch(kafka, options) : await request(kafka, options)
    }
    catch (error) {
        // Said at once: the close below may take a few seconds when the broker is slow or gone.
        if (error instanceof ScriptKafkaError) {
            console.error(error.message)
            return 1
        }
        throw error
    }
    finally {
        await kafka.close()
    }
}

main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error) => {
        console.error(error instanceof ScriptKafkaError ? error.message : error)
        process.exit(1)
    },
)
