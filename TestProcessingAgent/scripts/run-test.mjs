#!/usr/bin/env node
// run-test.mjs: StartTest, AbortTest, GetState and the state events of the agent of a test setup, without the UI
// (#476). A tool for a person: node scripts/run-test.mjs --help. It prints the reply as JSON. How to use it with the
// services of the local stack: TestProcessingAgent/docs/runtime-and-deployment.md, "The scripts". Not in the image.

import { parseRunTestArgs, RUN_TEST_HELP, ScriptArgumentsError } from './lib/arguments.mjs'
import { AGENT_REQUEST_TOPIC, AGENT_STATE_TOPIC, ScriptKafka, ScriptKafkaError } from './lib/kafka.mjs'
import { setupLine, stateLine } from './lib/state-lines.mjs'


const NO_AGENT = 'no agent of a test setup has run on this broker yet: start one (docs/runtime-and-deployment.md), and check --broker'

const REQUEST_TYPES = { start: 'StartTest', abort: 'AbortTest', state: 'GetState' }

/** start, abort, state: one request, its reply as JSON; the exit code says whether it is a Success. */
async function request(kafka, options) {
    const type = REQUEST_TYPES[options.command]
    const data = options.testId === null
        ? { testSetupId: options.testSetupId }
        : { testSetupId: options.testSetupId, testId: options.testId }
    const reply = await kafka.request(AGENT_REQUEST_TOPIC, { type, data }, {
        userId: options.userId,
        timeoutMs: options.timeoutMs,
        noReply: `no agent serves test setup ${options.testSetupId} on ${options.brokers.join(',')} now. Check that its service `
            + 'runs (docker compose ps, docker logs), then send again. A StartTest may still have been taken: look with state',
    })
    console.log(JSON.stringify(reply, null, 2))
    return reply.status === 'Success' ? 0 : 1
}

/** watch: the state events of the setup, until Ctrl+C. */
async function watch(kafka, options) {
    let lastSetupLine = null
    await kafka.watch(AGENT_STATE_TOPIC, ({ key, value }) => {
        if (key !== String(options.testSetupId)) {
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
        const line = setupLine(state)
        if (line !== lastSetupLine) {
            console.log(line)
            lastSetupLine = line
        }
        console.log(stateLine(state))
    }, options.timeoutMs)
    console.error(`Watching the state events of test setup ${options.testSetupId} (one every 5 s and after every change). Ctrl+C ends it.`)
    await new Promise((resolve) => {
        process.once('SIGINT', resolve)
        process.once('SIGTERM', resolve)
    })
    return 0
}

async function main(argv) {
    let options
    try {
        options = parseRunTestArgs(argv)
    }
    catch (error) {
        if (error instanceof ScriptArgumentsError) {
            console.error(error.message)
            return 2
        }
        throw error
    }
    if (options.help) {
        console.log(RUN_TEST_HELP)
        return 0
    }
    const topics = options.command === 'watch'
        ? [{ topic: AGENT_STATE_TOPIC, missing: NO_AGENT }]
        : [{ topic: AGENT_REQUEST_TOPIC, missing: NO_AGENT }, { topic: `${AGENT_REQUEST_TOPIC}.reply`, missing: NO_AGENT }]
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
