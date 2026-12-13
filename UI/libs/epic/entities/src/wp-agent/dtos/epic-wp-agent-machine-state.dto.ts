import { ApiProperty } from '@nestjs/swagger'
import { EpicDateTimeString, EpicWpAgentMachineState, EpicWpAgentState } from 'svt-ts-types'


/**
 * The answer of `GET /api/wp-agent/machines/:wpMachineName/state`, and the data of a state event of `GET .../events`.
 * The state document is the agent's (`Documentation/Kafka/svt.wp-agent-next.kafka.yaml`, `WpAgentState`), passed on as it came.
 */
export class EpicWpAgentMachineStateDto implements EpicWpAgentMachineState {

    @ApiProperty({ type: 'boolean', description: 'A state of the machine reached the BFF in the last 15 s' })
    online: boolean

    @ApiProperty({ type: 'string', format: 'date-time', nullable: true, description: 'When the BFF received state' })
    receivedAt: EpicDateTimeString | null

    @ApiProperty({
        type: 'object',
        additionalProperties: true,
        nullable: true,
        description: 'The last state document of the machine (WpAgentState of the contract)',
    })
    state: EpicWpAgentState | null

}
