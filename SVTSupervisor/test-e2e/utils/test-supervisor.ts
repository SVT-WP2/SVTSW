import { INestApplication } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Test } from '@nestjs/testing'

import { AppModule, SvtSupervisorLifecycle } from '../../src/app'
import { createSvtSupervisorConfig, SvtSupervisorConfig } from '../../src/config'
import {
    SVT_SUPERVISOR_AGENTS_DEFAULT_SETTINGS,
    SVT_SUPERVISOR_AGENTS_SETTINGS,
    SvtSupervisorAgents,
    SvtSupervisorAgentsSettings,
} from '../../src/modules/agents'
import { SvtSupervisorDbClient } from '../../src/modules/db'
import { SvtSupervisorFakeDbClient } from '../../src/modules/db/testing'
import { SvtSupervisorDispatcher } from '../../src/modules/dispatch'
import { SvtSupervisorInstanceRole, SvtSupervisorInstanceService, SvtSupervisorRequestConsumer } from '../../src/modules/kafka'
import { SvtSupervisorStateService } from '../../src/modules/state'


/**
 * One Supervisor in this process, as `main.ts` starts it, with the fake client of the DB agent and the broker of
 * `.env.test`. Several of them can run side by side (an active one and a standby one): each has its own configuration.
 */
export class SvtSupervisorTestSupervisor {

    private constructor(
        readonly app: INestApplication,
        /** The fake client of the DB agent. */
        readonly db: SvtSupervisorFakeDbClient,
        readonly version: string,
    ) {
    }

    get role(): SvtSupervisorInstanceRole {
        return this.app.get(SvtSupervisorInstanceService).role
    }

    get dispatcher(): SvtSupervisorDispatcher {
        return this.app.get(SvtSupervisorDispatcher)
    }

    get state(): SvtSupervisorStateService {
        return this.app.get(SvtSupervisorStateService)
    }

    get agents(): SvtSupervisorAgents {
        return this.app.get(SvtSupervisorAgents)
    }

    get requestConsumer(): SvtSupervisorRequestConsumer {
        return this.app.get(SvtSupervisorRequestConsumer)
    }

    /**
     * Starts a Supervisor; resolves once its consumer of requests has joined its group. `env` overrides variables of
     * `.env.test`; `agents` some of the waits of the agents and the queue (`SVT_SUPERVISOR_AGENTS_SETTINGS`, the rest
     * by default). Two Supervisors of one spec that share the queue share the fake client of the DB agent, `db`.
     */
    static async start(
        env: Record<string, string> = {},
        agents?: Partial<SvtSupervisorAgentsSettings>,
        db = new SvtSupervisorFakeDbClient(),
    ): Promise<SvtSupervisorTestSupervisor> {
        const config: SvtSupervisorConfig = createSvtSupervisorConfig({ ...process.env, ...env })
        let builder = Test.createTestingModule({ imports: [AppModule] })
            .overrideProvider(ConfigService)
            .useValue(new ConfigService(config))
            .overrideProvider(SvtSupervisorDbClient)
            .useValue(db)
        if (agents) {
            const settings: SvtSupervisorAgentsSettings = { ...SVT_SUPERVISOR_AGENTS_DEFAULT_SETTINGS, ...agents }
            builder = builder.overrideProvider(SVT_SUPERVISOR_AGENTS_SETTINGS).useValue(settings)
        }
        const moduleRef = await builder.compile()
        const app = moduleRef.createNestApplication({ logger: config.logLevels })
        await app.init()
        await app.get(SvtSupervisorLifecycle).start()
        return new SvtSupervisorTestSupervisor(app, db, config.version)
    }

    /** Stops the Supervisor as a clean stop does (the consumer leaves its group at once). */
    async stop(): Promise<void> {
        await this.app.close()
    }

}
