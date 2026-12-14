import { Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Kafka, logCreator, logLevel } from 'kafkajs'

import { SvtSupervisorConfig } from '../../config'

import { SVT_SUPERVISOR_ID } from './svt-supervisor-kafka.models'


/**
 * A line that kafkajs logs as an error although it is part of the normal work of a group: a member that joins or
 * leaves makes the others rejoin. The Supervisor logs what came of it (active or standby).
 */
const NORMAL_REBALANCE = /The group is rebalancing, so a rejoin is needed/

/** Writes the log lines of kafkajs into the Nest log, under the name of the kafkajs component. */
export const nestLogCreator: logCreator = () => ({ namespace, level, log }) => {
    const message = `${log.message}${log['error'] ? `: ${String(log['error'])}` : ''}`
    const context = `kafkajs ${namespace}`.trim()
    if (level <= logLevel.ERROR && !NORMAL_REBALANCE.test(message)) {
        Logger.error(message, undefined, context)
    }
    else if (level === logLevel.WARN) {
        Logger.warn(message, context)
    }
    else {
        Logger.debug(message, context)
    }
}

/**
 * Makes the kafkajs clients of the Supervisor, for its broker, with the client id `svt-supervisor` and a suffix for a
 * client of its own (`-admin`, `-health`, `-agents`). A class of its own, so that a unit test gives the consumers and the
 * producer a fake broker.
 */
@Injectable()
export class SvtSupervisorKafkaFactory {

    private readonly brokers: string[]

    constructor(configService: ConfigService<SvtSupervisorConfig, true>) {
        this.brokers = configService.get('kafka', { infer: true }).brokers
    }

    /** A kafkajs client. kafkajs logs from `WARN` up; the Supervisor says itself what it tries and what failed. */
    create(suffix = '', level = logLevel.WARN): Kafka {
        return new Kafka({ clientId: `${SVT_SUPERVISOR_ID}${suffix}`, brokers: this.brokers, logLevel: level, logCreator: nestLogCreator })
    }

}
