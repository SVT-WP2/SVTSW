import { resolve } from 'node:path'

import { SvtWpAgentNextToolLogger } from '../svt-wp-agent-next-tool.models'


/** The fake tool of the specs (`test/fake-tool/fake-tool.mjs`): its commands and variables are listed at its top. */
export const SVT_WP_AGENT_NEXT_FAKE_TOOL = resolve(__dirname, '../../../../test/fake-tool/fake-tool.mjs')

/** The `describe` that the fake tool prints (`test/fake-tool/describe.json`). */
export const SVT_WP_AGENT_NEXT_FAKE_TOOL_DESCRIBE = resolve(__dirname, '../../../../test/fake-tool/describe.json')

/** The words of the fake tool: this Node and the program. */
export function svtWpAgentNextFakeToolWords(): string[] {
    return [process.execPath, SVT_WP_AGENT_NEXT_FAKE_TOOL]
}

/** `SVT_WP_AGENT_NEXT_TOOL_COMMAND` for the fake tool: a JSON list (the paths can have spaces). */
export function svtWpAgentNextFakeToolCommand(): string {
    return JSON.stringify(svtWpAgentNextFakeToolWords())
}

export type SvtWpAgentNextLoggedLine = { level: 'log' | 'warn' | 'error' | 'debug'; message: string }

/** A logger that keeps every line, for a spec to read. */
export class SvtWpAgentNextRecordingLogger implements SvtWpAgentNextToolLogger {

    readonly lines: SvtWpAgentNextLoggedLine[] = []

    log(message: string): void {
        this.lines.push({ level: 'log', message })
    }

    warn(message: string): void {
        this.lines.push({ level: 'warn', message })
    }

    error(message: string): void {
        this.lines.push({ level: 'error', message })
    }

    debug(message: string): void {
        this.lines.push({ level: 'debug', message })
    }

    /** The messages of one level. */
    of(level: SvtWpAgentNextLoggedLine['level']): string[] {
        return this.lines.filter((line) => line.level === level).map((line) => line.message)
    }

}
