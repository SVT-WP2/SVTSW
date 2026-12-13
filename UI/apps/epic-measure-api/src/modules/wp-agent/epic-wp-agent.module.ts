import { Module } from '@nestjs/common'
import { ConfigModule, ConfigService } from '@nestjs/config'
import { ClientsModule, Transport } from '@nestjs/microservices'

import { EpicWpAgentMachinesController } from './controllers'
import { EPIC_WP_AGENT_SETTINGS, EpicWpAgentSvc } from './models'
import { EpicWpAgentKafkaService, EpicWpAgentService, EpicWpAgentStateService } from './services'


/**
 * The BFF's link to the WP agents (WPAgentNext, one per wafer probe machine; ticket #435): the routes of
 * `/api/wp-agent/machines/:wpMachineName`, one `ClientKafka` for the requests (`svt.wp-agent-next.request`, replies on
 * `svt.wp-agent-next.request.reply`), and the consumer of the state events (`svt.wp-agent-next.state`) with the stream
 * to the browser. The second Kafka service of the BFF, next to the DB agent.
 */
@Module({
    imports: [
        ClientsModule.registerAsync([
            {
                name: EpicWpAgentSvc.SERVICE_NAME,
                imports: [ConfigModule],
                useFactory: (configService: ConfigService) => ({
                    transport: Transport.KAFKA,
                    options: {
                        client: {
                            clientId: EpicWpAgentSvc.KAFKA_CLIENT_ID,
                            brokers: [configService.get<string>('KAFKA_BROKER') || 'localhost:9092'],
                        },
                        producer: {},
                        consumer: {
                            groupId: EpicWpAgentSvc.KAFKA_CLIENT_ID,
                        },
                    },
                }),
                inject: [ConfigService],
            },
        ]),
    ],
    providers: [
        { provide: EpicWpAgentSvc.SETTINGS, useValue: EPIC_WP_AGENT_SETTINGS },
        EpicWpAgentKafkaService,
        EpicWpAgentStateService,
        EpicWpAgentService,
    ],
    controllers: [EpicWpAgentMachinesController],
})
export class EpicWpAgentModule {
}
