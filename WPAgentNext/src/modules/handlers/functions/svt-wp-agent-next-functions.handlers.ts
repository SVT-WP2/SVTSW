import { Injectable } from '@nestjs/common'
import { SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import { SvtWpAgentNextHandlerDefinition, SvtWpAgentNextHandlers, SvtWpAgentNextMessageHandlers } from '../../dispatch'
import { SvtWpAgentNextFunctions } from '../../functions'


/**
 * The functions (#462): one message type per function, `<Function>` with the reply `<Function>Reply`, each run by
 * `SvtWpAgentNextFunctions`. One handler per function that the service runs; a spec checks them against the table of
 * `svt-ts-types`.
 */
@Injectable()
@SvtWpAgentNextHandlers()
export class SvtWpAgentNextFunctionsHandlers implements SvtWpAgentNextMessageHandlers {

    constructor(private readonly functions: SvtWpAgentNextFunctions) {
    }

    getHandlerDefinitions(): SvtWpAgentNextHandlerDefinition<any, any>[] {
        return this.functions.names.map((name): SvtWpAgentNextHandlerDefinition<
            Record<string, unknown>,
            SvtWpAgentNextKafka.FunctionReplyMessageData
        > => ({
            type: name,
            replyType: `${name}Reply`,
            handle: (data, context) => this.functions.run(name, data, context),
        }))
    }

}
