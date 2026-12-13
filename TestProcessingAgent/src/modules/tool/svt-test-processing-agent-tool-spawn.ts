import { ChildProcess, spawn, StdioOptions } from 'node:child_process'


/** Windows has no process groups and no signals: the stop of the tool is `taskkill /T /F` there. */
export const SVT_TEST_PROCESSING_AGENT_WINDOWS = process.platform === 'win32'

/**
 * Starts `<words> <args>` as a child process of a tool (`serve` and `describe`), as WPAgentNext starts its tool: no
 * shell, pipes for the streams, the environment of the agent, `cwd` as the working directory (the output folder of the
 * test for `serve`). On Linux the child leads a process group of its own (`detached`), so that a signal to the group
 * reaches everything the tool started, and Ctrl+C of the agent's terminal does not reach it; on Windows `windowsHide`
 * (no window, and a console of its own, so Ctrl+C of the agent's console does not reach it either). `spawn` reports a
 * program that cannot run with the `error` event of the child; a word that the system cannot take throws here.
 */
export function spawnSvtTestProcessingAgentToolChild(
    words: readonly string[],
    args: readonly string[],
    cwd: string,
    env: NodeJS.ProcessEnv,
    stdio: StdioOptions = 'pipe',
): ChildProcess {
    const [program, ...first] = words
    return spawn(program, [...first, ...args], {
        cwd,
        env,
        stdio,
        detached: !SVT_TEST_PROCESSING_AGENT_WINDOWS,
        windowsHide: true,
    })
}

/** Linux: a signal to the process group of the child. False on Windows, or when the group is gone. */
export function signalSvtTestProcessingAgentToolGroup(child: ChildProcess, signal: NodeJS.Signals): boolean {
    if (SVT_TEST_PROCESSING_AGENT_WINDOWS || child.pid === undefined) {
        return false
    }
    try {
        process.kill(-child.pid, signal)
        return true
    }
    catch {
        return false
    }
}

/**
 * Linux: a process of the child's process group still runs (the child itself, or something it started). False on
 * Windows (no groups), and once the group is gone. The id of a group is not given to a new process while the group has
 * a member, so a group that is gone cannot be mistaken for another one.
 */
export function svtTestProcessingAgentToolGroupAlive(child: ChildProcess): boolean {
    if (SVT_TEST_PROCESSING_AGENT_WINDOWS || child.pid === undefined) {
        return false
    }
    try {
        process.kill(-child.pid, 0)
        return true
    }
    catch {
        return false
    }
}

/**
 * Kills the child and everything it started: `SIGKILL` to its process group on Linux; `taskkill /pid <pid> /T /F` on
 * Windows (a venv's `python.exe` is a launcher that starts the real Python as its child). Resolves when the kill was
 * sent; the end of the child is its `close` event.
 */
export async function killSvtTestProcessingAgentToolTree(child: ChildProcess, taskkillWaitMs = 10_000): Promise<void> {
    if (child.pid === undefined) {
        return
    }
    if (!SVT_TEST_PROCESSING_AGENT_WINDOWS) {
        if (!signalSvtTestProcessingAgentToolGroup(child, 'SIGKILL')) {
            child.kill('SIGKILL')
        }
        return
    }
    await new Promise<void>((resolve) => {
        const taskkill = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
        const timer = setTimeout(resolve, taskkillWaitMs)
        const done = () => {
            clearTimeout(timer)
            resolve()
        }
        taskkill.on('error', done)
        taskkill.on('exit', done)
    })
    // taskkill finds no tree of a process that has ended: the child itself, in case.
    child.kill()
}
