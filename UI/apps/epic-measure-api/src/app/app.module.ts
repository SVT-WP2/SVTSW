import { Module } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'
import { DiscoveryModule } from '@nestjs/core'

import { EpicAsicsModule } from '../modules/asics'
import { EpicAuthModule } from '../modules/auth'
import { EpicChipBlocksModule } from '../modules/chip-blocks'
import { EpicChipsModule } from '../modules/chips'
import { EpicEnumsModule } from '../modules/enums'
import { EpicEquipmentsModule } from '../modules/equipment'
import { HealthModule } from '../modules/health'
import { IvMntModule } from '../modules/iv-mnt'
import { EpicSupervisorModule } from '../modules/supervisor'
import { EpicSvtTestModule } from '../modules/svt-test'
import { EpicTcpModule } from '../modules/tcp'
import { EpicTestProcessingModule } from '../modules/test-processing'
import { EpicUsersModule } from '../modules/users'
import { EpicWafersModule } from '../modules/wafers'
import { EpicWpModule } from '../modules/wp'
import { EpicWpAgentModule } from '../modules/wp-agent'


@Module({
    imports: [
        ConfigModule.forRoot({
            isGlobal: true,
            envFilePath: `.env.${process.env.NODE_ENV}`,
        }),
        // connectEpicMeasureApiKafkaClients finds the Kafka clients through it.
        DiscoveryModule,
        EpicAuthModule,
        HealthModule,
        IvMntModule,
        EpicTcpModule,
        EpicWafersModule,
        EpicAsicsModule,
        EpicWpModule,
        EpicWpAgentModule,
        EpicTestProcessingModule,
        EpicSupervisorModule,
        EpicEnumsModule,
        EpicChipsModule,
        EpicChipBlocksModule,
        EpicEquipmentsModule,
        EpicSvtTestModule,
        EpicUsersModule,
    ],
    controllers: [],
    providers: [],
})
export class AppModule {
}
