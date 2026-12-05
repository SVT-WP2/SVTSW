import { INestApplication } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Test } from '@nestjs/testing'
import { SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import { AppModule, SvtWpAgentNextLifecycle } from '../../src/app'
import { createSvtWpAgentNextConfig, SvtWpAgentNextConfig } from '../../src/config'
import { SvtWpAgentNextDbClient } from '../../src/modules/db'
import { SvtWpAgentNextFakeDbClient } from '../../src/modules/db/testing'
import { SvtWpAgentNextDispatcher, SvtWpAgentNextReply } from '../../src/modules/dispatch'
import { SvtWpAgentNextInstanceRole, SvtWpAgentNextInstanceService } from '../../src/modules/kafka'
import { SvtWpAgentNextStateService } from '../../src/modules/state'
import { SvtWpAgentNextToolCommands, SvtWpAgentNextToolProcess } from '../../src/modules/tool'
import { svtWpAgentNextFakeToolCommand } from '../../src/modules/tool/testing'


/**
 * One agent in this process, as `main.ts` starts it, for one machine name, with the fake client of the DB agent (or the
 * real one) and the broker of `.env.test`. Several of them can run side by side: each has its own configuration. Its
 * tool is the fake tool of the specs (`test/fake-tool/fake-tool.mjs`) unless `env` names another one
 * (`SVT_WP_AGENT_NEXT_TOOL_COMMAND`: the tool spec runs the real `wptool`).
 */
export class SvtWpAgentNextTestAgent {

    private constructor(
        readonly machineName: string,
        readonly app: INestApplication,
        /** The fake client of the DB agent, or `null` when the agent uses the real one. */
        readonly db: SvtWpAgentNextFakeDbClient | null,
    ) {
    }

    get role(): SvtWpAgentNextInstanceRole {
        return this.app.get(SvtWpAgentNextInstanceService).role
    }

    get dispatcher(): SvtWpAgentNextDispatcher {
        return this.app.get(SvtWpAgentNextDispatcher)
    }

    get state(): SvtWpAgentNextStateService {
        return this.app.get(SvtWpAgentNextStateService)
    }

    get tool(): SvtWpAgentNextToolProcess {
        return this.app.get(SvtWpAgentNextToolProcess)
    }

    get commands(): SvtWpAgentNextToolCommands {
        return this.app.get(SvtWpAgentNextToolCommands)
    }

    /**
     * Starts an agent; resolves once its consumer of requests has joined its group. `db`: the fake client of the DB
     * agent, or `null` for the real client (`SvtWpAgentNextKafkaDbClient`, on the same broker). `env` overrides variables
     * of `.env.test`; the tool is the fake tool unless it names `SVT_WP_AGENT_NEXT_TOOL_COMMAND`.
     */
    static async start(
        machineName: string,
        db: SvtWpAgentNextFakeDbClient | null = new SvtWpAgentNextFakeDbClient(),
        env: Record<string, string> = {},
    ): Promise<SvtWpAgentNextTestAgent> {
        const config: SvtWpAgentNextConfig = createSvtWpAgentNextConfig({
            ...process.env,
            SVT_WP_AGENT_NEXT_TOOL_COMMAND: svtWpAgentNextFakeToolCommand(),
            ...env,
            SVT_WP_AGENT_NEXT_MACHINE_NAME: machineName,
        })
        let builder = Test.createTestingModule({ imports: [AppModule] })
            .overrideProvider(ConfigService)
            .useValue(new ConfigService(config))
        if (db) {
            builder = builder.overrideProvider(SvtWpAgentNextDbClient).useValue(db)
        }
        const moduleRef = await builder.compile()
        const app = moduleRef.createNestApplication({ logger: config.logLevels })
        await app.init()
        await app.get(SvtWpAgentNextLifecycle).start()
        return new SvtWpAgentNextTestAgent(machineName, app, db)
    }

    /**
     * A session message through the dispatcher (#432), as the user `userId` (the header `svt_userId`), once the record of
     * the machine was read from the DB (before that the session messages answer 503, without it 404).
     */
    async session(
        type: 'OpenSession' | 'CloseSession' | 'TakeOverSession',
        userId = 12,
        data: Record<string, unknown> = {},
    ): Promise<SvtWpAgentNextReply> {
        await vi.waitFor(() => expect(this.state.current.machine).not.toBeNull(), { timeout: 30_000, interval: 100 })
        return this.dispatcher.handle({
            type: SvtWpAgentNextKafka.MessageType[type],
            data: { wpMachineName: this.machineName, ...data },
            userId: String(userId),
            correlationId: null,
            receivedAt: new Date(),
        })
    }

    /** Opens a session for the user (12 by default): the commands that change the machine need it (#432). */
    async openSession(userId = 12): Promise<void> {
        const reply = await this.session('OpenSession', userId)
        if (reply.status !== 'Success') {
            throw new Error(`OpenSession failed: ${JSON.stringify(reply)}`)
        }
    }

    /** Stops the agent as a clean stop does (the consumer leaves its group at once). */
    async stop(): Promise<void> {
        await this.app.close()
    }

}
