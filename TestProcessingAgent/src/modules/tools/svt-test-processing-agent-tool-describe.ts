import { tmpdir } from 'node:os'

import { EpicTestProcessingTool, EpicTestProcessingToolTestType } from 'svt-ts-types'

import {
    killSvtTestProcessingAgentToolTree,
    SVT_TEST_PROCESSING_AGENT_TEST_PROFILE,
    svtTestProcessingAgentCannotRun,
    svtTestProcessingAgentExitText,
    spawnSvtTestProcessingAgentToolChild,
} from '../tool'


/** The outcome of one run of `describe`: the JSON object that it printed, or why there is none. */
export type SvtTestProcessingAgentDescribeResult = { document: Record<string, unknown> } | { error: string }

/** One run of `describe` that is still going: its outcome, and a way to end it early (the stop of the agent). */
export type SvtTestProcessingAgentDescribeRun = {
    result: Promise<SvtTestProcessingAgentDescribeResult>
    cancel: () => void
}

/** More output than any command list: `describe` prints no such thing. */
const MAX_OUTPUT_BYTES = 10 * 1024 * 1024
/** The end of the error output that the error of a failed run quotes. */
const ERROR_TAIL_CHARS = 300

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The entry of `tools` of the state for a tool that cannot be used: the reason, and what the tool said of itself. */
export function svtTestProcessingAgentToolNotOk(
    family: string,
    error: string,
    document: Record<string, unknown> | null = null,
): EpicTestProcessingTool {
    const text = (key: string) => typeof document?.[key] === 'string' ? document[key] : null
    return { family, tool: text('tool'), version: text('version'), ok: false, error, testTypes: [] }
}

/**
 * The reader of the command list of a test tool (#475): the agent's own, not the one of WPAgentNext, which expects the
 * fields of the WP tool. It reads only what the agent needs: `tool`, `version`, `profiles`, `family` and `testTypes`
 * (each with `name`, `summary`, `abortGraceSeconds`). The tool is `ok` when `profiles` holds `test/0.1`, `family` is
 * the family of the configuration, and `testTypes` is a list of such entries with names that differ; otherwise `ok` is
 * false and `error` says why in one sentence. Keys that it does not read are ignored.
 */
export function readSvtTestProcessingAgentToolDescribe(family: string, document: Record<string, unknown>): EpicTestProcessingTool {
    const notOk = (error: string) => svtTestProcessingAgentToolNotOk(family, error, document)
    const profiles = Array.isArray(document['profiles']) ? document['profiles'].filter((item) => typeof item === 'string') : []
    if (!profiles.includes(SVT_TEST_PROCESSING_AGENT_TEST_PROFILE)) {
        return notOk(`The tool does not have the profile ${SVT_TEST_PROCESSING_AGENT_TEST_PROFILE} (its profiles: ${
            profiles.length ? profiles.join(', ') : 'none'})`)
    }
    const reported = document['family']
    if (reported !== family) {
        return notOk(typeof reported === 'string'
            ? `The tool reports the family ${JSON.stringify(reported)}, the configuration says ${JSON.stringify(family)}`
            : `The tool reports no family, the configuration says ${JSON.stringify(family)}`)
    }
    const entries = document['testTypes']
    if (!Array.isArray(entries)) {
        return notOk('The tool has no list of test types (testTypes)')
    }
    const testTypes: EpicTestProcessingToolTestType[] = []
    for (const [index, entry] of entries.entries()) {
        if (!isRecord(entry)) {
            return notOk(`Test type ${index + 1} of the tool is not an object`)
        }
        const name = entry['name']
        if (typeof name !== 'string' || name === '') {
            return notOk(`Test type ${index + 1} of the tool has no name`)
        }
        if (typeof entry['summary'] !== 'string') {
            return notOk(`The test type ${JSON.stringify(name)} of the tool has no summary`)
        }
        const grace = entry['abortGraceSeconds']
        if (typeof grace !== 'number' || !Number.isFinite(grace) || grace < 0) {
            return notOk(`The test type ${JSON.stringify(name)} of the tool has no abortGraceSeconds that is a number of 0 or more`)
        }
        if (testTypes.some((testType) => testType.name === name)) {
            return notOk(`The tool has the test type ${JSON.stringify(name)} twice`)
        }
        testTypes.push({ name, summary: entry['summary'], abortGraceSeconds: grace })
    }
    const text = (key: string) => typeof document[key] === 'string' ? document[key] : null
    return { family, tool: text('tool'), version: text('version'), ok: true, error: null, testTypes }
}

