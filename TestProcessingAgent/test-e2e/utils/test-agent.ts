import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { INestApplication } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Test } from '@nestjs/testing'

import { AppModule, SvtTestProcessingAgentLifecycle } from '../../src/app'
import { createSvtTestProcessingAgentConfig, SvtTestProcessingAgentConfig } from '../../src/config'
import { SvtTestProcessingAgentDbClient } from '../../src/modules/db'
import { SvtTestProcessingAgentFakeDbClient } from '../../src/modules/db/testing'
import { SvtTestProcessingAgentDispatcher } from '../../src/modules/dispatch'
import { SvtTestProcessingAgentInstanceRole, SvtTestProcessingAgentInstanceService } from '../../src/modules/kafka'
import { SvtTestProcessingAgentRuns } from '../../src/modules/run'
import { SvtTestProcessingAgentStateService } from '../../src/modules/state'
import { SVT_TEST_PROCESSING_AGENT_TOOL_SETTINGS, SvtTestProcessingAgentToolSettings } from '../../src/modules/tool'


/**
 * One agent in this process, as `main.ts` starts it, for one test setup, with the fake client of the DB agent (or the
 * real one) and the broker of `.env.test`. Several of them can run side by side: each has its own configuration, and
 * its own new results folder in the temporary folder of the system (`svt-tpa-e2e-<setup id>-XXXXXX`, removed by
 * {@link stop}) unless `env` names one (`SVT_TEST_PROCESSING_AGENT_RESULTS_DIR`, left as it is).
 */
export class SvtTestProcessingAgentTestAgent {

    private constructor(
        readonly testSetupId: number,
        readonly app: INestApplication,
        /** The fake client of the DB agent, or `null` when the agent uses the real one. */
        readonly db: SvtTestProcessingAgentFakeDbClient | null,
        /** The results folder of the agent. */
        readonly resultsDir: string,
        /** The harness made the results folder: {@link stop} removes it. */
        private readonly ownResultsDir: boolean,
    ) {
    }

    get role(): SvtTestProcessingAgentInstanceRole {
        return this.app.get(SvtTestProcessingAgentInstanceService).role
    }

    get dispatcher(): SvtTestProcessingAgentDispatcher {
        return this.app.get(SvtTestProcessingAgentDispatcher)
    }

    get state(): SvtTestProcessingAgentStateService {
        return this.app.get(SvtTestProcessingAgentStateService)
    }

    get runs(): SvtTestProcessingAgentRuns {
        return this.app.get(SvtTestProcessingAgentRuns)
    }

    /**
     * Starts an agent; resolves once its consumer of requests has joined its group. `db`: the fake client of the DB
     * agent, or `null` for the real client (`SvtTestProcessingAgentKafkaDbClient`, on the same broker). `env` overrides
     * variables of `.env.test`; `settings` the waits around the tools (`SVT_TEST_PROCESSING_AGENT_TOOL_SETTINGS`).
     */
    static async start(
        testSetupId: number,
        db: SvtTestProcessingAgentFakeDbClient | null = new SvtTestProcessingAgentFakeDbClient(),
        env: Record<string, string> = {},
        settings?: SvtTestProcessingAgentToolSettings,
    ): Promise<SvtTestProcessingAgentTestAgent> {
        const ownResultsDir = env['SVT_TEST_PROCESSING_AGENT_RESULTS_DIR'] === undefined
        const config: SvtTestProcessingAgentConfig = createSvtTestProcessingAgentConfig({
            ...process.env,
            ...env,
            SVT_TEST_PROCESSING_AGENT_RESULTS_DIR: env['SVT_TEST_PROCESSING_AGENT_RESULTS_DIR']
                ?? mkdtempSync(join(tmpdir(), `svt-tpa-e2e-${testSetupId}-`)),
            SVT_TEST_PROCESSING_AGENT_SETUP_ID: String(testSetupId),
        })
        let builder = Test.createTestingModule({ imports: [AppModule] })
            .overrideProvider(ConfigService)
            .useValue(new ConfigService(config))
        if (settings) {
            builder = builder.overrideProvider(SVT_TEST_PROCESSING_AGENT_TOOL_SETTINGS).useValue(settings)
        }
        if (db) {
            builder = builder.overrideProvider(SvtTestProcessingAgentDbClient).useValue(db)
        }
        const moduleRef = await builder.compile()
        const app = moduleRef.createNestApplication({ logger: config.logLevels })
        await app.init()
        await app.get(SvtTestProcessingAgentLifecycle).start()
        return new SvtTestProcessingAgentTestAgent(testSetupId, app, db, config.resultsDir, ownResultsDir)
    }

    /** Stops the agent as a clean stop does (the consumer leaves its group at once); removes the results folder it made. */
    async stop(): Promise<void> {
        try {
            await this.app.close()
        }
        finally {
            if (this.ownResultsDir) {
                rmSync(this.resultsDir, { recursive: true, force: true })
            }
        }
    }

}
