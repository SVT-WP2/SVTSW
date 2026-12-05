import { readSvtWpAgentNextToolDescribe, SvtWpAgentNextToolDescribe } from '../commands'

import { killSvtWpAgentNextToolTree, spawnSvtWpAgentNextToolChild } from './svt-wp-agent-next-tool-spawn'
import { svtWpAgentNextExitText } from './svt-wp-agent-next-tool.models'


/** The outcome of one run of `describe`: the command list of the tool, or why there is none. */
export type SvtWpAgentNextDescribeResult = { describe: SvtWpAgentNextToolDescribe } | { error: string }

/** One run of `describe` that is still going: its outcome, and a way to end it early (the stop of the agent). */
export type SvtWpAgentNextDescribeRun = {
    result: Promise<SvtWpAgentNextDescribeResult>
    cancel: () => void
}

/** More output than any command list: `describe` prints no such thing. */
const MAX_OUTPUT_BYTES = 10 * 1024 * 1024
/** The end of the error output that the error of a failed run quotes. */
const ERROR_TAIL_CHARS = 500

/**
 * Runs `<words> describe` as a short process of its own (it needs no machine and no config) and reads its command list
 * (`readSvtWpAgentNextToolDescribe`). The child is started as the tool is (`spawnSvtWpAgentNextToolChild`); after
 * `timeoutMs` it is killed. Never rejects: a failure is `{ error }`, with the exit and the end of the error output.
 */
export function runSvtWpAgentNextToolDescribe(
    words: readonly string[],
    env: NodeJS.ProcessEnv,
    timeoutMs: number,
): SvtWpAgentNextDescribeRun {
    let cancel = () => undefined as void
    const result = new Promise<SvtWpAgentNextDescribeResult>((resolve) => {
        let child: ReturnType<typeof spawnSvtWpAgentNextToolChild>
        try {
            child = spawnSvtWpAgentNextToolChild(words, ['describe'], env, ['ignore', 'pipe', 'pipe'])
        }
        catch (error) {
            resolve({ error: `describe could not be started: ${error instanceof Error ? error.message : String(error)}` })
            return
        }
        const output: Buffer[] = []
        let outputBytes = 0
        let errorOutput = ''
        let done = false
        let timer: NodeJS.Timeout | undefined = undefined
        const finish = (outcome: SvtWpAgentNextDescribeResult) => {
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
                void killSvtWpAgentNextToolTree(child)
            }
        }
        timer = setTimeout(() => end(`describe did not end within ${timeoutMs / 1000} s`), timeoutMs)
        cancel = () => end('describe was stopped')
        child.stdout?.on('data', (chunk: Buffer) => {
            outputBytes += chunk.length
            if (outputBytes > MAX_OUTPUT_BYTES) {
                end(`describe printed more than ${MAX_OUTPUT_BYTES} bytes`)
                return
            }
            output.push(chunk)
        })
        child.stderr?.on('data', (chunk: Buffer) => {
            errorOutput = (errorOutput + chunk.toString('utf8')).slice(-ERROR_TAIL_CHARS)
        })
        child.stdout?.on('error', () => undefined)
        child.stderr?.on('error', () => undefined)
        child.on('error', (error: Error) => {
            if (child.pid === undefined) {
                finish({ error: `describe could not be started: ${error.message}` })
            }
        })
        child.on('close', (code: number | null, signal: NodeJS.Signals | null) => {
            if (code !== 0) {
                const tail = errorOutput.trim().split(/\r?\n/).pop() ?? ''
                finish({ error: `describe ended with ${svtWpAgentNextExitText({ code, signal })}${tail ? `: ${tail}` : ''}` })
                return
            }
            try {
                finish({ describe: readSvtWpAgentNextToolDescribe(JSON.parse(Buffer.concat(output).toString('utf8'))) })
            }
            catch (error) {
                finish({ error: `describe printed no command list: ${error instanceof Error ? error.message : String(error)}` })
            }
        })
    })
    return { result, cancel: () => cancel() }
}
