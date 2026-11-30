// The fake tool of the specs of WPAgentNext (#429): a small Node program that speaks the JSON lines of `wptool serve`
// (Documentation/Tools/tool-contract.md) and misbehaves on request. The specs start it through
// SVT_WP_AGENT_NEXT_TOOL_COMMAND as a JSON list, [process.execPath, <the path of this file>]; the agent adds
// `serve --no-log-file --log-level <level>` (and `--mock`), or `describe`.
//
// serve: `ready`, a `status` event, then one request at a time. The end of the input ends it with exit code 0 (after
// the command that runs, as the real tool); SIGTERM with 143. Its commands:
//
//   Shutdown                       reply, then exit code 0
//   Initialize { address, port }   connect (default mock:0): reply, then a status event
//   Disconnect                     reply, then a status event when it was connected
//   ShowStatus                     reply with proberConnected
//   _Drop                          the connection is lost: a 503 reply, then a status event
//   _Status { connected, address, port }   reply, then that status event
//   _Echo                          reply with the params
//   _Wait { ms }                   reply after ms
//   _Hang                          never reply; the end of the input does not end it
//   _Crash { code, signal }        end at once with no reply: the code (default 3), or the signal (Linux)
//   _Garbage                       lines that are not protocol lines, then the reply
//   _NoId                          an Error 400 reply without id
//   _WrongId                       a reply with another id, then the right reply
//   _Flood { bytes }               bytes of log lines on the error output, then the reply
//   _Log { level, text }           one log line of that level on the error output, then the reply
//   _ReplyAndExit { code }         the reply and the exit at the same moment
//   _Split { at }                  the reply written in two chunks, cut in the middle of a line (at: 'line') or of a
//                                  character of several bytes (at: 'char')
//   _Progress                      two progress events with the id, one with another id, then the reply
//   _CloseInput { ms }             stops reading its input (a write to it is a broken pipe), replies, ends after ms
//   _Orphan { ms, stay }           starts a child that keeps the output open for ms, then ends with exit code 5 and no
//                                  reply: the output does not end with the process. With stay: true it does not end
//                                  (as _Hang), and logs `_Orphan: child <pid> runs` once the child runs
//   anything else                  an Error 404 reply
//
// The environment:
//   FAKE_TOOL_VERSION              the version of `ready` (9.9.9)
//   FAKE_TOOL_READY_DELAY_MS       wait before `ready`
//   FAKE_TOOL_NO_READY=1           never send `ready` (and stay until killed)
//   FAKE_TOOL_EXIT_AT_START=<code> end with this code before `ready`
//   FAKE_TOOL_IGNORE_TERM=1        SIGTERM does not end it
//   FAKE_TOOL_START=<file>         write { args, cwd, testing } there at the start: its words after the program, its
//                                  working directory, and WPTOOL_TESTING
//   FAKE_TOOL_REQUESTS=<file>      append one JSON line per request read: { command, early } (early: it came while
//                                  another one ran)
//   FAKE_TOOL_DESCRIBE             describe: `fail` (exit code 1), `slow` (never ends), `garbage` (not JSON); else the
//                                  file FAKE_TOOL_DESCRIBE_FILE, by default describe.json next to this file, without
//                                  the commands whose names start with _ unless WPTOOL_TESTING is 1 (as the real tool)

import { spawn } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'


const HERE = dirname(fileURLToPath(import.meta.url))
const env = process.env
const mode = process.argv[2]

if (mode === 'describe') {
    describe()
}
else if (mode === 'serve') {
    serve()
}
else {
    process.stderr.write(`fake-tool: unknown mode ${mode}\n`)
    process.exit(2)
}

function describe() {
    switch (env.FAKE_TOOL_DESCRIBE) {
        case 'fail':
            process.stderr.write('fake-tool: describe failed on purpose\n')
            process.exit(1)
            break
        case 'slow':
            setInterval(() => undefined, 1000)
            break
        case 'garbage':
            process.stdout.write('this is not a command list\n')
            break
        default: {
            const document = JSON.parse(readFileSync(env.FAKE_TOOL_DESCRIBE_FILE ?? join(HERE, 'describe.json'), 'utf8'))
            if (env.WPTOOL_TESTING !== '1') {
                document.commands = document.commands.filter((command) => !command.name.startsWith('_'))
            }
            process.stdout.write(`${JSON.stringify(document, null, 2)}
`)
        }
    }
}

