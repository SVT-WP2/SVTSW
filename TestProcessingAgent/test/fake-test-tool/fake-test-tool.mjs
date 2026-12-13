// The fake test tool of the specs of TestProcessingAgent (#475): a small Node program that speaks the JSON lines of a
// test tool of the profile test/0.1 (Documentation/Tools/tool-contract.md, "Test tools"), in the style of
// WPAgentNext/test/fake-tool/fake-tool.mjs. A spec names it in SVT_TEST_PROCESSING_AGENT_TOOLS as a list of words,
// [process.execPath, <the path of this file>, ...options]; the agent adds `describe`, or
// `serve --no-log-file --log-level <level> --abort-at-end-of-input`.
//
// The options, before the mode (so each tool of a spec can behave its own way):
//   --family=<name>        the family of `describe` (Fake)
//   --grace=<s>            abortGraceSeconds of every test type (1)
//   --describe=<how>       fail (exit code 1), slow (never ends), garbage (not JSON), two (two JSON objects),
//                          no-profile (profiles: []), bad-test-type (a test type without summary), not-a-list
//                          (testTypes is an object)
//   --describe-from=<file> describe: the how of --describe is the text of this file (empty: a good describe), so that a
//                          spec can change the answer of a tool between two asks
//   --ready=<how>          serve: none (never ready), no-profile (ready without profiles), exit (exit code 4 before ready)
//   --ready-delay=<ms>     serve: the wait before `ready`
//   --busy-after-reply=<ms> serve: after the reply of RunTest the tool takes the next request only after ms (as the kit
//                          does while it ends a request): a request that comes meanwhile waits, and the end of the input
//                          drops it (a WARNING `a request waited; it is not run`)
//
// serve: `ready`, a `status` event `{}`, then one request at a time; a control line `{"control": "abort", "id"}` aborts
// the running request with that id, or a later one with it (the kit keeps the id). With --abort-at-end-of-input the end
// of the input aborts the running RunTest and drops the requests that wait; the tool ends after the reply, with exit
// code 0, or 1 when the reply cannot be written (the output is closed: its host died). Without it the tool ends after
// the running request. SIGTERM ends it with 143.
//
// At its start in serve mode it writes fake-start.json into its working directory: { args, cwd, pid } (args: its words
// after the program and this file).
//
// RunTest: its testConfig (the text of the DB) is parsed as JSON; a text that is not JSON acts as {}. It writes
// fake-request.json into outputDir (the params as it got them), then runs `steps` steps of `stepMs`, a progress event
// each, and writes result.json and its reply as the kit does. The keys of the test configuration:
//   steps (2), stepMs (20)     the steps and the wait of each
//   result (SUCCESS)           resultStatus of the reply; message: the message of the test
//   finishedAt                 finishedAt of the reply instead of now
//   reply                      success (the default), error (an Error reply: code, errorMessage; nothing ran),
//                              none (no reply ever: it ignores the abort and the end of the input), exit (ends at
//                              exitAtStep with exitCode, no reply and no result.json)
//   exitAtStep (1), exitCode (3)
//   onAbort                    cancel (the default: CANCELLED at the next step), ignore (runs to its end), slow
//                              (CANCELLED after abortMs), hang (no reply after the abort)
//   abortMs (500)
//   ignoreTerm                 SIGTERM does not end it during this test
//   logLine                    { level, text }: one log line on the error output at the start of the test

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'


const argv = process.argv.slice(2)
const options = {}
let index = 0
while (index < argv.length && argv[index].startsWith('--')) {
    const [key, value] = argv[index].slice(2).split('=')
    options[key] = value ?? 'true'
    index += 1
}
const mode = argv[index]
const modeArgs = argv.slice(index + 1)
const family = options.family ?? 'Fake'
const grace = Number(options.grace ?? 1)

const log = (level, text, then) => process.stderr.write(`2026-12-12 10:00:00,000 ${level} fake-test-tool: ${text}\n`, then)

if (mode === 'describe') {
    describe()
}
else if (mode === 'serve') {
    serve()
}
else {
    process.stderr.write(`fake-test-tool: unknown mode ${mode}\n`)
    process.exit(2)
}

