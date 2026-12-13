import { ApiProperty } from '@nestjs/swagger'
import { EpicDateTimeString, EpicTestProcessingSetupState, EpicTestProcessingState } from 'svt-ts-types'


/**
 * An item of `GET /api/test-processing/setups`, the answer of `GET /api/test-processing/setups/:testSetupId/state`, and
 * the data of a state event of `GET /api/test-processing/events`. The state document is the agent's
 * (`Documentation/Kafka/svt.test-processing-agent.kafka.yaml`, `TestProcessingState`), passed on as it came.
 */
export class EpicTestProcessingSetupStateDto implements EpicTestProcessingSetupState {

    @ApiProperty({ type: 'integer', description: 'The test setup (SvtTestSetup.id) of the agent' })
    testSetupId: number

    @ApiProperty({ type: 'boolean', description: 'A state of the setup reached the BFF in the last 15 s' })
    online: boolean

    @ApiProperty({ type: 'string', format: 'date-time', nullable: true, description: 'When the BFF received state' })
    receivedAt: EpicDateTimeString | null

    @ApiProperty({
        type: 'object',
        additionalProperties: true,
        nullable: true,
        description: 'The last state document of the setup (TestProcessingState of the contract)',
    })
    state: EpicTestProcessingState | null

}