function serve() {
    let connected = null
    let busy = false
    let ended = false
    let hanging = false
    const queue = []

    const write = (message) => process.stdout.write(`${JSON.stringify(message)}\n`)
    const reply = (request, data) => write({ id: request.id, status: 'Success', data })
    const failure = (request, code, message) => write({ id: request.id, status: 'Error', error: { code, message } })
    const status = () => write({ event: 'status', data: { machine: connected, proberConnected: connected !== null } })
    // `then` runs once the line is in the pipe: a reply or an exit after it cannot overtake it.
    const log = (level, text, then) => process.stderr.write(`2026-11-30 12:00:00,000 ${level} fake-tool: ${text}\n`, then)
    const record = (command, early) => {
        if (env.FAKE_TOOL_REQUESTS) {
            appendFileSync(env.FAKE_TOOL_REQUESTS, `${JSON.stringify({ command, early })}\n`)
        }
    }

    process.on('SIGTERM', () => {
        if (env.FAKE_TOOL_IGNORE_TERM !== '1') {
            log('WARNING', 'SIGTERM: the tool ends')
            process.exit(143)
        }
    })

    const done = () => {
        busy = false
        if (queue.length) {
            run(queue.shift())
        }
        else if (ended && !hanging) {
            process.exit(0)
        }
    }

    const commands = {
        Shutdown: (request) => {
            process.stdout.write(`${JSON.stringify({ id: request.id, status: 'Success', data: { message: 'Shutting down' } })}\n`, () => process.exit(0))
        },
        Initialize: (request) => {
            connected = { address: request.params.address ?? 'mock', port: request.params.port ?? 0 }
            reply(request, { message: `Initialized ${connected.address}:${connected.port}` })
            status()
            done()
        },
        Disconnect: (request) => {
            const was = connected !== null
            connected = null
            reply(request, { message: 'Disconnected' })
            if (was) {
                status()
            }
            done()
        },
        ShowStatus: (request) => {
            reply(request, { message: 'Status', proberConnected: connected !== null })
            done()
        },
        _Drop: (request) => {
            connected = null
            failure(request, 503, 'The connection to SENTIO was lost: fake. Run Initialize again.')
            status()
            done()
        },
        _Status: (request) => {
            connected = request.params.connected ? { address: request.params.address ?? 'mock', port: request.params.port ?? 0 } : null
            reply(request, { message: 'Status set' })
            status()
            done()
        },
        _Echo: (request) => {
            reply(request, { message: 'Echo', params: request.params })
            done()
        },
        _Wait: (request) => {
            setTimeout(() => {
                reply(request, { message: `Waited ${request.params.ms ?? 0} ms` })
                done()
            }, request.params.ms ?? 0)
        },
        _Hang: () => {
            hanging = true
            log('INFO', '_Hang: no reply, ever')
            setInterval(() => undefined, 1000)
        },
        _Crash: (request) => {
            log('ERROR', '_Crash: the tool ends with no reply')
            if (request.params.signal && process.platform !== 'win32') {
                process.kill(process.pid, request.params.signal)
            }
            else {
                process.exit(request.params.code ?? 3)
            }
        },
        _Garbage: (request) => {
            process.stdout.write('this is not JSON\n')
            process.stdout.write('[1, 2, 3]\n')
            process.stdout.write('"a text"\n')
            process.stdout.write('{"what": "neither an event nor a reply"}\n')
            process.stdout.write('{"event": "news", "data": {}}\n')
            process.stdout.write('{"event": "status", "data": "connected"}\n')
            process.stdout.write('{"event": "ready", "tool": "again", "version": "0", "contract": "0"}\n')
            process.stdout.write('\r\n   \n')
            write({ event: 'progress', data: { step: 1, of: 1 } })
            reply(request, { message: 'Garbage sent' })
            done()
        },
        _NoId: () => {
            write({ status: 'Error', error: { code: 400, message: 'The line is not JSON: fake' } })
            done()
        },
        _WrongId: (request) => {
            write({ id: 'not-the-one-in-flight', status: 'Success', data: { message: 'wrong' } })
            setTimeout(() => {
                reply(request, { message: 'The right one' })
                done()
            }, 50)
        },
        _Flood: (request) => {
            const line = `2026-11-30 12:00:00,000 DEBUG fake-tool: ${'x'.repeat(200)}\n`
            const lines = Math.ceil((request.params.bytes ?? 1024 * 1024) / line.length)
            for (let i = 1; i < lines; i++) {
                process.stderr.write(line)
            }
            // The reply only once the last line is in the pipe (the callback of its write), as a tool whose writes block:
            // a host that left the error output unread would never get it. Node may queue the writes of a pipe in memory.
            process.stderr.write(line, () => {
                reply(request, { message: `Flooded ${lines} lines` })
                done()
            })
        },
        _Log: (request) => {
            log(request.params.level ?? 'INFO', request.params.text ?? 'a line', () => {
                reply(request, { message: 'Logged' })
                done()
            })
        },
        _ReplyAndExit: (request) => {
            // The exit right after the write (its callback: the bytes are in the pipe), so that the agent can see the
            // `exit` event before the last `data`.
            const line = `${JSON.stringify({ id: request.id, status: 'Success', data: { message: 'Bye' } })}\n`
            process.stdout.write(line, () => process.exit(request.params.code ?? 0))
        },
        _Split: (request) => {
            const bytes = Buffer.from(`${JSON.stringify({ id: request.id, status: 'Success', data: { message: 'Grüße ✅ split' } })}\n`)
            const cut = request.params.at === 'char' ? bytes.indexOf(Buffer.from('✅')) + 1 : Math.floor(bytes.length / 2)
            process.stdout.write(bytes.subarray(0, cut))
            setTimeout(() => {
                process.stdout.write(bytes.subarray(cut))
                done()
            }, 100)
        },
        _Progress: (request) => {
            write({ id: request.id, event: 'progress', data: { step: 1, of: 2, what: 'first' } })
            write({ id: 'another', event: 'progress', data: { step: 9, of: 9 } })
            write({ id: request.id, event: 'progress', data: { step: 2, of: 2, what: 'second' } })
            reply(request, { message: 'Sent 2 progress events' })
            done()
        },
        _Orphan: (request) => {
            const child = spawn(process.execPath, ['-e', `setTimeout(() => undefined, ${request.params.ms ?? 3000})`], {
                stdio: ['ignore', 'inherit', 'inherit'],
                windowsHide: true,
            })
            if (request.params.stay) {
                // The tool stays too, as _Hang: what ends it must end its child as well, or the output stays open.
                hanging = true
                setInterval(() => undefined, 1000)
                child.on('spawn', () => log('INFO', `_Orphan: child ${child.pid} runs`))
                return
            }
            setTimeout(() => process.exit(5), 100)
        },
        _CloseInput: (request) => {
            process.stdin.destroy()
            reply(request, { message: 'The input is closed' })
            setTimeout(() => process.exit(0), request.params.ms ?? 500)
        },
    }

    const run = (raw) => {
        busy = true
        let request
        try {
            request = JSON.parse(raw)
        }
        catch {
            write({ status: 'Error', error: { code: 400, message: 'The line is not JSON' } })
            done()
            return
        }
        request.params ??= {}
        const command = commands[request.command]
        if (command) {
            command(request)
        }
        else {
            failure(request, 404, `Unknown command: ${request.command}`)
            done()
        }
    }

    const start = () => {
        if (env.FAKE_TOOL_START) {
            appendFileSync(env.FAKE_TOOL_START, `${JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), testing: env.WPTOOL_TESTING ?? null })}
`)
        }
        if (env.FAKE_TOOL_EXIT_AT_START) {
            log('ERROR', 'exit at start', () => process.exit(Number(env.FAKE_TOOL_EXIT_AT_START)))
            return
        }
        if (env.FAKE_TOOL_NO_READY === '1') {
            setInterval(() => undefined, 1000)
            return
        }
        write({ event: 'ready', tool: 'fake-tool', version: env.FAKE_TOOL_VERSION ?? '9.9.9', contract: '0.1' })
        status()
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
                let command = '?'
                try {
                    command = JSON.parse(line).command
                }
                catch {
                    // run() answers it
                }
                record(command, busy)
                if (busy) {
                    queue.push(line)
                }
                else {
                    run(line)
                }
            }
        })
        process.stdin.on('end', () => {
            ended = true
            if (!busy && !hanging) {
                process.exit(0)
            }
        })
        process.stdin.on('error', () => undefined)
    }

    setTimeout(start, Number(env.FAKE_TOOL_READY_DELAY_MS ?? 0))
}
