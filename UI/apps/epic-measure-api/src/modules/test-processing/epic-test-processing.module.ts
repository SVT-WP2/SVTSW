import { Module } from '@nestjs/common'
import { ConfigModule, ConfigService } from '@nestjs/config'
import { ClientsModule, Transport } from '@nestjs/microservices'

import { EpicSupervisorModule } from '../supervisor'

import { EpicTestProcessingController } from './controllers'
import { EPIC_TEST_PROCESSING_SETTINGS, EpicTestProcessingSvc } from './models'
import { EpicTestProcessingKafkaService, EpicTestProcessingService, EpicTestProcessingStateService } from './services'


/**
 * The BFF's link to the agents of the test setups (TestProcessingAgent, one per test setup; ticket #477): the routes of
 * `/api/test-processing`, one `ClientKafka` for the requests (`svt.test-processing-agent.request`, replies on
 * `svt.test-processing-agent.request.reply`) and for the reads of the DB agent that find the setup of a test, and the
 * consumer of the state events (`svt.test-processing-agent.state`) with the one stream to the browser. Built like the
 * WP agent module (`../wp-agent`). The stream carries the state of the Supervisor too (#488): it takes it from
 * `EpicSupervisorStateService` of the module `supervisor` (`../supervisor`), which it imports.
 */
@Module({
    imports: [
        ClientsModule.registerAsync([
            {
                name: EpicTestProcessingSvc.SERVICE_NAME,
                imports: [ConfigModule],
                useFactory: (configService: ConfigService) => ({
                    transport: Transport.KAFKA,
                    options: {
                        client: {
                            clientId: EpicTestProcessingSvc.KAFKA_CLIENT_ID,
                            brokers: [configService.get<string>('KAFKA_BROKER') || 'localhost:9092'],
                        },
                        producer: {},
                        consumer: {
                            groupId: EpicTestProcessingSvc.KAFKA_CLIENT_ID,
                        },
                    },
                }),
                inject: [ConfigService],
            },
        ]),
        EpicSupervisorModule,
    ],
    providers: [
        { provide: EpicTestProcessingSvc.SETTINGS, useValue: EPIC_TEST_PROCESSING_SETTINGS },
        EpicTestProcessingKafkaService,
        EpicTestProcessingStateService,
        EpicTestProcessingService,
    ],
    controllers: [EpicTestProcessingController],
})
export class EpicTestProcessingModule {
}
