import { Module } from '@nestjs/common'

import { SvtWpAgentNextStateModule } from '../state'

import { SvtWpAgentNextToolCommands } from './svt-wp-agent-next-tool-commands.service'
import { SvtWpAgentNextToolProcess } from './svt-wp-agent-next-tool-process.service'
import { SVT_WP_AGENT_NEXT_TOOL_DEFAULT_SETTINGS, SVT_WP_AGENT_NEXT_TOOL_SETTINGS } from './svt-wp-agent-next-tool.models'


/** The tool process `wptool serve`, its client of the JSON lines, and the command list from `wptool describe`. */
@Module({
    imports: [SvtWpAgentNextStateModule],
    providers: [
        { provide: SVT_WP_AGENT_NEXT_TOOL_SETTINGS, useValue: SVT_WP_AGENT_NEXT_TOOL_DEFAULT_SETTINGS },
        SvtWpAgentNextToolProcess,
        SvtWpAgentNextToolCommands,
    ],
    exports: [SvtWpAgentNextToolProcess, SvtWpAgentNextToolCommands],
})
export class SvtWpAgentNextToolModule {
}