function describe() {
    const testType = (name, summary) => ({
        name,
        summary,
        abortGraceSeconds: grace,
        testConfig: { steps: { type: 'integer', required: false } },
        setupConfig: {},
    })
    const document = {
        tool: 'fake-test-tool',
        version: '9.9.9',
        contract: '0.2',
        profiles: ['test/0.1'],
        family,
        commands: [
            { name: 'RunTest', summary: 'Run one test', level: 'User', changesMachine: true, context: [], params: {}, interruptible: true },
            { name: 'Shutdown', summary: 'End the tool', level: 'User', changesMachine: false, context: [], params: {} },
        ],
        testTypes: [testType('Other', 'Another test type'), testType('Run', 'Runs as its test configuration says')],
    }
    const how = options['describe-from'] ? readFileSync(options['describe-from'], 'utf8').trim() : options.describe
    switch (how) {
        case 'fail':
            process.stderr.write('fake-test-tool: describe failed on purpose\n')
            process.exit(1)
            break
        case 'slow':
            setInterval(() => undefined, 1000)
            return
        case 'garbage':
            process.stdout.write('this is not a command list\n')
            return
        case 'two':
            process.stdout.write(`${JSON.stringify(document)}\n${JSON.stringify(document)}\n`)
            return
        case 'no-profile':
            document.profiles = []
            break
        case 'bad-test-type':
            document.testTypes = [{ name: 'Run', abortGraceSeconds: grace }]
            break
        case 'not-a-list':
            document.testTypes = { Run: {} }
            break
    }
    process.stdout.write(`${JSON.stringify(document, null, 2)}\n`)
}

