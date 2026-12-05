import { SvtWpAgentNextDbClient, SvtWpAgentNextDbReply } from '../db'


/**
 * The client of the DB agent in the mock: there is none. The start and the stop of #428 (`SvtWpAgentNextLifecycle`)
 * call its `start` and `stop`, which do nothing; nothing of the mock sends a request, and one would be refused. The
 * mock's data is in memory (`SvtWpAgentNextMockDb`).
 */
export class SvtWpAgentNextMockDbClient extends SvtWpAgentNextDbClient {

    override get isReady(): boolean {
        return true
    }

    request(type: string): Promise<SvtWpAgentNextDbReply> {
        return Promise.reject(new Error(`The mock agent has no DB agent (${type}): its data is in memory`))
    }

}
