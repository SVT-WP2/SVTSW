import { Controller, Get } from '@nestjs/common'
import { HealthCheck, HealthCheckResult, HealthCheckService } from '@nestjs/terminus'

import { SvtTestProcessingAgentKafkaHealthIndicator } from '../kafka'


/**
 * `GET /health`: one indicator, `kafka` (the broker answers within 3 s). The DB agent and the record of the setup are not
 * part of it: the agent is healthy while it can talk to its broker, whatever else is down, and also when it is standby.
 */
@Controller('health')
export class SvtTestProcessingAgentHealthController {

    constructor(
        private readonly health: HealthCheckService,
        private readonly kafka: SvtTestProcessingAgentKafkaHealthIndicator,
    ) {
    }

    @Get()
    @HealthCheck()
    check(): Promise<HealthCheckResult> {
        return this.health.check([
            () => this.kafka.isHealthy('kafka'),
        ])
    }

}