function serve() {
    const abortAtEnd = modeArgs.includes('--abort-at-end-of-input')
    writeFileSync(join(process.cwd(), 'fake-start.json'), JSON.stringify({ args: argv, cwd: process.cwd(), pid: process.pid }))

    let running = null
    let ended = false
    let ignoreTerm = false
    const queue = []
    const abortedIds = []

    const write = (message, then) => process.stdout.write(`${JSON.stringify(message)}\n`, then)
    process.stdout.on('error', () => {
        log('WARNING', 'The output of the tool cannot be written: the host has gone; the tool ends')
        process.exit(1)
    })

    process.on('SIGTERM', () => {
        if (!ignoreTerm) {
            log('WARNING', 'SIGTERM: the tool ends')
            process.exit(143)
        }
    })

    const next = () => {
        running = null
        if (ended && abortAtEnd) {
            for (const line of queue.splice(0)) {
                log('WARNING', `The end of the input: a request waited; it is not run: ${line.slice(0, 80)}`)
            }
        }
        if (queue.length) {
            run(queue.shift())
        }
        else if (ended) {
            process.exit(0)
        }
    }

    const run = (line) => {
        let request
        try {
            request = JSON.parse(line)
        }
        catch {
            write({ status: 'Error', error: { code: 400, message: 'The line is not JSON' } })
            return
        }
        if (request.control !== undefined) {
            control(request)
            return
        }
        running = { request, aborted: abortedIds.includes(request.id) }
        if (request.command === 'Shutdown') {
            log('INFO', `Shutdown ${request.id}`)
            write({ id: request.id, status: 'Success', data: { message: 'Shutting down' } }, () => process.exit(0))
            return
        }
        if (request.command !== 'RunTest') {
            write({ id: request.id, status: 'Error', error: { code: 404, message: `Unknown command: ${request.command}` } })
            next()
            return
        }
        runTest(running)
    }

    const control = (line) => {
        if (line.control !== 'abort') {
            log('WARNING', 'A control line that the tool does not know, dropped')
            return
        }
        if (running && (line.id === undefined || line.id === running.request.id)) {
            log('INFO', `abort of ${running.request.id}`)
            running.aborted = true
            running.onAbort?.()
        }
        else if (line.id !== undefined) {
            abortedIds.push(line.id)
        }
    }

    const runTest = (current) => {
        const { request } = current
        const params = request.params ?? {}
        let config = {}
        try {
            const parsed = JSON.parse(params.testConfig)
            config = typeof parsed === 'object' && parsed !== null ? parsed : {}
        }
        catch {
            config = {}
        }
        const outputDir = params.outputDir
        mkdirSync(outputDir, { recursive: true })
        writeFileSync(join(outputDir, 'fake-request.json'), JSON.stringify(params))
        if (config.logLine) {
            log(config.logLine.level, config.logLine.text)
        }
        log('INFO', `RunTest ${request.id}`)
        if (config.reply === 'error') {
            write({ id: request.id, status: 'Error', error: { code: config.code ?? 400, message: config.errorMessage ?? 'testConfig: refused' } })
            next()
            return
        }
        ignoreTerm = config.ignoreTerm === true
        const steps = config.steps ?? 2
        const stepMs = config.stepMs ?? 20
        const startedAt = new Date().toISOString()
        let step = 0
        let replied = false

        const reply = (resultStatus, text) => {
            if (replied) {
                return
            }
            replied = true
            const data = {
                message: `${params.testType} ${resultStatus}${text ? `: ${text}` : ''}`,
                resultStatus,
                testType: params.testType,
                startedAt,
                finishedAt: config.finishedAt ?? new Date().toISOString(),
                outputDir,
                files: ['fake-request.json', 'result.json'],
                summary: { steps: step },
            }
            writeFileSync(join(outputDir, 'result.json'), `${JSON.stringify({ ...data, meta: params.meta ?? {} }, null, 2)}\n`)
            write({ id: request.id, status: 'Success', data }, () => setTimeout(next, Number(options['busy-after-reply'] ?? 0)))
        }

        const cancelled = () => reply('CANCELLED', `after step ${step} of ${steps}`)

        current.onAbort = () => {
            switch (config.onAbort) {
                case 'ignore':
                case 'hang':
                    return
                case 'slow':
                    setTimeout(cancelled, config.abortMs ?? 500)
                    return
                default:
                    // At the next step.
            }
        }
        if (config.reply === 'none') {
            current.onAbort = () => undefined
            current.hanging = true
            setInterval(() => undefined, 1000)
            return
        }

        const tick = () => {
            if (current.aborted && (config.onAbort ?? 'cancel') === 'cancel') {
                cancelled()
                return
            }
            if (current.aborted && config.onAbort === 'hang') {
                current.hanging = true
                setInterval(() => undefined, 1000)
                return
            }
            if (current.aborted && config.onAbort === 'slow') {
                return
            }
            if (step >= steps) {
                reply(config.result ?? 'SUCCESS', config.message ?? '')
                return
            }
            step += 1
            if (config.reply === 'exit' && step === (config.exitAtStep ?? 1)) {
                log('ERROR', `exit at step ${step}`, () => process.exit(config.exitCode ?? 3))
                return
            }
            write({ id: request.id, event: 'progress', data: { step, totalSteps: steps, percent: Math.round((step / steps) * 1000) / 10, message: `step ${step}` } })
            setTimeout(tick, stepMs)
        }
        if (current.aborted) {
            cancelled()
            return
        }
        setTimeout(tick, stepMs)
    }

    const start = () => {
        if (options.ready === 'exit') {
            log('ERROR', 'exit before ready', () => process.exit(4))
            return
        }
        if (options.ready === 'none') {
            setInterval(() => undefined, 1000)
            return
        }
        const ready = { event: 'ready', tool: 'fake-test-tool', version: '9.9.9', contract: '0.2' }
        if (options.ready !== 'no-profile') {
            ready.profiles = ['test/0.1']
        }
        write(ready)
        write({ event: 'status', data: {} })
        let pending = ''
        process.stdin.on('data', (chunk) => {
            pending += chunk.toString('utf8')
            let end = pending.indexOf('\n')
            while (end >= 0) {
                const line = pending.slice(0, end).trim()
                pending = pending.slice(end + 1)
                end = pending.indexOf('\n')
                if (!line) {
                    continue
                }
                let parsed = null
                try {
                    parsed = JSON.parse(line)
                }
                catch {
                    // run() answers it
                }
                if (parsed && parsed.control !== undefined) {
                    control(parsed)
                }
                else if (running) {
                    queue.push(line)
                }
                else {
                    run(line)
                }
            }
        })
        process.stdin.on('end', () => {
            ended = true
            if (!running) {
                process.exit(0)
            }
            if (abortAtEnd && !running.hanging) {
                log('INFO', 'The end of the input: RunTest is asked to stop')
                running.aborted = true
                running.onAbort?.()
            }
        })
        process.stdin.on('error', () => undefined)
    }

    setTimeout(start, Number(options['ready-delay'] ?? 0))
}
