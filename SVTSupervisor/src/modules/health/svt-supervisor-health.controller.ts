import { Controller, Get } from '@nestjs/common'
import { HealthCheck, HealthCheckResult, HealthCheckService } from '@nestjs/terminus'

import { SvtSupervisorKafkaHealthIndicator } from '../kafka'


/**
 * `GET /health`: one indicator, `kafka` (the broker answers within 3 s). The DB agent and the agents of the test setups
 * are not part of it: the Supervisor is healthy while it can talk to its broker, whatever else is down, and also when it
 * is standby.
 */
@Controller('health')
export class SvtSupervisorHealthController {

    constructor(
        private readonly health: HealthCheckService,
        private readonly kafka: SvtSupervisorKafkaHealthIndicator,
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
