import { Controller, Get } from '@nestjs/common'
import { HealthCheck, HealthCheckResult, HealthCheckService } from '@nestjs/terminus'

import { SvtWpAgentNextKafkaHealthIndicator } from '../kafka'


/**
 * `GET /health`: one indicator, `kafka` (the broker answers within 3 s). The DB agent, the tool and the machine are not
 * part of it: the agent is healthy while it can talk to its broker, whatever else is down, and also when it is standby.
 */
@Controller('health')
export class SvtWpAgentNextHealthController {

    constructor(
        private readonly health: HealthCheckService,
        private readonly kafka: SvtWpAgentNextKafkaHealthIndicator,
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
