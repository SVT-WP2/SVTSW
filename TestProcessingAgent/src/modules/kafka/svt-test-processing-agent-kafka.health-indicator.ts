import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common'
import { HealthIndicatorResult, HealthIndicatorService } from '@nestjs/terminus'
import { Admin, logLevel } from 'kafkajs'

import { SvtTestProcessingAgentKafkaFactory } from './svt-test-processing-agent-kafka.factory'
import { errorText } from './svt-test-processing-agent-retry'


const CHECK_TIMEOUT_MS = 3000

/**
 * The indicator `kafka` of `GET /health`: the broker lists its topics within 3 s, through an admin client of its own.
 * The client is made at the first check and dropped after a failure, so that the next check connects again. The DB
 * agent and the record of the setup are not part of the health: the agent is healthy while it can talk to its broker,
 * also when it is standby.
 */
@Injectable()
export class SvtTestProcessingAgentKafkaHealthIndicator implements OnApplicationShutdown {

    private readonly logger = new Logger(SvtTestProcessingAgentKafkaHealthIndicator.name)
    private admin?: Admin

    constructor(
        private readonly kafkaFactory: SvtTestProcessingAgentKafkaFactory,
        private readonly healthIndicatorService: HealthIndicatorService,
    ) {
    }

    async isHealthy(key = 'kafka'): Promise<HealthIndicatorResult> {
        const indicator = this.healthIndicatorService.check(key)
        let timer: NodeJS.Timeout | undefined
        const timeout = new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error(`Kafka check timed out after ${CHECK_TIMEOUT_MS} ms`)), CHECK_TIMEOUT_MS)
        })
        try {
            await Promise.race([this.listTopics(), timeout])
            return indicator.up()
        }
        catch (error) {
            await this.dropAdmin()
            return indicator.down({ message: errorText(error) })
        }
        finally {
            clearTimeout(timer)
        }
    }

    async onApplicationShutdown(): Promise<void> {
        await this.dropAdmin()
    }

    private async listTopics(): Promise<string[]> {
        if (!this.admin) {
            this.admin = this.kafkaFactory.create('-health', logLevel.NOTHING).admin()
            await this.admin.connect()
        }
        return this.admin.listTopics()
    }

    private async dropAdmin(): Promise<void> {
        const admin = this.admin
        this.admin = undefined
        try {
            await admin?.disconnect()
        }
        catch (error) {
            this.logger.debug(`Kafka admin client not disconnected cleanly: ${errorText(error)}`)
        }
    }

}
