import { Inject, Injectable, Logger, OnApplicationShutdown, Optional } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'

import { SvtWpAgentNextConfig } from '../../config'
import { buildSvtWpAgentNextCommandList, SvtWpAgentNextCommandList } from '../commands'
import { SvtWpAgentNextStatePublisher } from '../state'

import { runSvtWpAgentNextToolDescribe, SvtWpAgentNextDescribeRun } from './svt-wp-agent-next-tool-describe'
import { SvtWpAgentNextToolProcess } from './svt-wp-agent-next-tool-process.service'
import { svtWpAgentNextToolEnv } from './svt-wp-agent-next-tool-spawn'
import {
    SVT_WP_AGENT_NEXT_TOOL_DEFAULT_SETTINGS,
    SVT_WP_AGENT_NEXT_TOOL_SETTINGS,
    SvtWpAgentNextToolSettings,
} from './svt-wp-agent-next-tool.models'


/**
 * The command list of `GetCommands` (the plan, "The command list"), built by `buildSvtWpAgentNextCommandList` of
 * `modules/commands` from the `describe` of the tool at run time.
 *
 * `<SVT_WP_AGENT_NEXT_TOOL_COMMAND> describe` runs as a short process of its own (10 s at most; it needs no machine): at
 * the start of the agent, again after every later start of the tool, and at every tick of the state timer while it has
 * never worked. Until it works the list has the command of the agent only (`RestartTool`), with `toolVersion: null`; after a run
 * that fails, the last list that worked stays.
 */
@Injectable()
export class SvtWpAgentNextToolCommands implements OnApplicationShutdown {

    private readonly logger = new Logger(SvtWpAgentNextToolCommands.name)
    private readonly settings: SvtWpAgentNextToolSettings
    private readonly words: string[]
    private readonly testing: boolean
    private list: SvtWpAgentNextCommandList = buildSvtWpAgentNextCommandList(null)
    private worked = false
    private run: SvtWpAgentNextDescribeRun | null = null
    private failing = false
    private stopped = false

    constructor(
        configService: ConfigService<SvtWpAgentNextConfig, true>,
        toolProcess: SvtWpAgentNextToolProcess,
        publisher: SvtWpAgentNextStatePublisher,
        @Optional() @Inject(SVT_WP_AGENT_NEXT_TOOL_SETTINGS) settings?: SvtWpAgentNextToolSettings,
    ) {
        this.settings = settings ?? SVT_WP_AGENT_NEXT_TOOL_DEFAULT_SETTINGS
        this.words = configService.get('toolCommand', { infer: true })
        this.testing = configService.get('toolTesting', { infer: true })
        // The first start of the tool comes with the start of the agent, which runs describe itself.
        toolProcess.onReady((ready, start) => {
            if (start > 1) {
                void this.refresh()
            }
        })
        publisher.onTick(() => {
            if (!this.worked) {
                void this.refresh()
            }
        })
    }

    /** `describe` has worked at least once in this run of the agent. */
    get everWorked(): boolean {
        return this.worked
    }

    /** The answer of `GetCommands`: a copy. */
    commands(): SvtWpAgentNextCommandList {
        return structuredClone(this.list)
    }

    /**
     * Runs `describe` and builds the list from it. One run at a time: a call while one runs waits for that one. After
     * {@link stop} it runs nothing (a tick or a start of the tool can still come during the stop of the agent).
     */
    async refresh(): Promise<void> {
        if (this.stopped) {
            return
        }
        if (this.run) {
            await this.run.result
            return
        }
        const run = runSvtWpAgentNextToolDescribe(this.words, svtWpAgentNextToolEnv(this.testing), this.settings.describeTimeoutMs)
        this.run = run
        try {
            const result = await run.result
            if ('error' in result) {
                const message = `The command list of the tool could not be read (${result.error})${
                    this.worked ? ': the last one stays' : ': only the commands of the agent are offered, it is tried again'}`
                if (this.failing) {
                    this.logger.debug(message)
                }
                else {
                    this.logger.warn(message)
                }
                this.failing = true
                return
            }
            this.list = buildSvtWpAgentNextCommandList(result.describe)
            this.worked = true
            this.failing = false
            this.logger.log(`The command list: ${result.describe.tool} ${result.describe.version}, ${this.list.commands.length} commands`)
        }
        finally {
            this.run = null
        }
    }

    /** The stop of the agent: a run of `describe` that is still going ends, and no other one starts. */
    stop(): void {
        this.stopped = true
        this.run?.cancel()
    }

    onApplicationShutdown(): void {
        this.stop()
    }

}
