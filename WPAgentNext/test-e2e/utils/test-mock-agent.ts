import { INestApplication } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Test } from '@nestjs/testing'

import { SvtWpAgentNextLifecycle } from '../../src/app'
import { createSvtWpAgentNextMockConfig, SvtWpAgentNextMockAgent, SvtWpAgentNextMockAppModule } from '../../src/modules/mock'
import { SvtWpAgentNextStateService } from '../../src/modules/state'


/**
 * One mock agent in this process, as `main.mock.ts` starts it, for one machine name, on the broker of `.env.test`. `env`
 * overrides variables of `.env.test` (the speed, the users file).
 */
export class SvtWpAgentNextTestMockAgent {

    private constructor(
        readonly machineName: string,
        readonly app: INestApplication,
    ) {
    }

    get state(): SvtWpAgentNextStateService {
        return this.app.get(SvtWpAgentNextStateService)
    }

    get mock(): SvtWpAgentNextMockAgent {
        return this.app.get(SvtWpAgentNextMockAgent)
    }

    /** Starts a mock agent; resolves once its consumer of requests has joined its group. */
    static async start(machineName: string, env: Record<string, string> = {}): Promise<SvtWpAgentNextTestMockAgent> {
        const config = createSvtWpAgentNextMockConfig({
            ...process.env,
            ...env,
            SVT_WP_AGENT_NEXT_MACHINE_NAME: machineName,
        })
        const moduleRef = await Test.createTestingModule({ imports: [SvtWpAgentNextMockAppModule] })
            .overrideProvider(ConfigService)
            .useValue(new ConfigService(config))
            .compile()
        const app = moduleRef.createNestApplication({ logger: config.logLevels })
        await app.init()
        await app.get(SvtWpAgentNextLifecycle).start()
        return new SvtWpAgentNextTestMockAgent(machineName, app)
    }

    async stop(): Promise<void> {
        await this.app.close()
    }

}
