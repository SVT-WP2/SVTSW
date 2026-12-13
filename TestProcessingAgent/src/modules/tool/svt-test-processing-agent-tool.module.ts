import { Module } from '@nestjs/common'

import {
    SVT_TEST_PROCESSING_AGENT_TOOL_DEFAULT_SETTINGS,
    SVT_TEST_PROCESSING_AGENT_TOOL_SETTINGS,
} from './svt-test-processing-agent-tool.models'


/**
 * The waits of the agent around its tools (`SVT_TEST_PROCESSING_AGENT_TOOL_SETTINGS`, the defaults of #475). A spec
 * replaces them with shorter ones (`overrideProvider`). The client of one run of a tool is a plain class.
 */
@Module({
    providers: [{ provide: SVT_TEST_PROCESSING_AGENT_TOOL_SETTINGS, useValue: SVT_TEST_PROCESSING_AGENT_TOOL_DEFAULT_SETTINGS }],
    exports: [SVT_TEST_PROCESSING_AGENT_TOOL_SETTINGS],
})
export class SvtTestProcessingAgentToolModule {
}
