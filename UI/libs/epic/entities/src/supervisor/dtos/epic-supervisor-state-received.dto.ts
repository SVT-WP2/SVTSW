import { ApiProperty } from '@nestjs/swagger'
import { EpicDateTimeString, EpicSupervisorState, EpicSupervisorStateReceived } from 'svt-ts-types'


/**
 * The answer of `GET /api/supervisor/state`, and the data of an event `supervisor` of the stream
 * `GET /api/test-processing/events` (#488). The state document is the Supervisor's
 * (`Documentation/Kafka/svt.supervisor.kafka.yaml`, `SupervisorStateDocument`), passed on as it came.
 */
export class EpicSupervisorStateReceivedDto implements EpicSupervisorStateReceived {

    @ApiProperty({ type: 'boolean', description: 'A state of the Supervisor reached the BFF in the last 15 s' })
    online: boolean

    @ApiProperty({ type: 'string', format: 'date-time', nullable: true, description: 'When the BFF received the kept state' })
    receivedAt: EpicDateTimeString | null

    @ApiProperty({
        type: 'object',
        additionalProperties: true,
        nullable: true,
        description: 'The last state document of the Supervisor that the BFF kept (SupervisorStateDocument of the contract)',
    })
    state: EpicSupervisorState | null

}
