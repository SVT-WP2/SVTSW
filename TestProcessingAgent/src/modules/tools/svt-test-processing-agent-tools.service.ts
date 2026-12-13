import { Inject, Injectable, Logger, OnApplicationShutdown } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { EpicTestProcessingTool } from 'svt-ts-types'

import { SvtTestProcessingAgentConfig } from '../../config'
import { isSameJson, SvtTestProcessingAgentStateService } from '../state'
import { SVT_TEST_PROCESSING_AGENT_TOOL_SETTINGS, SvtTestProcessingAgentToolSettings } from '../tool'

import {
    readSvtTestProcessingAgentToolDescribe,
    runSvtTestProcessingAgentToolDescribe,
    SvtTestProcessingAgentDescribeRun,
    svtTestProcessingAgentToolNotOk,
} from './svt-test-processing-agent-tool-describe'


/** The `error` of a tool before its first `describe` has ended. */
export const SVT_TEST_PROCESSING_AGENT_TOOL_NOT_ASKED = 'The agent has not asked the tool for its describe yet'

type Entry = {
    family: string
    words: readonly string[]
    tool: EpicTestProcessingTool
    /** The run of `describe` that is on its way: a second caller waits for the same one. */
    asking: Promise<EpicTestProcessingTool> | null
    run: SvtTestProcessingAgentDescribeRun | null
}

/**
 * The tools of this instance (#475, D12): one per family of `SVT_TEST_PROCESSING_AGENT_TOOLS`. At the start
 * ({@link start}) and then every `describeRefreshMs` the agent runs `<words> describe` for each family and reads it with
 * its own reader. `tools` of the state shows every family of the configuration, sorted by family, each `ok` or with the
 * `error` that says why not. A tool that is not `ok` is asked again by {@link ensure}, at the next `StartTest` for its
 * family. Two callers that ask for one family at the same time share one run of `describe`.
 */
@Injectable()
export class SvtTestProcessingAgentTools implements OnApplicationShutdown {

    private readonly logger = new Logger(SvtTestProcessingAgentTools.name)
    private readonly entries = new Map<string, Entry>()
    private readonly firstRound: Promise<void>
    private resolveFirstRound!: () => void
    private timer?: NodeJS.Timeout
    /** {@link stop} was called: no new run of `describe`. */
    private stopped = false

    constructor(
        configService: ConfigService<SvtTestProcessingAgentConfig, true>,
        private readonly state: SvtTestProcessingAgentStateService,
        @Inject(SVT_TEST_PROCESSING_AGENT_TOOL_SETTINGS) private readonly settings: SvtTestProcessingAgentToolSettings,
    ) {
        // Sorted by family already (the configuration sorts them).
        for (const { family, words } of configService.get('tools', { infer: true })) {
            const tool = svtTestProcessingAgentToolNotOk(family, SVT_TEST_PROCESSING_AGENT_TOOL_NOT_ASKED)
            this.entries.set(family, { family, words, tool, asking: null, run: null })
        }
        this.firstRound = new Promise((resolve) => {
            this.resolveFirstRound = resolve
        })
        if (!this.entries.size) {
            this.resolveFirstRound()
        }
        this.publish()
    }

    /** The families of the configuration, sorted. */
    get families(): string[] {
        return [...this.entries.keys()]
    }

    /** The tools as the state shows them, sorted by family. */
    get list(): EpicTestProcessingTool[] {
        return [...this.entries.values()].map(({ tool }) => structuredClone(tool))
    }

    /** The longest `abortGraceSeconds` of the test types of the tools that are `ok`; 0 without one. */
    get longestAbortGraceSeconds(): number {
        const graces = [...this.entries.values()].flatMap(({ tool }) => tool.testTypes.map((testType) => testType.abortGraceSeconds))
        return Math.max(0, ...graces)
    }

    /** The command line of the tool of a family, or `null` when this instance has none. */
    words(family: string): readonly string[] | null {
        return this.entries.get(family)?.words ?? null
    }

    /** Asks every tool for its `describe` now, and then every `describeRefreshMs`. */
    start(): void {
        this.stopped = false
        clearInterval(this.timer)
        void this.askAll().then(() => this.resolveFirstRound())
        this.timer = setInterval(() => void this.askAll(), this.settings.describeRefreshMs)
    }

    /** Ends the timer and every run of `describe` that is on its way. */
    stop(): void {
        this.stopped = true
        clearInterval(this.timer)
        this.timer = undefined
        for (const entry of this.entries.values()) {
            entry.run?.cancel()
        }
    }

    onApplicationShutdown(): void {
        this.stop()
    }

    /** Resolves once every tool was asked once since the start (`ok` or not); at once for an instance without tools. */
    described(): Promise<void> {
        return this.firstRound
    }

    /**
     * The tool of a family for a `StartTest`: `null` when this instance has none; when it is not `ok`, it is asked again
     * first, and the answer of that new `describe` is returned.
     */
    async ensure(family: string): Promise<EpicTestProcessingTool | null> {
        const entry = this.entries.get(family)
        if (!entry) {
            return null
        }
        if (entry.tool.ok) {
            return structuredClone(entry.tool)
        }
        return structuredClone(await this.ask(entry))
    }

    private async askAll(): Promise<void> {
        await Promise.all([...this.entries.values()].map((entry) => this.ask(entry)))
    }

    /** One run of `describe` for a family, or the one that is on its way. */
    private ask(entry: Entry): Promise<EpicTestProcessingTool> {
        if (entry.asking) {
            return entry.asking
        }
        if (this.stopped) {
            return Promise.resolve(entry.tool)
        }
        const run = runSvtTestProcessingAgentToolDescribe(entry.words, process.env, this.settings.describeTimeoutMs)
        entry.run = run
        entry.asking = run.result
            .then((result) => 'error' in result
                ? svtTestProcessingAgentToolNotOk(entry.family, result.error)
                : readSvtTestProcessingAgentToolDescribe(entry.family, result.document))
            .then((tool) => {
                this.take(entry, tool)
                return tool
            })
            .finally(() => {
                entry.asking = null
                entry.run = null
            })
        return entry.asking
    }

    /** The answer of a `describe`: into the state, and into the log when it changed. */
    private take(entry: Entry, tool: EpicTestProcessingTool): void {
        const before = entry.tool
        entry.tool = tool
        if (isSameJson(before, tool)) {
            return
        }
        if (tool.ok) {
            const testTypes = tool.testTypes.map(({ name }) => name).join(', ') || 'none'
            this.logger.log(`The tool of family ${tool.family}: ${tool.tool ?? '?'} ${tool.version ?? '?'}, test types ${testTypes}`)
        }
        else {
            this.logger.warn(`The tool of family ${tool.family} cannot run tests: ${tool.error ?? ''}`)
        }
        this.publish()
    }

    private publish(): void {
        this.state.update({ tools: this.list })
    }

}
