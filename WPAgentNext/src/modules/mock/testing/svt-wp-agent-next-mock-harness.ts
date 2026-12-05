import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Global, Module } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Test, TestingModule } from '@nestjs/testing'
import { ProducerRecord } from 'kafkajs'
import { EpicWpAgentState } from 'svt-ts-types'

import { shapeOfStateEvent, svtWpAgentNextReplyProblems } from '../../contract'
import { SvtWpAgentNextDispatcher, SvtWpAgentNextDispatchModule, SvtWpAgentNextReply } from '../../dispatch'
import { SvtWpAgentNextStateHandlersModule } from '../../handlers/state'
import { SvtWpAgentNextInstanceService, SvtWpAgentNextKafkaProducer } from '../../kafka'
import { SvtWpAgentNextStatePublisher, SvtWpAgentNextStateService } from '../../state'
import { SvtWpAgentNextMockAgent } from '../svt-wp-agent-next-mock-agent.service'
import { createSvtWpAgentNextMockConfig, SvtWpAgentNextMockConfig } from '../svt-wp-agent-next-mock-config'
import { SvtWpAgentNextMockModule } from '../svt-wp-agent-next-mock.module'


/** A users file of the mock, by id. */
export type SvtWpAgentNextMockHarnessUsers = Record<string, { name: string; role: string; isActive?: boolean }>

export type SvtWpAgentNextMockHarnessOptions = {
    /** Variables of the mock's environment (the machine name, the broker and a fast speed are set). */
    env?: Record<string, string>
    /** The users file; absent: the default rule. */
    users?: SvtWpAgentNextMockHarnessUsers
    /** Make the instance active at the start (it reads its "DB"); default true. */
    active?: boolean
}

const SILENT = { log: () => undefined, error: () => undefined, warn: () => undefined, debug: () => undefined, verbose: () => undefined }

/**
 * The mock agent in the process, with no broker: the dispatcher of #428, `GetState`, and the mock's module, as the mock
 * app has them; the producer is a fake that keeps every record. Each reply that {@link send} gets, and each state event,
 * is checked against the types of the contract (`modules/contract`); the problems are in {@link problems}.
 */
export class SvtWpAgentNextMockHarness {

    static readonly MACHINE = 'WPMOCK'

    private constructor(
        readonly moduleRef: TestingModule,
        readonly config: SvtWpAgentNextMockConfig,
        /** Every record that the fake producer got: the state events. */
        readonly sent: ProducerRecord[],
        /** What did not fit the contract: of a reply, or of a state event. */
        readonly problems: string[],
        private readonly folder: string | null,
    ) {
    }

    get agent(): SvtWpAgentNextMockAgent {
        return this.moduleRef.get(SvtWpAgentNextMockAgent)
    }

    get stateService(): SvtWpAgentNextStateService {
        return this.moduleRef.get(SvtWpAgentNextStateService)
    }

    get state(): EpicWpAgentState {
        return this.stateService.snapshot()
    }

    get instance(): SvtWpAgentNextInstanceService {
        return this.moduleRef.get(SvtWpAgentNextInstanceService)
    }

    get publisher(): SvtWpAgentNextStatePublisher {
        return this.moduleRef.get(SvtWpAgentNextStatePublisher)
    }

    /** The state documents of the events that the publisher sent so far. */
    get events(): EpicWpAgentState[] {
        return this.sent.flatMap((record) => record.messages.map((message) => {
            const value = JSON.parse(String(message.value)) as { data: { state: EpicWpAgentState } }
            return value.data.state
        }))
    }

    static async start(options: SvtWpAgentNextMockHarnessOptions = {}): Promise<SvtWpAgentNextMockHarness> {
        let folder: string | null = null
        const env: Record<string, string> = {
            SVT_WP_AGENT_NEXT_MACHINE_NAME: SvtWpAgentNextMockHarness.MACHINE,
            SVT_WP_AGENT_NEXT_KAFKA_BROKER: 'localhost:9',
            SVT_WP_AGENT_NEXT_MOCK_SPEED: '0.01',
            ...options.env,
        }
        if (options.users) {
            folder = mkdtempSync(join(tmpdir(), 'svt-wp-agent-next-mock-'))
            const file = join(folder, 'users.json')
            writeFileSync(file, JSON.stringify(options.users))
            env['SVT_WP_AGENT_NEXT_MOCK_USERS'] = file
        }
        const config = createSvtWpAgentNextMockConfig(env)

        @Global()
        @Module({ providers: [{ provide: ConfigService, useValue: new ConfigService(config) }], exports: [ConfigService] })
        class SvtWpAgentNextMockHarnessConfigModule {
        }

        const sent: ProducerRecord[] = []
        const problems: string[] = []
        const producer = {
            isConnected: true,
            send: (record: ProducerRecord) => {
                sent.push(record)
                for (const message of record.messages) {
                    problems.push(...shapeOfStateEvent.problems(JSON.parse(String(message.value)), 'event'))
                }
                return Promise.resolve()
            },
            connect: () => Promise.resolve(),
            disconnect: () => Promise.resolve(),
        }
        const moduleRef = await Test.createTestingModule({
            imports: [
                SvtWpAgentNextMockHarnessConfigModule,
                SvtWpAgentNextDispatchModule,
                SvtWpAgentNextStateHandlersModule,
                SvtWpAgentNextMockModule,
            ],
        })
            .overrideProvider(SvtWpAgentNextKafkaProducer)
            .useValue(producer)
            .setLogger(SILENT)
            .compile()
        await moduleRef.init()
        const harness = new SvtWpAgentNextMockHarness(moduleRef, config, sent, problems, folder)
        if (options.active !== false) {
            harness.instance.assigned([0])
        }
        return harness
    }

    /** Sends one request as the Kafka layer hands it over; `user` is the header `svt_userId` (a number, a text, or null). */
    async send(type: string, data: Record<string, unknown> = {}, user?: number | string | null): Promise<SvtWpAgentNextReply> {
        const reply = await this.moduleRef.get(SvtWpAgentNextDispatcher).handle({
            type,
            data: { wpMachineName: SvtWpAgentNextMockHarness.MACHINE, ...data },
            userId: user === undefined ? undefined : user === null ? null : String(user),
            correlationId: randomUUID(),
            receivedAt: new Date(),
        })
        this.problems.push(...svtWpAgentNextReplyProblems(type, reply).map((problem) => `${type}: ${problem}`))
        return reply
    }

    /** `ExecuteCommand` of one command. */
    command(
        command: string,
        user: number | string | null | undefined,
        params?: Record<string, unknown>,
        requestId?: string,
    ): Promise<SvtWpAgentNextReply> {
        return this.send('ExecuteCommand', { command, ...(params ? { params } : {}), ...(requestId ? { requestId } : {}) }, user)
    }

    async close(): Promise<void> {
        await this.moduleRef.close()
        if (this.folder) {
            rmSync(this.folder, { recursive: true, force: true })
        }
    }

}
