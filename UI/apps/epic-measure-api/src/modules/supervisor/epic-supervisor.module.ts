import { Module } from '@nestjs/common'
import { ConfigModule, ConfigService } from '@nestjs/config'
import { ClientsModule, Transport } from '@nestjs/microservices'

import { EpicSupervisorController } from './controllers'
import { EPIC_SUPERVISOR_SETTINGS, EpicSupervisorSvc } from './models'
import { EpicSupervisorKafkaService, EpicSupervisorService, EpicSupervisorStateService } from './services'


/**
 * The BFF's link to the Supervisor (SVTSupervisor, #471; ticket #488): the routes of `/api/supervisor`, one `ClientKafka`
 * for the requests (`svt.supervisor.request`, replies on `svt.supervisor.request.reply`), and the consumer of the state
 * events (`svt.supervisor.state`). Built like the module `test-processing` (`../test-processing`). It has no stream of
 * its own: it exports `EpicSupervisorStateService`, whose `stream()` the module `test-processing` puts into the one
 * stream of a page (`GET /api/test-processing/events`, the event `supervisor`; D18 of #471). It does not ask the DB
 * agent.
 */
@Module({
    imports: [
        ClientsModule.registerAsync([
            {
                name: EpicSupervisorSvc.SERVICE_NAME,
                imports: [ConfigModule],
                useFactory: (configService: ConfigService) => ({
                    transport: Transport.KAFKA,
                    options: {
                        client: {
                            clientId: EpicSupervisorSvc.KAFKA_CLIENT_ID,
                            brokers: [configService.get<string>('KAFKA_BROKER') || 'localhost:9092'],
                        },
                        producer: {},
                        consumer: {
                            groupId: EpicSupervisorSvc.KAFKA_CLIENT_ID,
                        },
                    },
                }),
                inject: [ConfigService],
            },
        ]),
    ],
    providers: [
        { provide: EpicSupervisorSvc.SETTINGS, useValue: EPIC_SUPERVISOR_SETTINGS },
        EpicSupervisorKafkaService,
        EpicSupervisorStateService,
        EpicSupervisorService,
    ],
    controllers: [EpicSupervisorController],
    exports: [EpicSupervisorStateService],
})
export class EpicSupervisorModule {
}