/**
 * Runs `<words> describe` as a short process of its own, as WPAgentNext does (in the temporary folder of the system,
 * with the environment of the agent, its own process group), and reads the one JSON object that it prints. After
 * `timeoutMs` it is killed. Never rejects: a failure is `{ error }`, one sentence that names the command.
 */
export function runSvtTestProcessingAgentToolDescribe(
    words: readonly string[],
    env: NodeJS.ProcessEnv,
    timeoutMs: number,
): SvtTestProcessingAgentDescribeRun {
    const command = `${words.join(' ')} describe`
    let cancel = () => undefined as void
    const result = new Promise<SvtTestProcessingAgentDescribeResult>((resolve) => {
        let child: ReturnType<typeof spawnSvtTestProcessingAgentToolChild>
        try {
            child = spawnSvtTestProcessingAgentToolChild(words, ['describe'], tmpdir(), env, ['ignore', 'pipe', 'pipe'])
        }
        catch (error) {
            resolve({ error: `${command} could not be started: ${error instanceof Error ? error.message : String(error)}` })
            return
        }
        const output: Buffer[] = []
        let outputBytes = 0
        let errorOutput = ''
        let done = false
        let timer: NodeJS.Timeout | undefined = undefined
        const finish = (outcome: SvtTestProcessingAgentDescribeResult) => {
            if (!done) {
                done = true
                clearTimeout(timer)
                resolve(outcome)
            }
        }
        /** Ends the run now: its outcome is `reason`, and the child is killed (its end is not waited for). */
        const end = (reason: string) => {
            if (!done) {
                finish({ error: reason })
                void killSvtTestProcessingAgentToolTree(child)
            }
        }
        timer = setTimeout(() => end(`${command} did not end within ${timeoutMs / 1000} s`), timeoutMs)
        cancel = () => end(`${command} was stopped: the agent stops`)
        child.stdout?.on('data', (chunk: Buffer) => {
            outputBytes += chunk.length
            if (outputBytes > MAX_OUTPUT_BYTES) {
                end(`${command} printed more than ${MAX_OUTPUT_BYTES} bytes`)
                return
            }
            output.push(chunk)
        })
        child.stderr?.on('data', (chunk: Buffer) => {
            errorOutput = (errorOutput + chunk.toString('utf8')).slice(-ERROR_TAIL_CHARS * 4)
        })
        child.stdout?.on('error', () => undefined)
        child.stderr?.on('error', () => undefined)
        child.on('error', (error: NodeJS.ErrnoException) => {
            if (child.pid === undefined) {
                finish({ error: `${command} could not be started: ${svtTestProcessingAgentCannotRun(error, words[0])}` })
            }
        })
        child.on('close', (code: number | null, signal: NodeJS.Signals | null) => {
            if (code !== 0) {
                const tail = (errorOutput.trim().split(/\r?\n/).pop() ?? '').slice(-ERROR_TAIL_CHARS)
                finish({ error: `${command} ended with ${svtTestProcessingAgentExitText({ code, signal })}${tail ? `: ${tail}` : ''}` })
                return
            }
            let document: unknown
            try {
                document = JSON.parse(Buffer.concat(output).toString('utf8'))
            }
            catch {
                finish({ error: `${command} printed something that is not one JSON object` })
                return
            }
            finish(isRecord(document) ? { document } : { error: `${command} printed JSON that is not an object` })
        })
    })
    return { result, cancel: () => cancel() }
}
