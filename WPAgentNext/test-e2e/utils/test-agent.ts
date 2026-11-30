import { INestApplication } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Test } from '@nestjs/testing'

import { AppModule, SvtWpAgentNextLifecycle } from '../../src/app'
import { createSvtWpAgentNextConfig, SvtWpAgentNextConfig } from '../../src/config'
import { SvtWpAgentNextDbClient } from '../../src/modules/db'
import { SvtWpAgentNextFakeDbClient } from '../../src/modules/db/testing'
import { SvtWpAgentNextDispatcher } from '../../src/modules/dispatch'
import { SvtWpAgentNextInstanceRole, SvtWpAgentNextInstanceService } from '../../src/modules/kafka'


/**
 * One agent in this process, as `main.ts` starts it, for one machine name, with the fake client of the DB agent and the
 * broker of `.env.test`. Several of them can run side by side: each has its own configuration.
 */
export class SvtWpAgentNextTestAgent {

    private constructor(
        readonly machineName: string,
        readonly app: INestApplication,
        readonly db: SvtWpAgentNextFakeDbClient,
    ) {
    }

    get role(): SvtWpAgentNextInstanceRole {
        return this.app.get(SvtWpAgentNextInstanceService).role
    }

    get dispatcher(): SvtWpAgentNextDispatcher {
        return this.app.get(SvtWpAgentNextDispatcher)
    }

    /** Starts an agent; resolves once its consumer of requests has joined its group. */
    static async start(machineName: string, db = new SvtWpAgentNextFakeDbClient()): Promise<SvtWpAgentNextTestAgent> {
        const config: SvtWpAgentNextConfig = createSvtWpAgentNextConfig({ ...process.env, SVT_WP_AGENT_NEXT_MACHINE_NAME: machineName })
        const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
            .overrideProvider(ConfigService)
            .useValue(new ConfigService(config))
            .overrideProvider(SvtWpAgentNextDbClient)
            .useValue(db)
            .compile()
        const app = moduleRef.createNestApplication({ logger: config.logLevels })
        await app.init()
        await app.get(SvtWpAgentNextLifecycle).start()
        return new SvtWpAgentNextTestAgent(machineName, app, db)
    }

    /** Stops the agent as a clean stop does (the consumer leaves its group at once). */
    async stop(): Promise<void> {
        await this.app.close()
    }

}
